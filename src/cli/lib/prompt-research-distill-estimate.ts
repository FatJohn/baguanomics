import type { PodcastEpisode } from '../../sources/podcast-rss/index.js'
import type { SourceSpec } from '../../types.js'
import type { LlmRunEstimate, LlmRunTerm } from './llm-run-budget.js'
import { TRANSCRIBE_CHUNK_LIMITS } from '../../audio/transcribe-mp3.js'
import { DISTILL_MAX_ATTEMPTS } from '../../distillers/build-digest.js'
import { COMPARE_CONCURRENCY, COMPARE_MAX_ATTEMPTS } from '../../gap/compare.js'
import { REPORT_ASPECTS_MAX_ATTEMPTS } from '../../gap/report-aspects.js'
import { LLM_SDK_MAX_RETRIES, transcribeCostUsd } from '../../llm.js'
import { EPISODE_CONCURRENCY } from '../../pipeline/deep-pipeline.js'
import { CONSOLIDATOR_MAX_ATTEMPTS } from '../../sources/yt-transcript/consolidator.js'
import { LENS_CONCURRENCY, LENS_MAX_ATTEMPTS } from '../../sources/yt-transcript/lens-extractors.js'
import { SEGMENTER_MAX_ATTEMPTS } from '../../sources/yt-transcript/segmenter.js'
import { term } from './llm-run-term.js'

// callsPerUnit 記各 stage 自己的業務重試上限（輸出不符 schema 才重試）；AI SDK 對網路錯誤與
// 429 的 maxRetries 只反映在 httpMultiplier，不重複計入 calls（兩層相乘會雙重計算）。

const LENS_COUNT = 6
const HTTP_MULTIPLIER = LLM_SDK_MAX_RETRIES + 1
/** YtSourceConfigSchema 的 count 預設值（types.ts）。 */
const DEFAULT_COUNT = 5

/**
 * 指定影片或直播頁釘了 videoIds 時就是影片數；
 * 其餘直播頁來源用 config.count 當開跑前已知的上界（頁面集數可能更少）。
 */
function episodeCount(spec: SourceSpec): number {
  const urls = spec.config.videoUrls ?? spec.config.videoIds
  if (Array.isArray(urls))
    return urls.length
  const raw = spec.config.count
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_COUNT
}

function deepTerms(slug: string, count: number): { terms: LlmRunTerm[], peak: number } {
  const perEpisode = SEGMENTER_MAX_ATTEMPTS + LENS_COUNT * LENS_MAX_ATTEMPTS
  return {
    terms: [
      term(`${slug}（${count} 集，每集 segmenter + 6 lens 共 ${perEpisode} 次上限）`, count, perEpisode, HTTP_MULTIPLIER, 'segmenter.ts SEGMENTER_MAX_ATTEMPTS、lens-extractors.ts LENS_MAX_ATTEMPTS'),
      term(`${slug} consolidator（每個 run 一次）`, 1, CONSOLIDATOR_MAX_ATTEMPTS, HTTP_MULTIPLIER, 'consolidator.ts CONSOLIDATOR_MAX_ATTEMPTS'),
      term(`${slug} distill（每個 run 一次）`, 1, DISTILL_MAX_ATTEMPTS, HTTP_MULTIPLIER, 'build-digest.ts DISTILL_MAX_ATTEMPTS'),
    ],
    peak: Math.min(count, EPISODE_CONCURRENCY) * Math.min(LENS_COUNT, LENS_CONCURRENCY),
  }
}

/** 片長與檔案大小都不明時算 1 段；實際段數由下載後的 frame 數決定。 */
function chunkCount(ep: Pick<PodcastEpisode, 'durationSec' | 'enclosureBytes'>): number {
  const bySec = ep.durationSec === null ? 1 : Math.ceil(ep.durationSec / TRANSCRIBE_CHUNK_LIMITS.maxSec)
  const byBytes = ep.enclosureBytes === null ? 1 : Math.ceil(ep.enclosureBytes / TRANSCRIBE_CHUNK_LIMITS.maxBytes)
  return Math.max(1, bySec, byBytes)
}

