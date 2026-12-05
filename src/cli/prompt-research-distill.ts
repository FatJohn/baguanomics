/* eslint-disable no-console -- CLI progress output */
import type { CaptionCheck, EmptySource } from '../sources/yt-transcript/caption-check.js'
import type { Digest, SourceSpec } from '../types.js'
import type { TranscribeUsdEstimate } from './lib/prompt-research-distill-estimate.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { getLlmUsage, maxUsd, resolveModel, totalCostUsd } from '../llm.js'
import { mergeDigests } from '../merger.js'
import { dispatchSource } from '../sources/index.js'
import { checkPodcasts, FeedFetchError } from '../sources/podcast-rss/index.js'
import { checkCaptions, failedChecks, formatEmptySource, formatFailedChecks, formatMissingCaption, formatMissingCaptions, missingCaptions, pinCheckedVideos, splitEmptySources } from '../sources/yt-transcript/caption-check.js'
import { loadSpecs, unionForbiddenPhrases } from '../spec/load-specs.js'
import { enforceLlmRunBudget, estimateTotalCalls } from './lib/llm-run-budget.js'
import { estimatePromptResearchDistill, estimateTranscribeUsd } from './lib/prompt-research-distill-estimate.js'

export interface DistillOpts {
  specs: string
  url?: string[]
  playlist?: string
  rss?: string
  skill?: string
  file?: string
  kind?: SourceSpec['kind']
  count?: number
  out: string
  dryRun: boolean
  /** 批次跑前預算閘門的確認旗標 */
  yes: boolean
  /** 跳過開跑前檢查抓不到字幕的影片，否則有任何一支抓不到就不開跑 */
  skipNoCaptions: boolean
}

export function parseSkillAdHoc(arg: string): SourceSpec {
  const [repoRef, pathPart] = arg.split(':')
  const [repoOwner, repoName] = (repoRef ?? '').split('/')
  if (!repoOwner || !repoName || !pathPart)
    throw new Error('--skill expects "owner/repo:path/to/SKILL.md"')
  return {
    kind: 'skill-markdown',
    slug: `adhoc-${repoOwner}-${repoName}`,
    displayName: `${repoOwner}/${repoName}`,
    pipeline: 'light',
    config: { repoOwner, repoName, skillPath: pathPart, ref: 'main' },
  }
}

const USAGE = '用法：pnpm distill --specs <suanomics/docs/prompt-specs/agents> 加上來源參數 --url \'<影片網址>\'（可重複）、--playlist \'<直播頁網址>\'、--rss \'<podcast feed 網址>\'、--skill <owner>/<repo>:<路徑> 或 --file <路徑> 其中之一'

type SourceArgs = Pick<DistillOpts, 'url' | 'playlist' | 'rss' | 'skill' | 'file'>

/** 只有空白當成沒給：加了引號但沒設定的 shell 變數會傳進空字串。 */
function nonBlankUrls(url: readonly string[] | undefined): string[] {
  return (url ?? []).filter(u => u.trim() !== '')
}

function givenSourceFlags(opts: SourceArgs): string[] {
  const given: [string, boolean][] = [
    ['--url', nonBlankUrls(opts.url).length > 0],
    ['--playlist', Boolean(opts.playlist?.trim())],
    ['--rss', Boolean(opts.rss?.trim())],
    ['--skill', Boolean(opts.skill?.trim())],
    ['--file', Boolean(opts.file?.trim())],
  ]
  return given.filter(([, has]) => has).map(([flag]) => flag)
}

function exitOnBadSourceArgs(opts: SourceArgs): void {
  const flags = givenSourceFlags(opts)
  if (flags.length === 1)
    return
  if (flags.length > 1)
    console.error(`一次只能給一個來源參數，收到 ${flags.join('、')}`)
  console.error(USAGE)
  process.exit(2)
}

