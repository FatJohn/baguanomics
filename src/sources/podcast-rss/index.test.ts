import type { SourceSpec } from '../../types.js'
import type { PodcastEpisode, PodcastFeed } from './rss-parser.js'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { checkPodcasts, FeedFetchError, fetchPodcastFeed, selectEpisodes } from './index.js'

const xml = readFileSync(new URL('./__fixtures__/sample-feed.xml', import.meta.url), 'utf8')

function ep(id: string, over: Partial<PodcastEpisode> = {}): PodcastEpisode {
  return { episodeId: id, title: id, publishedAt: null, enclosureUrl: `https://x/${id}.mp3`, enclosureType: 'audio/mpeg', enclosureBytes: null, durationSec: 600, pageUrl: null, ...over }
}

function spec(config: Record<string, unknown>): SourceSpec {
  return { kind: 'podcast-rss', slug: 'pod', displayName: 'pod', pipeline: 'deep', config: { feedUrl: 'https://x/feed.xml', ...config } }
}

describe('fetchPodcastFeed', () => {
  it('抓 feed 並解析', async () => {
    const fetchImpl = vi.fn(async () => new Response(xml)) as unknown as typeof fetch
    const feed = await fetchPodcastFeed('https://x/feed.xml', fetchImpl)
    expect(feed.episodes).toHaveLength(3)
  })

  it('回應非 2xx 時丟錯並附網址', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch
    await expect(fetchPodcastFeed('https://x/feed.xml', fetchImpl)).rejects.toThrow(/500.*https:\/\/x\/feed\.xml/)
  })

  it('回應 503 時丟 FeedFetchError，訊息寫出 feed 網址與 HTTP 狀態、沒有呼叫 LLM', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch
    const err = await fetchPodcastFeed('https://x/feed.xml', fetchImpl).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FeedFetchError)
    expect((err as Error).message).toBe('抓不到 RSS feed（HTTP 503）：https://x/feed.xml')
  })

  it('連不上（DNS 查不到）時丟 FeedFetchError，訊息寫出 feed 網址與底層錯誤碼', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND x'), { code: 'ENOTFOUND' }) })
    }) as unknown as typeof fetch
    const err = await fetchPodcastFeed('https://x/feed.xml', fetchImpl).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FeedFetchError)
    expect((err as Error).message).toBe('抓不到 RSS feed（連線失敗：ENOTFOUND）：https://x/feed.xml')
  })

  it('逾時時丟 FeedFetchError，訊息寫出逾時秒數', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    }) as unknown as typeof fetch
    await expect(fetchPodcastFeed('https://x/feed.xml', fetchImpl)).rejects.toThrow('抓不到 RSS feed（逾時 15 秒）：https://x/feed.xml')
  })

  it('讀 body 中途斷線時也丟 FeedFetchError', async () => {
    const body = new ReadableStream({ start: c => c.error(new TypeError('terminated')) })
    const fetchImpl = vi.fn(async () => new Response(body)) as unknown as typeof fetch
    await expect(fetchPodcastFeed('https://x/feed.xml', fetchImpl)).rejects.toThrow('抓不到 RSS feed（連線失敗：terminated）：https://x/feed.xml')
  })
})

describe('selectEpisodes', () => {
  const feed: PodcastFeed = { title: 't', episodes: [ep('a'), ep('b'), ep('c')] }

  it('沒釘集數時取最新 count 集', () => {
    expect(selectEpisodes(feed, { feedUrl: 'https://x', count: 2 }).map(e => e.episodeId)).toEqual(['a', 'b'])
  })

  it('feed 有重複的集數 id 時只取第一個，不重複轉寫', () => {
    const dup: PodcastFeed = { title: 't', episodes: [ep('a'), ep('a', { title: '重複' }), ep('b')] }
    expect(selectEpisodes(dup, { feedUrl: 'https://x', count: 5 }).map(e => e.title)).toEqual(['a', 'b'])
    expect(selectEpisodes(dup, { feedUrl: 'https://x', count: 5, episodeIds: ['a'] }).map(e => e.title)).toEqual(['a'])
  })

  it('釘了集數時照釘的取，feed 上找不到就丟錯', () => {
    expect(selectEpisodes(feed, { feedUrl: 'https://x', count: 5, episodeIds: ['c', 'a'] }).map(e => e.episodeId)).toEqual(['c', 'a'])
    expect(() => selectEpisodes(feed, { feedUrl: 'https://x', count: 5, episodeIds: ['zzz'] })).toThrow(/zzz/)
  })
})

describe('checkPodcasts', () => {
  it('釘住選到的集數並回報各集，其他來源不發請求', async () => {
    const fetchFeed = vi.fn(async () => ({ title: 't', episodes: [ep('a'), ep('b'), ep('c')] }))
    const other: SourceSpec = { kind: 'custom-text', slug: 'c', displayName: 'c', pipeline: 'light', config: { filePath: 'x' } }
    const out = await checkPodcasts([spec({ count: 2 }), other], fetchFeed)
    expect(fetchFeed).toHaveBeenCalledTimes(1)
    expect(out.blocker).toBeNull()
    expect(out.specs[0]?.config.episodeIds).toEqual(['a', 'b'])
    expect(out.specs[1]).toBe(other)
    expect(out.episodes.pod?.map(e => e.episodeId)).toEqual(['a', 'b'])
  })

  it('開跑前抓 feed 失敗時，訊息補上沒有呼叫 LLM', async () => {
    const fetchFeed = vi.fn(async () => {
      throw new FeedFetchError('https://x/feed.xml', 'HTTP 503')
    })
    const err = await checkPodcasts([spec({})], fetchFeed).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FeedFetchError)
    expect((err as Error).message).toBe('抓不到 RSS feed（HTTP 503），沒有呼叫 LLM：https://x/feed.xml')
  })

  it('feed 沒有帶音檔的集數時擋下，不呼叫 LLM', async () => {
    const out = await checkPodcasts([spec({})], async () => ({ title: 't', episodes: [] }))
    expect(out.blocker).toMatch(/pod.*沒有帶音檔的集數.*沒有呼叫 LLM|沒有呼叫 LLM[\s\S]*pod/)
  })

  it('選到的集數不是 MP3 時擋下並列出', async () => {
    const out = await checkPodcasts([spec({})], async () => ({ title: 't', episodes: [ep('a'), ep('m', { enclosureType: 'audio/x-m4a', enclosureUrl: 'https://x/m.m4a' })] }))
    expect(out.blocker).toMatch(/MP3[\s\S]*https:\/\/x\/m\.m4a/)
  })
})
