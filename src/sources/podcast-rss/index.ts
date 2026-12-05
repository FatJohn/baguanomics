import type { PodcastSourceConfig, SourceSpec } from '../../types.js'
import type { PodcastEpisode, PodcastFeed } from './rss-parser.js'
import { PodcastSourceConfigSchema } from '../../types.js'
import { parseRssXml } from './rss-parser.js'

export type { PodcastEpisode } from './rss-parser.js'

const FEED_TIMEOUT_MS = 15_000

/** 抓 feed 失敗；訊息已寫明網址與狀態，CLI 直接印、不附 stack。真跑途中也會抓 feed，所以「沒有呼叫 LLM」只由開跑前檢查補上。 */
export class FeedFetchError extends Error {
  constructor(readonly url: string, readonly status: string, note = '', options?: ErrorOptions) {
    super(`抓不到 RSS feed（${status}）${note}：${url}`, options)
    this.name = 'FeedFetchError'
  }
}

// undici 把 DNS、拒絕連線這類底層原因放在 cause.code，外層只寫 fetch failed。
function networkStatus(err: unknown): string {
  if (err instanceof DOMException && err.name === 'TimeoutError')
    return `逾時 ${FEED_TIMEOUT_MS / 1000} 秒`
  const cause = err instanceof Error ? err.cause : undefined
  const code = cause instanceof Error && 'code' in cause && typeof cause.code === 'string' ? cause.code : undefined
  return `連線失敗：${code ?? (err instanceof Error ? err.message : String(err))}`
}

export async function fetchPodcastFeed(url: string, fetchImpl: typeof fetch = fetch): Promise<PodcastFeed> {
  let res: Response
  let body: string
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) })
    body = res.ok ? await res.text() : ''
  }
  catch (err) {
    throw new FeedFetchError(url, networkStatus(err), '', { cause: err })
  }
  if (!res.ok)
    throw new FeedFetchError(url, `HTTP ${res.status}`)
  return parseRssXml(body)
}

async function fetchBeforeRun(url: string, fetchFeed: (url: string) => Promise<PodcastFeed>): Promise<PodcastFeed> {
  try {
    return await fetchFeed(url)
  }
  catch (err) {
    if (err instanceof FeedFetchError)
      throw new FeedFetchError(err.url, err.status, '，沒有呼叫 LLM', { cause: err })
    throw err
  }
}

export function selectEpisodes(feed: PodcastFeed, cfg: PodcastSourceConfig): PodcastEpisode[] {
  // 重複的 guid（或都沒 guid 而音檔網址相同）只留第一個，免得同一集轉寫兩次。
  const unique = feed.episodes.filter((e, i) => feed.episodes.findIndex(o => o.episodeId === e.episodeId) === i)
  if (!cfg.episodeIds)
    return unique.slice(0, cfg.count)
  const picked = cfg.episodeIds.map(id => unique.find(e => e.episodeId === id))
  const gone = cfg.episodeIds.filter((_, i) => picked[i] === undefined)
  if (gone.length > 0)
    throw new Error(`feed 上找不到開跑前檢查過的集數：${gone.join(', ')}`)
  return picked.filter((e): e is PodcastEpisode => e !== undefined)
}

// 切段只認 MP3（見 audio/mp3-split.ts）；feed 寫錯 type 時用副檔名補判。
function isMp3(ep: PodcastEpisode): boolean {
  return ['audio/mpeg', 'audio/mp3'].includes(ep.enclosureType.toLowerCase())
    || /\.mp3$/i.test(new URL(ep.enclosureUrl, 'https://invalid.example').pathname)
}

export interface PodcastPreflight {
  /** podcast 來源釘住選到的 episodeIds，其餘原樣。 */
  specs: SourceSpec[]
  /** 各 podcast 來源選到的集數，dry-run 用片長估算轉寫花費。 */
  episodes: Record<string, PodcastEpisode[]>
  /** 真跑會在呼叫 LLM 前擋下的原因。 */
  blocker: string | null
}

/** 開跑前抓 feed、選集，只對 feed 發請求、不下載音檔、不碰 LLM。 */
export async function checkPodcasts(specs: readonly SourceSpec[], fetchFeed: (url: string) => Promise<PodcastFeed> = fetchPodcastFeed): Promise<PodcastPreflight> {
  const out: PodcastPreflight = { specs: [], episodes: {}, blocker: null }
  const problems: string[] = []
  for (const spec of specs) {
    if (spec.kind !== 'podcast-rss') {
      out.specs.push(spec)
      continue
    }
    const cfg = PodcastSourceConfigSchema.parse(spec.config)
    const episodes = selectEpisodes(await fetchBeforeRun(cfg.feedUrl, fetchFeed), cfg)
    out.episodes[spec.slug] = episodes
    if (episodes.length === 0) {
      problems.push(`沒有可蒸餾的來源，沒有呼叫 LLM：\n- ${spec.slug}：feed 上沒有帶音檔的集數`)
      continue
    }
    const notMp3 = episodes.filter(e => !isMp3(e))
    if (notMp3.length > 0)
      problems.push([`有 ${notMp3.length} 集不是 MP3，語音轉文字目前只支援 MP3，沒有呼叫 LLM：`, ...notMp3.map(e => `- ${spec.slug} ${e.enclosureUrl}（${e.enclosureType}）`)].join('\n'))
    out.specs.push({ ...spec, config: { ...spec.config, episodeIds: episodes.map(e => e.episodeId) } })
  }
  out.blocker = problems.length > 0 ? problems.join('\n') : null
  return out
}
