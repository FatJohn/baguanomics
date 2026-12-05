/* eslint-disable no-console -- CLI progress output */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { COMPARE_CONCURRENCY, compareProgram } from '../gap/compare.js'
import { renderGapList } from '../gap/gap-list.js'
import { extractReportAspects } from '../gap/report-aspects.js'
import { fetchReport } from '../gap/report-page.js'
import { getLlmUsage, resolveModel, totalCostUsd } from '../llm.js'
import { pMap } from '../sources/dispatch-helpers.js'
import { videoInputFromUrl } from '../sources/index.js'
import { loadSpecs, unionForbiddenPhrases } from '../spec/load-specs.js'
import { enforceLlmRunBudget, estimateTotalCalls } from './lib/llm-run-budget.js'
import { estimateGapDiff } from './lib/prompt-research-distill-estimate.js'

export interface GapDiffOpts {
  specs: string
  /** 報告日 YYYY-MM-DD */
  date: string
  url: string[]
  out: string
  dryRun: boolean
  yes: boolean
}

const USAGE = '用法：pnpm gap --specs <suanomics/docs/prompt-specs/agents> --date <報告日 YYYY-MM-DD> --url \'<當天節目的 YouTube 影片網址>\'（可重複）'

/** 讀報告、抓字幕都在呼叫 LLM 之前；任一步失敗就丟錯，不建 run 目錄。 */
export async function runGapDiff(opts: GapDiffOpts): Promise<string> {
  const forbiddenPhrases = unionForbiddenPhrases(await loadSpecs(resolve(opts.specs)))
  const report = await fetchReport(opts.date)
  // 同一支影片的不同網址寫法只比對一次，免得重複付費、清單重複。
  const programs = (await pMap(opts.url, 3, videoInputFromUrl)).filter((p, i, all) => all.findIndex(q => q.episodeId === p.episodeId) === i)
  const estimate = estimateGapDiff(programs.length)
  const runId = new Date().toISOString().replace(/[:.]/g, '-')
  const runDir = resolve(opts.out, `${runId}-gap`)

  if (opts.dryRun) {
    console.log(JSON.stringify({
      runId,
      model: resolveModel(),
      forbiddenPhrases: forbiddenPhrases.length,
      report: { date: report.date, title: report.title, url: report.url, chars: report.text.length },
      programs: programs.map(p => ({ url: p.url, title: p.title, durationSec: p.durationSec, chars: p.transcriptText.length })),
      estimated_calls: estimateTotalCalls(estimate),
      peak: estimate.peak,
    }, null, 2))
    return runDir
  }

  enforceLlmRunBudget(estimate, {
    confirmed: opts.yes,
    errLog: line => console.error(line),
    exit: code => process.exit(code),
    narrowingHint: '少給幾個 --url',
  })

  mkdirSync(runDir, { recursive: true })
  writeFileSync(join(runDir, 'report.md'), `# ${report.title}\n\n${report.url}\n\n${report.text}\n`, 'utf8')
  try {
    const { aspects, dropped: droppedAspects } = await extractReportAspects(report, forbiddenPhrases)
    const compared = await pMap(programs, COMPARE_CONCURRENCY, p => compareProgram(aspects, p, forbiddenPhrases))
    const result = {
      report: { date: report.date, title: report.title, url: report.url },
      programs: programs.map(p => ({ episodeId: p.episodeId, title: p.title, url: p.url })),
      aspects,
      gaps: compared.flatMap(c => c.gaps),
      droppedGaps: compared.flatMap(c => c.dropped),
      droppedAspects,
    }
    writeFileSync(join(runDir, 'gaps.json'), JSON.stringify(result, null, 2), 'utf8')
    writeFileSync(join(runDir, 'gaps.md'), renderGapList({ ...result, report, programs }), 'utf8')
  }
  finally {
    writeFileSync(join(runDir, 'llm-usage.json'), JSON.stringify({ totalCostUsd: totalCostUsd(), calls: getLlmUsage() }, null, 2), 'utf8')
    console.error(`[llm] ${getLlmUsage().length} 次呼叫，US$${totalCostUsd().toFixed(4)}`)
  }
  console.log(runDir)
  return runDir
}

function parseCli(argv: string[]): GapDiffOpts | null {
  const { values } = parseArgs({
    args: argv,
    options: {
      'specs': { type: 'string' },
      'date': { type: 'string' },
      'url': { type: 'string', multiple: true },
      'out': { type: 'string', default: 'out' },
      'dry-run': { type: 'boolean', default: false },
      'yes': { type: 'boolean', default: false },
    },
  })
  const url = (values.url ?? []).filter(u => u.trim() !== '')
  if (!values.specs || !values.date || url.length === 0)
    return null
  return { specs: values.specs, date: values.date, url, out: values.out, dryRun: values['dry-run'], yes: values.yes }
}

/** 回傳結束碼：0 成功、1 執行失敗、2 參數不對。 */
export async function main(argv: string[]): Promise<number> {
  let opts: GapDiffOpts | null
  try {
    opts = parseCli(argv)
  }
  catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    opts = null
  }
  if (!opts) {
    console.error(USAGE)
    return 2
  }
  try {
    await runGapDiff(opts)
    return 0
  }
  catch (err) {
    console.error(err instanceof Error ? err.stack ?? err.message : String(err))
    return 1
  }
}

// 只在直接執行時跑，測試 import 時不觸發。
if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2))