function podcastTerms(spec: SourceSpec, episodes: readonly PodcastEpisode[] | undefined): { terms: LlmRunTerm[], peak: number } {
  const raw = spec.config.count
  const count = episodes?.length ?? (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_COUNT)
  const chunks = episodes ? episodes.reduce((n, ep) => n + chunkCount(ep), 0) : count
  const deep = deepTerms(spec.slug, count)
  return {
    // 轉寫沒有業務重試，失敗就整集丟錯；逐集逐段序列跑，不增加尖峰。
    terms: [term(`${spec.slug} 語音轉文字（${count} 集切成 ${chunks} 段，每段 1 次）`, chunks, 1, HTTP_MULTIPLIER, 'transcribe-mp3.ts TRANSCRIBE_CHUNK_LIMITS'), ...deep.terms],
    peak: deep.peak,
  }
}

export interface TranscribeUsdEstimate {
  episodes: number
  minutes: number
  usd: number
  /** feed 沒給片長的集數不計入 minutes 與 usd，真跑時按下載後的實際長度記帳。 */
  episodesWithoutDuration: number
}

export function estimateTranscribeUsd(episodesBySlug: Readonly<Record<string, readonly PodcastEpisode[]>>): TranscribeUsdEstimate {
  const all = Object.values(episodesBySlug).flat()
  const sec = all.reduce((n, ep) => n + (ep.durationSec ?? 0), 0)
  return { episodes: all.length, minutes: sec / 60, usd: transcribeCostUsd(sec), episodesWithoutDuration: all.filter(ep => ep.durationSec === null).length }
}

/**
 * @param specs CLI 覆寫全部套用完之後的最終 specs。
 * @param podcastEpisodes 開跑前檢查選到的各 podcast 來源集數；沒有時以 count 當集數。
 */
export function estimatePromptResearchDistill(specs: readonly SourceSpec[], podcastEpisodes: Readonly<Record<string, readonly PodcastEpisode[]>> = {}): LlmRunEstimate {
  const terms: LlmRunTerm[] = []
  let peak = 1
  for (const spec of specs) {
    if (spec.kind === 'yt-transcript' || spec.kind === 'podcast-rss') {
      const built = spec.kind === 'yt-transcript' ? deepTerms(spec.slug, episodeCount(spec)) : podcastTerms(spec, podcastEpisodes[spec.slug])
      terms.push(...built.terms)
      peak = Math.max(peak, built.peak)
    }
    else {
      terms.push(term(`${spec.slug}（${spec.kind}，light pipeline）`, 1, DISTILL_MAX_ATTEMPTS, HTTP_MULTIPLIER, 'build-digest.ts DISTILL_MAX_ATTEMPTS'))
    }
  }
  return {
    script: 'distill',
    terms,
    peak,
    peakBasis: `deep-pipeline.ts EPISODE_CONCURRENCY=${EPISODE_CONCURRENCY} × lens-extractors.ts LENS_CONCURRENCY=${LENS_CONCURRENCY} `
      + '兩層巢狀並行；多個 source 之間序列跑，peak 取最大值不加總',
    caveats: [
      'callsPerUnit 假設每個 stage 都重試到上限；任一 stage 重試到底仍失敗時整包 throw，實際呼叫只會更少。',
      '直播頁來源的 count 是設定上界，頁面集數不足時實際更少。',
      '不含抓字幕、watch 頁、skill markdown、RSS feed 與下載音檔這些非 LLM 網路請求。',
      '語音轉文字的段數依 feed 的片長與檔案大小估，實際由下載後的音檔決定。',
    ],
  }
}

/** pnpm gap：報告拆面向每個 run 一次，比對每支影片一次；影片之間以 COMPARE_CONCURRENCY 並行。 */
export function estimateGapDiff(videoCount: number): LlmRunEstimate {
  return {
    script: 'gap',
    terms: [
      term('report-aspects（每個 run 一次）', 1, REPORT_ASPECTS_MAX_ATTEMPTS, HTTP_MULTIPLIER, 'report-aspects.ts REPORT_ASPECTS_MAX_ATTEMPTS'),
      term(`compare（${videoCount} 支影片，每支一次）`, videoCount, COMPARE_MAX_ATTEMPTS, HTTP_MULTIPLIER, 'compare.ts COMPARE_MAX_ATTEMPTS'),
    ],
    peak: Math.max(1, Math.min(videoCount, COMPARE_CONCURRENCY)),
    peakBasis: `compare.ts COMPARE_CONCURRENCY=${COMPARE_CONCURRENCY}；report-aspects 在比對之前序列跑`,
    caveats: [
      'callsPerUnit 假設每個 stage 都重試到上限；實際呼叫只會更少。',
      '不含讀報告頁、抓字幕與 watch 頁這些非 LLM 網路請求。',
    ],
  }
}
