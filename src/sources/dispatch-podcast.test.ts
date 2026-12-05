import type { TranscriptInput } from '../pipeline/deep-pipeline.js'
import type { DeepPipelinePromptVars } from '../pipeline/prompt-vars.js'
import type { SourceSpec } from '../types.js'
import type { PodcastEpisode } from './podcast-rss/index.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_FORBIDDEN_PHRASES } from '../__fixtures__/forbidden-phrases.js'

const { runDeepPipelineMock, downloadAudioMock, transcribeMp3Mock } = vi.hoisted(() => ({
  runDeepPipelineMock: vi.fn(),
  downloadAudioMock: vi.fn(),
  transcribeMp3Mock: vi.fn(),
}))

function ep(id: string, over: Partial<PodcastEpisode> = {}): PodcastEpisode {
  return { episodeId: id, title: `標題 ${id}`, publishedAt: '2026-11-01T00:00:00.000Z', enclosureUrl: `https://x/${id}.mp3`, enclosureType: 'audio/mpeg', enclosureBytes: null, durationSec: 600, pageUrl: null, ...over }
}

vi.mock('../pipeline/deep-pipeline.js', () => ({ runDeepPipeline: runDeepPipelineMock }))
vi.mock('../audio/download-audio.js', async importActual => ({ ...(await importActual<typeof import('../audio/download-audio.js')>()), downloadAudio: downloadAudioMock }))
vi.mock('../audio/transcribe-mp3.js', async importActual => ({ ...(await importActual<typeof import('../audio/transcribe-mp3.js')>()), transcribeMp3: transcribeMp3Mock }))
vi.mock('./podcast-rss/index.js', async importActual => ({
  ...(await importActual<typeof import('./podcast-rss/index.js')>()),
  fetchPodcastFeed: vi.fn(async () => ({ title: 'feed', episodes: [ep('a', { pageUrl: 'https://x/page/a' }), ep('b', { publishedAt: null }), ep('c')] })),
}))

const { dispatchSource } = await import('./index.js')

function spec(config: Record<string, unknown>): SourceSpec {
  return { kind: 'podcast-rss', slug: 'pod', displayName: 'pod', pipeline: 'deep', config: { feedUrl: 'https://x/feed.xml', ...config } }
}

describe('dispatchSource：podcast-rss', () => {
  beforeEach(() => {
    runDeepPipelineMock.mockReset()
    downloadAudioMock.mockReset().mockImplementation(async (url: string) => ({ data: new TextEncoder().encode(url), mimeType: 'audio/mpeg' }))
    transcribeMp3Mock.mockReset().mockImplementation(async (_audio: Uint8Array, episodeId: string) => ({ text: `[0:00] ${episodeId} 逐字稿`, durationSec: 1234.6 }))
  })

  it('只跑釘住的集數：下載、轉寫後交給 deep pipeline，提示詞用 podcast 字眼', async () => {
    await dispatchSource(spec({ episodeIds: ['b', 'a'] }), '.', { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES })
    expect(downloadAudioMock.mock.calls.map(c => c[0])).toEqual(['https://x/b.mp3', 'https://x/a.mp3'])
    const inputs = runDeepPipelineMock.mock.calls[0]?.[0] as TranscriptInput[]
    expect(inputs).toEqual([
      { episodeId: 'b', title: '標題 b', url: 'https://x/b.mp3', publishedAt: null, durationSec: 1234, transcriptText: '[0:00] b 逐字稿' },
      { episodeId: 'a', title: '標題 a', url: 'https://x/page/a', publishedAt: '2026-11-01T00:00:00.000Z', durationSec: 1234, transcriptText: '[0:00] a 逐字稿' },
    ])
    const vars = runDeepPipelineMock.mock.calls[0]?.[3] as DeepPipelinePromptVars
    expect(vars.sourceKindLabel).toBe('Podcast')
    expect(vars.forbiddenPhrases).toBe(FIXTURE_FORBIDDEN_PHRASES)
  })

  it('沒釘集數時取最新 count 集', async () => {
    await dispatchSource(spec({ count: 2 }), '.', { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES })
    expect((runDeepPipelineMock.mock.calls[0]?.[0] as TranscriptInput[]).map(i => i.episodeId)).toEqual(['a', 'b'])
  })

  it('某集轉寫失敗時丟錯，不跑 pipeline', async () => {
    transcribeMp3Mock.mockRejectedValueOnce(new Error('stt boom'))
    await expect(dispatchSource(spec({ count: 2 }), '.', { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES })).rejects.toThrow('stt boom')
    expect(runDeepPipelineMock).not.toHaveBeenCalled()
  })
})
