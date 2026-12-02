import type { SourceSpec } from '../../types.js'
import type { YoutubeErrorReason } from './transcript-fetcher.js'
import { YtSourceConfigSchema } from '../../types.js'
import { pMap } from '../dispatch-helpers.js'
import { applySelectionFlags, fetchStreamsPage, parseStreamsHtml } from './playlist-resolver.js'
import { extractVideoId, fetchTranscript, YoutubeError } from './transcript-fetcher.js'

// 開跑前逐支抓字幕（語系照 fetchTranscript 的順序試），只對 YouTube 發請求、不碰 LLM；
// 真跑時 dispatch 會再抓一次。

interface CheckedVideo { slug: string, videoId: string, url: string }

export type CaptionCheck
  = | CheckedVideo & { hasCaptions: true, language: string }
    | CheckedVideo & { hasCaptions: false, reason: YoutubeErrorReason }

export interface CaptionCheckDeps {
  fetchTranscript: (videoId: string) => Promise<{ language: string }>
  fetchStreamsPage: (playlistUrl: string) => Promise<string>
}

const DEFAULT_DEPS: CaptionCheckDeps = { fetchTranscript, fetchStreamsPage }

/** 與 dispatch 抓字幕的並行數一致，避免被 YouTube 限流。 */
const CHECK_CONCURRENCY = 3

async function listVideos(spec: SourceSpec, deps: CaptionCheckDeps): Promise<CheckedVideo[]> {
  const cfg = YtSourceConfigSchema.parse(spec.config)
  if (cfg.videoUrls) {
    return cfg.videoUrls.map((url) => {
      const videoId = extractVideoId(url)
      if (!videoId)
        throw new Error(`不是可辨識的 YouTube 影片網址：${url}`)
      return { slug: spec.slug, videoId, url }
    })
  }
  const html = await deps.fetchStreamsPage(cfg.playlistUrl ?? '')
  const flags = { count: cfg.count, ...(cfg.videoIds ? { videoIds: cfg.videoIds } : {}) }
  return applySelectionFlags(parseStreamsHtml(html), flags).map(v => ({ slug: spec.slug, videoId: v.videoId, url: v.url }))
}

async function checkOne(video: CheckedVideo, deps: CaptionCheckDeps): Promise<CaptionCheck> {
  try {
    const { language } = await deps.fetchTranscript(video.videoId)
    return { ...video, hasCaptions: true, language }
  }
  catch (err) {
    return { ...video, hasCaptions: false, reason: err instanceof YoutubeError ? err.reason : 'fetch_failed' }
  }
}

/** 依 specs 順序回報每個 yt-transcript 來源會跑的每支影片；其他來源不發請求。 */
export async function checkCaptions(specs: readonly SourceSpec[], deps: CaptionCheckDeps = DEFAULT_DEPS): Promise<CaptionCheck[]> {
  const out: CaptionCheck[] = []
  for (const spec of specs) {
    if (spec.kind !== 'yt-transcript')
      continue
    const videos = await listVideos(spec, deps)
    out.push(...await pMap(videos, CHECK_CONCURRENCY, v => checkOne(v, deps)))
  }
  return out
}

type MissingCaption = Extract<CaptionCheck, { hasCaptions: false }>

/** 確定沒字幕或影片不存在；請求失敗（限流、斷線）不算，見 failedChecks。 */
export function missingCaptions(checks: readonly CaptionCheck[]): MissingCaption[] {
  return checks.filter((c): c is MissingCaption => !c.hasCaptions && c.reason !== 'fetch_failed')
}

export function failedChecks(checks: readonly CaptionCheck[]): MissingCaption[] {
  return checks.filter((c): c is MissingCaption => !c.hasCaptions && c.reason === 'fetch_failed')
}

export function formatFailedChecks(checks: readonly CaptionCheck[]): string {
  const failed = failedChecks(checks)
  return [
    `有 ${failed.length} 支影片檢查字幕時請求失敗，判斷不了有沒有字幕，沒有呼叫 LLM：`,
    ...failed.map(c => `- ${formatMissingCaption(c)}`),
    '可能是被 YouTube 限流或網路中斷，稍後再試；--skip-no-captions 不會跳過這些影片。',
  ].join('\n')
}

export function formatMissingCaption(c: MissingCaption): string {
  return `${c.slug} ${c.url}（${c.reason}）`
}

export function formatMissingCaptions(checks: readonly CaptionCheck[]): string {
  const missing = missingCaptions(checks)
  const lines = missing.map(c => `- ${formatMissingCaption(c)}`)
  return [
    `有 ${missing.length} 支影片抓不到字幕，沒有呼叫 LLM：`,
    ...lines,
    '換掉這些影片，或加 --skip-no-captions 跳過它們。',
  ].join('\n')
}

/**
 * 拿掉確定沒字幕的影片，整個來源都沒有時拿掉該來源。直播頁來源一律釘住檢查過的 videoIds，
 * 免得 dispatch 重抓直播頁時換到沒檢查過的集數。
 */
export function pinCheckedVideos(specs: readonly SourceSpec[], checks: readonly CaptionCheck[]): SourceSpec[] {
  const missingKeys = new Set(missingCaptions(checks).map(c => `${c.slug}\n${c.videoId}`))
  const out: SourceSpec[] = []
  for (const spec of specs) {
    const own = checks.filter(c => c.slug === spec.slug)
    if (spec.kind !== 'yt-transcript' || own.length === 0) {
      out.push(spec)
      continue
    }
    const keptIds = own.filter(c => !missingKeys.has(`${c.slug}\n${c.videoId}`)).map(c => c.videoId)
    if (keptIds.length === 0)
      continue
    const urls = spec.config.videoUrls
    const config = Array.isArray(urls)
      ? { ...spec.config, videoUrls: urls.filter(u => keptIds.includes(extractVideoId(String(u)) ?? '')) }
      : { ...spec.config, videoIds: keptIds }
    out.push({ ...spec, config })
  }
  return out
}

export interface EmptySource { slug: string, reason: string }

const EMPTY_SOURCE_REASON = '選集後沒有可蒸餾的集數（直播頁上 0 集）'

/**
 * checkCaptions 對每個 YouTube 來源的每支影片都回一筆，沒有任何一筆就是 0 集；
 * 這種來源若照跑，consolidator 與 distill 仍會各呼叫一次 LLM。
 */
export function splitEmptySources(specs: readonly SourceSpec[], checks: readonly CaptionCheck[]): { kept: SourceSpec[], empty: EmptySource[] } {
  const kept: SourceSpec[] = []
  const empty: EmptySource[] = []
  for (const spec of specs) {
    if (spec.kind === 'yt-transcript' && !checks.some(c => c.slug === spec.slug))
      empty.push({ slug: spec.slug, reason: EMPTY_SOURCE_REASON })
    else
      kept.push(spec)
  }
  return { kept, empty }
}

export function formatEmptySource(e: EmptySource): string {
  return `${e.slug}：${e.reason}`
}