/** --url／--playlist／--rss／--skill／--file／--kind／--count 覆寫全部套用完之後的最終 specs。 */
export function resolveDistillSpecs(opts: DistillOpts): SourceSpec[] {
  let specs: SourceSpec[] = []
  const urls = nonBlankUrls(opts.url)
  if (urls.length > 0)
    specs = [{ kind: 'yt-transcript', slug: 'adhoc-youtube', displayName: 'YouTube', pipeline: 'deep', config: { videoUrls: urls } }]
  else if (opts.playlist?.trim())
    specs = [{ kind: 'yt-transcript', slug: 'adhoc-youtube-streams', displayName: 'YouTube streams', pipeline: 'deep', config: { playlistUrl: opts.playlist } }]
  else if (opts.rss?.trim())
    specs = [{ kind: 'podcast-rss', slug: 'adhoc-podcast', displayName: 'Podcast', pipeline: 'deep', config: { feedUrl: opts.rss } }]
  else if (opts.skill?.trim())
    specs = [parseSkillAdHoc(opts.skill)]
  else if (opts.file?.trim())
    specs = [{ kind: 'custom-text', slug: 'custom', displayName: 'custom', pipeline: 'light', config: { filePath: opts.file } }]
  if (opts.kind)
    specs = specs.filter(s => s.kind === opts.kind)
  if (typeof opts.count === 'number')
    specs = specs.map(s => ((s.kind === 'yt-transcript' && s.config.playlistUrl) || s.kind === 'podcast-rss' ? { ...s, config: { ...s.config, count: opts.count } } : s))
  return specs
}

/** 一次只有一個來源，--kind 不符就等於濾掉全部來源，要在建 run 目錄前擋下。 */
function kindBlocker(opts: DistillOpts): string | null {
  const { kind, ...rest } = opts
  if (!kind)
    return null
  const kinds = [...new Set(resolveDistillSpecs(rest).map(s => s.kind))]
  if (kinds.length === 0 || kinds.includes(kind))
    return null
  return `--kind ${kind} 濾掉了全部來源（來源類型：${kinds.join('、')}），沒有呼叫 LLM`
}

const NO_SPECS_LEFT = '跳過沒字幕的影片後沒有剩下可跑的來源'

/** 回傳開跑前擋下的原因；沒有就回 null。dry-run 印到 stderr，真跑丟錯。 */
function captionBlocker(opts: DistillOpts, captions: readonly CaptionCheck[], specs: readonly SourceSpec[], empty: readonly EmptySource[]): string | null {
  if (failedChecks(captions).length > 0)
    return formatFailedChecks(captions)
  if (missingCaptions(captions).length > 0 && !opts.skipNoCaptions)
    return formatMissingCaptions(captions)
  if (empty.length > 0 && specs.length === 0)
    return ['沒有可蒸餾的來源，沒有呼叫 LLM：', ...empty.map(e => `- ${formatEmptySource(e)}`)].join('\n')
  if (opts.skipNoCaptions && specs.length === 0)
    return NO_SPECS_LEFT
  return null
}

/** 轉寫花費按片長就估得出來；光轉寫就超過上限時，照跑只會轉到一半被擋、錢花了卻沒有 digest。 */
function transcribeBudgetBlocker(t: TranscribeUsdEstimate | null): string | null {
  const cap = maxUsd()
  if (!t || t.usd <= cap)
    return null
  return `語音轉文字估算 US$${t.usd.toFixed(4)}（${t.episodes} 集、${t.minutes.toFixed(1)} 分鐘）超過 BAGUANOMICS_MAX_USD 上限 US$${cap}，沒有呼叫 LLM；用 --count 少跑幾集`
}

