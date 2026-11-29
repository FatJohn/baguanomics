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
