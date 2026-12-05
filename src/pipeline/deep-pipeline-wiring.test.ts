import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { TEST_YT_VARS } from '../__fixtures__/forbidden-phrases.js'
import { distillTranscriptToDigest } from '../distillers/transcript-to-digest.js'
import { runDeepPipeline } from './deep-pipeline.js'

vi.mock('../distillers/transcript-to-digest.js', () => ({ distillTranscriptToDigest: vi.fn() }))
vi.mock('../sources/yt-transcript/index.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../sources/yt-transcript/index.js')>()),
  runSegmenter: vi.fn(async (_t: string, episodeId: string) => ({
    episodeId,
    durationSec: 60,
    segments: [{ startSec: 0, endSec: 60, topic: 'market', headline: 'h', relevance: 1 }],
    keptTopics: ['market'],
    droppedMinutes: { joke: 0, ad: 0, chitchat: 0, other: 0 },
  })),
  runAllLenses: vi.fn(async () => ({
    events: { events: [] },
    cited_sources: { sources: [] },
    entities: { entities: [] },
    reasoning_chains: { chains: [] },
    impacts: { impacts: [] },
    analyst_frames: { frames: [] },
  })),
  runConsolidator: vi.fn(async () => '# md'),
}))

describe('runDeepPipeline：被丟框架紀錄的位置', () => {
  it('把 run 目錄交給 distill，被丟框架紀錄才寫得進 run 目錄', async () => {
    const runDir = mkdtempSync(join(tmpdir(), 'deep-wiring-'))
    try {
      const spec = { kind: 'podcast-rss', slug: 'pod', displayName: 'd', pipeline: 'deep', config: {} } as const
      const input = { episodeId: 'tag:soundcloud,2010:tracks/1', title: 't', url: 'https://x.test/ep', publishedAt: null, durationSec: 60, transcriptText: '[0:00] hi' }
      await runDeepPipeline([input], spec, runDir, TEST_YT_VARS)
      expect(vi.mocked(distillTranscriptToDigest).mock.calls[0]?.[0].runDir).toBe(runDir)
    }
    finally {
      rmSync(runDir, { recursive: true, force: true })
    }
  })
})
