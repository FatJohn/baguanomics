import type { SourceSpec } from '../types.js'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { FIXTURE_FORBIDDEN_PHRASES } from '../__fixtures__/forbidden-phrases.js'

const lockupHtml = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'yt-transcript/__fixtures__/streams-lockup-2026.html'), 'utf8')

const { runDeepPipelineMock } = vi.hoisted(() => ({ runDeepPipelineMock: vi.fn() }))

vi.mock('../pipeline/deep-pipeline.js', () => ({ runDeepPipeline: runDeepPipelineMock }))
vi.mock('./yt-transcript/index.js', async importActual => ({
  ...(await importActual<typeof import('./yt-transcript/index.js')>()),
  fetchStreamsPage: vi.fn(async () => lockupHtml),
  fetchTranscript: vi.fn(async (videoId: string) => ({ videoId, text: '[0:00] hi', chars: 9, segments: [{ offsetSec: 0, text: 'hi' }], language: 'zh-TW' })),
  // 只有 lockupVid01 的影片頁讀得到發布時間，其餘回傳呼叫端給的 fallback
  fetchVideoRef: vi.fn(async (videoId: string, durationSec: number, fallbackPublishedAt: string | null) => ({
    videoId,
    title: videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    publishedAt: videoId === 'lockupVid01' ? '2026-11-20T08:30:00.000Z' : fallbackPublishedAt,
    durationSec,
  })),
}))

const { dispatchSource } = await import('./index.js')

describe('dispatchSource：直播頁來源', () => {
  it('config 釘了 videoIds 時只跑釘住的集數', async () => {
    const spec: SourceSpec = { kind: 'yt-transcript', slug: 's', displayName: 'd', pipeline: 'deep', config: { playlistUrl: 'https://www.youtube.com/@x/streams', count: 3, videoIds: ['lockupVid01', 'lockupVid03'] } }
    await dispatchSource(spec, '.', { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES })
    const inputs = runDeepPipelineMock.mock.calls[0]?.[0] as Array<{ episodeId: string }>
    expect(inputs.map(i => i.episodeId)).toEqual(['lockupVid01', 'lockupVid03'])
  })

  it('釘住的集數在直播頁上找不到時丟錯並列出 id，不跑 pipeline', async () => {
    runDeepPipelineMock.mockClear()
    const spec: SourceSpec = { kind: 'yt-transcript', slug: 's', displayName: 'd', pipeline: 'deep', config: { playlistUrl: 'https://www.youtube.com/@x/streams', count: 2, videoIds: ['lockupVid01', 'goneVideo01'] } }
    await expect(dispatchSource(spec, '.', { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES })).rejects.toThrow(/goneVideo01/)
    expect(runDeepPipelineMock).not.toHaveBeenCalled()
  })
})

describe('dispatchSource：發布時間', () => {
  it('直播頁選到的集數用影片頁的發布時間，讀不到時是 null；標題沿用直播頁', async () => {
    runDeepPipelineMock.mockClear()
    const spec: SourceSpec = { kind: 'yt-transcript', slug: 's', displayName: 'd', pipeline: 'deep', config: { playlistUrl: 'https://www.youtube.com/@x/streams', count: 2, videoIds: ['lockupVid01', 'lockupVid03'] } }
    await dispatchSource(spec, '.', { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES })
    const inputs = runDeepPipelineMock.mock.calls[0]?.[0] as Array<{ episodeId: string, title: string, publishedAt: string | null }>
    expect(inputs.map(i => [i.episodeId, i.publishedAt])).toEqual([['lockupVid01', '2026-11-20T08:30:00.000Z'], ['lockupVid03', null]])
    expect(inputs[0]?.title).toMatch(/盤前解析/)
  })

  it('指定影片讀不到發布時間時是 null，不填執行當下的時間', async () => {
    runDeepPipelineMock.mockClear()
    const spec: SourceSpec = { kind: 'yt-transcript', slug: 's', displayName: 'd', pipeline: 'deep', config: { videoUrls: ['https://www.youtube.com/watch?v=abc12345678'] } }
    await dispatchSource(spec, '.', { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES })
    const inputs = runDeepPipelineMock.mock.calls[0]?.[0] as Array<{ publishedAt: string | null }>
    expect(inputs[0]?.publishedAt).toBeNull()
  })
})