export async function runDistill(opts: DistillOpts): Promise<string> {
  exitOnBadSourceArgs(opts)
  const resolved = resolveDistillSpecs(opts)
  const forbiddenPhrases = unionForbiddenPhrases(await loadSpecs(resolve(opts.specs)))
  const captions = await checkCaptions(resolved)
  const missing = missingCaptions(captions)
  const { kept, empty } = splitEmptySources(resolved, captions)
  // 沒帶旗標又有缺時真跑會停下，dry-run 照原本的集數估算。
  const captioned = opts.skipNoCaptions || missing.length === 0 ? pinCheckedVideos(kept, captions) : kept
  const podcast = await checkPodcasts(captioned)
  const specs = podcast.specs
  const transcribe = Object.keys(podcast.episodes).length > 0 ? estimateTranscribeUsd(podcast.episodes) : null
  const blocker = kindBlocker(opts) ?? captionBlocker(opts, captions, specs, empty) ?? podcast.blocker ?? transcribeBudgetBlocker(transcribe)
  const runId = new Date().toISOString().replace(/[:.]/g, '-')
  const runDir = resolve(opts.out, `${runId}-run`)
  const estimate = estimatePromptResearchDistill(specs, podcast.episodes)

  if (opts.dryRun) {
    console.log(JSON.stringify({
      runId,
      model: resolveModel(),
      forbiddenPhrases: forbiddenPhrases.length,
      specs: specs.map(s => ({ slug: s.slug, kind: s.kind, pipeline: s.pipeline })),
      captions,
      ...(opts.skipNoCaptions ? { skipped: missing } : {}),
      ...(empty.length > 0 ? { emptySources: empty } : {}),
      estimated_calls: estimateTotalCalls(estimate),
      peak: estimate.peak,
      ...(transcribe ? { transcribe } : {}),
    }, null, 2))
    if (blocker)
      console.error(`真跑會在呼叫 LLM 前停下：\n${blocker}`)
    return runDir
  }

  if (blocker)
    throw new Error(blocker)
  for (const c of missing)
    console.warn(`[skip] 沒有字幕：${formatMissingCaption(c)}`)

  enforceLlmRunBudget(estimate, {
    confirmed: opts.yes,
    errLog: line => console.error(line),
    exit: code => process.exit(code),
    narrowingHint: '--count 或少給幾個 --url',
  })

  mkdirSync(join(runDir, 'per-source'), { recursive: true })
  const digests: Digest[] = []
  try {
    for (const spec of specs) {
      console.warn(`[run] ${spec.slug} (${spec.kind})`)
      const digest = await dispatchSource(spec, runDir, { forbiddenPhrases })
      digests.push(digest)
      writeFileSync(join(runDir, 'per-source', `${spec.slug}.json`), JSON.stringify(digest, null, 2), 'utf8')
    }
    const { markdown, draft } = mergeDigests(digests, { sources: specs })
    writeFileSync(join(runDir, 'merged-analyzer-prompt-draft.md'), markdown, 'utf8')
    writeFileSync(join(runDir, 'merged-analyzer-prompt-draft.json'), JSON.stringify(draft, null, 2), 'utf8')
  }
  finally {
    // 失敗也要留下已花的錢，事後才對得上帳。
    writeFileSync(join(runDir, 'llm-usage.json'), JSON.stringify({ totalCostUsd: totalCostUsd(), calls: getLlmUsage() }, null, 2), 'utf8')
    console.error(`[llm] ${getLlmUsage().length} 次呼叫，US$${totalCostUsd().toFixed(4)}`)
  }
  console.log(runDir)
  return runDir
}

export function parseCli(argv: string[]): DistillOpts {
  const { values } = parseArgs({
    args: argv,
    options: {
      'specs': { type: 'string' },
      'url': { type: 'string', multiple: true },
      'playlist': { type: 'string' },
      'rss': { type: 'string' },
      'skill': { type: 'string' },
      'file': { type: 'string' },
      'kind': { type: 'string' },
      'count': { type: 'string' },
      'out': { type: 'string', default: 'out' },
      'dry-run': { type: 'boolean', default: false },
      'yes': { type: 'boolean', default: false },
      'skip-no-captions': { type: 'boolean', default: false },
    },
  })
  const url = values.url && nonBlankUrls(values.url)
  exitOnBadSourceArgs({ ...(url ? { url } : {}), ...(values.playlist ? { playlist: values.playlist } : {}), ...(values.rss ? { rss: values.rss } : {}), ...(values.skill ? { skill: values.skill } : {}), ...(values.file ? { file: values.file } : {}) })
  if (!values.specs)
    throw new Error('需要 --specs <suanomics/docs/prompt-specs/agents 目錄>：禁用語從規格檔讀')
  if (values.kind !== undefined && !['yt-transcript', 'podcast-rss', 'skill-markdown', 'custom-text'].includes(values.kind))
    throw new Error(`--kind 不認得：${values.kind}`)
  return {
    specs: values.specs,
    out: values.out,
    dryRun: values['dry-run'],
    yes: values.yes,
    skipNoCaptions: values['skip-no-captions'],
    ...(url && url.length > 0 ? { url } : {}),
    ...(values.playlist ? { playlist: values.playlist } : {}),
    ...(values.rss ? { rss: values.rss } : {}),
    ...(values.skill ? { skill: values.skill } : {}),
    ...(values.file ? { file: values.file } : {}),
    ...(values.kind ? { kind: values.kind as SourceSpec['kind'] } : {}),
    ...(values.count ? { count: Number.parseInt(values.count, 10) } : {}),
  }
}

/** 已整理過的錯誤只印訊息，其餘保留 stack。 */
export function cliErrorMessage(err: unknown): string {
  if (err instanceof FeedFetchError)
    return err.message
  return err instanceof Error ? err.stack ?? err.message : String(err)
}

// 只在直接執行時跑，測試 import 時不觸發。
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runDistill(parseCli(process.argv.slice(2))).catch((err: unknown) => {
    console.error(cliErrorMessage(err))
    process.exit(1)
  })
}
