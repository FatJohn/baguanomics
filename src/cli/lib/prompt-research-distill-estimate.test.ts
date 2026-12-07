import type { PodcastEpisode } from '../../sources/podcast-rss/index.js'
import type { SourceSpec } from '../../types.js'
import type { LlmRunEstimate } from './llm-run-budget.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_FORBIDDEN_PHRASES } from '../../__fixtures__/forbidden-phrases.js'
import { DISTILL_MAX_ATTEMPTS } from '../../distillers/build-digest.js'
import { COMPARE_CONCURRENCY, COMPARE_MAX_ATTEMPTS } from '../../gap/compare.js'
import { REPORT_ASPECTS_MAX_ATTEMPTS } from '../../gap/report-aspects.js'
import { LLM_SDK_MAX_RETRIES, LlmOutputError, transcribeCostUsd } from '../../llm.js'
import { EPISODE_CONCURRENCY } from '../../pipeline/deep-pipeline.js'
import { METHODS_MAX_ATTEMPTS } from '../../sources/yt-transcript/methods.js'
import { TRAJECTORY_MAX_ATTEMPTS } from '../../sources/yt-transcript/trajectory.js'
import { estimateTotalCalls } from './llm-run-budget.js'
import { estimateGapDiff, estimatePromptResearchDistill, estimateTranscribeUsd } from './prompt-research-distill-estimate.js'

function ytSpec(count: number, slug = 'yt'): SourceSpec {
  return { kind: 'yt-transcript', slug, displayName: slug, pipeline: 'deep', config: { playlistUrl: 'https://x/streams', count } }
}
function ytVideosSpec(videoUrls: string[], slug = 'yt'): SourceSpec {
  return { kind: 'yt-transcript', slug, displayName: slug, pipeline: 'deep', config: { videoUrls } }
}
function skillSpec(slug = 'skill'): SourceSpec {
  return { kind: 'skill-markdown', slug, displayName: slug, pipeline: 'light', config: { repoOwner: 'o', repoName: 'r', skillPath: 'p', ref: 'main' } }
}
function customTextSpec(filePath: string, slug = 'custom'): SourceSpec {
  return { kind: 'custom-text', slug, displayName: slug, pipeline: 'light', config: { filePath } }
}

// llm-run-budget.ts 沒 export HTTP 最壞值的算法，這裡照它的公式重算，只為斷言報告會印的數字。
function httpWorstCase(e: LlmRunEstimate): number {
  return e.terms.reduce((sum, t) => sum + t.units * t.callsPerUnit * t.httpMultiplier, 0)
}

const YT_PER_EPISODE = TRAJECTORY_MAX_ATTEMPTS
const YT_PER_RUN = METHODS_MAX_ATTEMPTS

describe('estimatePromptResearchDistill：公式', () => {
  it('yt-transcript count=5 → 12（5 × 2 抽軌跡 + 2 歸納方法）', () => {
    expect(estimateTotalCalls(estimatePromptResearchDistill([ytSpec(5)]))).toBe(12)
  })

  it('10 集 → 10 × 抽軌跡重試上限 + 1 × 歸納方法重試上限', () => {
    expect(estimateTotalCalls(estimatePromptResearchDistill([ytSpec(10)]))).toBe(10 * TRAJECTORY_MAX_ATTEMPTS + METHODS_MAX_ATTEMPTS)
  })

  it('只有 1 集時不含歸納方法', () => {
    const e = estimatePromptResearchDistill([ytSpec(1)])
    expect(estimateTotalCalls(e)).toBe(TRAJECTORY_MAX_ATTEMPTS)
    expect(e.terms.some(t => t.label.includes('歸納方法'))).toBe(false)
  })

  it('videoUrls 來源以影片數為集數', () => {
    const e = estimatePromptResearchDistill([ytVideosSpec(['https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://www.youtube.com/watch?v=bbbbbbbbbbb'])])
    expect(estimateTotalCalls(e)).toBe(2 * YT_PER_EPISODE + YT_PER_RUN)
  })

  it('直播頁釘了 videoIds（跳過沒字幕的集數後）以釘住的集數算', () => {
    const spec: SourceSpec = { kind: 'yt-transcript', slug: 'y', displayName: 'y', pipeline: 'deep', config: { playlistUrl: 'https://x/streams', count: 5, videoIds: ['a', 'b'] } }
    expect(estimateTotalCalls(estimatePromptResearchDistill([spec]))).toBe(2 * YT_PER_EPISODE + YT_PER_RUN)
  })

  it('config 沒帶合法 count 時 fallback 到 YtSourceConfigSchema 的預設值 5', () => {
    const spec: SourceSpec = { kind: 'yt-transcript', slug: 'y', displayName: 'y', pipeline: 'deep', config: { playlistUrl: 'https://x/streams' } }
    expect(estimateTotalCalls(estimatePromptResearchDistill([spec]))).toBe(12)
  })

  it('skill-markdown／custom-text 固定 DISTILL_MAX_ATTEMPTS 次', () => {
    expect(estimateTotalCalls(estimatePromptResearchDistill([skillSpec()]))).toBe(DISTILL_MAX_ATTEMPTS)
  })

  it('多個 source 加總', () => {
    const e = estimatePromptResearchDistill([ytSpec(5), skillSpec('a'), skillSpec('b')])
    expect(estimateTotalCalls(e)).toBe(12 + 2 * DISTILL_MAX_ATTEMPTS)
  })

  it('hTTP 最壞值 = 業務重試上限 × (SDK maxRetries + 1)', () => {
    expect(httpWorstCase(estimatePromptResearchDistill([ytSpec(5)]))).toBe(12 * (LLM_SDK_MAX_RETRIES + 1))
  })
})

describe('estimatePromptResearchDistill：peak（同時處理的集數）', () => {
  it('count=1 → 1、count=2 → 2、count 超過 EPISODE_CONCURRENCY 時封頂', () => {
    expect(estimatePromptResearchDistill([ytSpec(1)]).peak).toBe(1)
    expect(estimatePromptResearchDistill([ytSpec(2)]).peak).toBe(2)
    expect(estimatePromptResearchDistill([ytSpec(10)]).peak).toBe(EPISODE_CONCURRENCY)
    expect(estimatePromptResearchDistill([ytSpec(100)]).peak).toBe(EPISODE_CONCURRENCY)
  })

  it('skill-markdown 無扇出，peak=1；多個 source 取最大值不加總', () => {
    expect(estimatePromptResearchDistill([skillSpec()]).peak).toBe(1)
    expect(estimatePromptResearchDistill([ytSpec(2), skillSpec()]).peak).toBe(2)
  })
})

describe('estimatePromptResearchDistill：podcast-rss', () => {
  const podSpec: SourceSpec = { kind: 'podcast-rss', slug: 'pod', displayName: 'pod', pipeline: 'deep', config: { feedUrl: 'https://x/feed.xml', count: 5 } }
  const ep = (durationSec: number | null, enclosureBytes: number | null): PodcastEpisode => ({
    episodeId: 'e',
    title: 'e',
    publishedAt: null,
    enclosureUrl: 'https://x/e.mp3',
    enclosureType: 'audio/mpeg',
    enclosureBytes,
    durationSec,
    pageUrl: null,
  })

  it('每段轉寫 1 次：段數取片長與檔案大小切段後較多的那個，再加上與 YouTube 相同的蒸餾呼叫', () => {
    // 40 分鐘 10 MB → 依片長 2 段；20 分鐘 30 MB → 依大小 3 段；片長與大小都不明 → 1 段。
    const episodes = [ep(2400, 10_000_000), ep(1200, 30_000_000), ep(null, null)]
    const e = estimatePromptResearchDistill([podSpec], { pod: episodes })
    const stt = e.terms.find(t => t.label.includes('語音轉文字'))
    expect(stt?.units).toBe(6)
    expect(stt?.callsPerUnit).toBe(1)
    expect(estimateTotalCalls(e)).toBe(6 + 3 * YT_PER_EPISODE + YT_PER_RUN)
    expect(e.peak).toBe(EPISODE_CONCURRENCY)
  })

  it('沒有選集結果時以 count 當集數、每集 1 段', () => {
    const e = estimatePromptResearchDistill([podSpec])
    expect(e.terms.find(t => t.label.includes('語音轉文字'))?.units).toBe(5)
    expect(estimateTotalCalls(e)).toBe(5 + 5 * YT_PER_EPISODE + YT_PER_RUN)
  })
})

describe('estimateTranscribeUsd', () => {
  const ep = (durationSec: number | null): PodcastEpisode => ({ episodeId: 'e', title: 'e', publishedAt: null, enclosureUrl: 'https://x/e.mp3', enclosureType: 'audio/mpeg', enclosureBytes: null, durationSec, pageUrl: null })

  it('按片長乘每分鐘單價加總，片長不明的集數另外計數', () => {
    expect(estimateTranscribeUsd({ pod: [ep(3600), ep(1800), ep(null)] })).toEqual({
      episodes: 3,
      minutes: 90,
      usd: transcribeCostUsd(5400),
      episodesWithoutDuration: 1,
    })
  })
})

// mock 邊界：callStructured（LLM）與抓字幕／watch 頁，其餘真跑 dispatchSource。
// 探針讓目標 stage 永遠回不合格輸出，數丟例外前被呼叫幾次：這個數字由各 stage 的重試迴圈決定，
// 鎖的是「估算用的常數 === 程式實際行為」。

type StageBehavior
  = | { kind: 'succeed-after', failsBefore: number }
    | { kind: 'always-bad' }

const llmState = vi.hoisted(() => ({
  calls: {} as Record<string, number>,
  behaviors: {} as Record<string, StageBehavior>,
}))

function successFor(stage: string): unknown {
  if (stage === 'trajectory') {
    return { trajectories: [{ topic: '題目', steps: [
      { quote: '逐字稿內容', sec: 0, move: '注意到異常', why: null },
      { quote: '逐字稿內容', sec: 0, move: '提出另一種解釋', why: '原本的說法對不上' },
    ] }] }
  }
  if (stage === 'methods')
    return { methods: [{ name: '列對立假說', description: '先列另一種解釋。', whenToUse: '說法對不上時', evidence: [{ trajectoryId: 'E1-T1', steps: [2] }, { trajectoryId: 'E2-T1', steps: [2] }] }] }
  if (stage === 'distill') {
    return {
      analystFrames: [{ name: 'a', description: 'd', whenToApply: 'w', questions: ['q'], sourceRefs: [], citedSource: null, unsourcedClaim: false }],
      analysisChecks: [],
      vocabulary: [],
      compliance: { redFlags: [], suggestedDisclaimer: null },
    }
  }
  throw new Error(`unclassified stage in test mock: ${stage}`)
}

vi.mock('../../llm.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../llm.js')>()
  return {
    ...actual,
    callStructured: async ({ stage }: { stage: string }): Promise<unknown> => {
      const n = (llmState.calls[stage] ?? 0) + 1
      llmState.calls[stage] = n
      const behavior = llmState.behaviors[stage] ?? { kind: 'succeed-after', failsBefore: 0 }
      if (behavior.kind === 'always-bad' || n <= behavior.failsBefore)
        throw new actual.LlmOutputError(stage, new Error('probe'))
      return successFor(stage)
    },
  }
})

vi.mock('../../sources/yt-transcript/transcript-fetcher.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../sources/yt-transcript/transcript-fetcher.js')>()
  return {
    ...actual,
    fetchTranscript: async (videoId: string) => ({
      videoId,
      text: '[0:00] 逐字稿內容',
      chars: 11,
      segments: [{ offsetSec: 600, text: '逐字稿內容' }],
      language: 'zh-TW',
    }),
  }
})

vi.mock('../../sources/yt-transcript/video-meta.js', () => ({
  fetchVideoRef: async (videoId: string, durationSec: number, publishedAt: string) => ({
    videoId,
    title: 't',
    url: `https://www.youtube.com/watch?v=${videoId}`,
    publishedAt,
    durationSec,
  }),
}))

const TWO_VIDEOS = ytVideosSpec(['https://www.youtube.com/watch?v=7-V-NWQpF7I', 'https://www.youtube.com/watch?v=OAMCHF-82e8'])

async function runProbe(spec: SourceSpec = TWO_VIDEOS): Promise<unknown> {
  const { dispatchSource } = await import('../../sources/index.js')
  const runDir = mkdtempSync(join(tmpdir(), 'prd-estimate-test-'))
  try {
    return await dispatchSource(spec, runDir, { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES })
  }
  finally {
    rmSync(runDir, { recursive: true, force: true })
  }
}

describe('estimatePromptResearchDistill：mock callStructured，真跑 dispatchSource', () => {
  beforeEach(() => {
    llmState.calls = {}
    llmState.behaviors = {}
  })

  it('每個 stage 都重試到最後一次才成功時，總呼叫數等於估算（2 支影片 → 6）', async () => {
    llmState.behaviors = {
      // 呼叫次數按 stage 累計、兩集同時跑：兩集各自的前幾次都要失敗，所以乘上集數。
      trajectory: { kind: 'succeed-after', failsBefore: 2 * (TRAJECTORY_MAX_ATTEMPTS - 1) },
      methods: { kind: 'succeed-after', failsBefore: METHODS_MAX_ATTEMPTS - 1 },
    }

    const digest = await runProbe() as { trajectories: unknown[], methods: unknown[] }
    expect(digest.trajectories).toHaveLength(2)
    expect(digest.methods).toHaveLength(1)

    const total = Object.values(llmState.calls).reduce((a, b) => a + b, 0)
    expect(total).toBe(estimateTotalCalls(estimatePromptResearchDistill([TWO_VIDEOS])))
    expect(total).toBe(6)
  })

  it.each([
    ['trajectory', TRAJECTORY_MAX_ATTEMPTS],
    ['methods', METHODS_MAX_ATTEMPTS],
  ])('探針｜%s 永遠回不合格輸出 → 丟例外前呼叫次數等於估算常數', async (stage, expected) => {
    llmState.behaviors = { [stage]: { kind: 'always-bad' } }
    await expect(runProbe()).rejects.toThrow(LlmOutputError)
    // 抽軌跡同時處理兩集，一集丟錯時另一集可能已經打出去，所以按集數換算。
    expect((llmState.calls[stage] ?? 0) % expected).toBe(0)
    expect(llmState.calls[stage]).toBeGreaterThanOrEqual(expected)
    expect(llmState.calls[stage]).toBeLessThanOrEqual(expected * 2)
  })

  it('探針｜custom-text distill 永遠回不合格輸出 → DISTILL_MAX_ATTEMPTS 次', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prd-custom-text-'))
    const filePath = join(dir, 'source.txt')
    writeFileSync(filePath, '測試素材：分析框架的原始內容', 'utf8')
    try {
      llmState.behaviors = { distill: { kind: 'always-bad' } }
      await expect(runProbe(customTextSpec(filePath))).rejects.toThrow(LlmOutputError)
      expect(llmState.calls.distill).toBe(DISTILL_MAX_ATTEMPTS)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('estimateGapDiff：報告拆面向一次加每支影片比對一次', () => {
  it('3 支影片 → 1 × REPORT_ASPECTS_MAX_ATTEMPTS + 3 × COMPARE_MAX_ATTEMPTS，尖峰取影片數與並行上限的小者', () => {
    const e = estimateGapDiff(3)
    expect(e.script).toBe('gap')
    expect(estimateTotalCalls(e)).toBe(REPORT_ASPECTS_MAX_ATTEMPTS + 3 * COMPARE_MAX_ATTEMPTS)
    expect(e.terms.map(t => t.units)).toEqual([1, 3])
    expect(httpWorstCase(e)).toBe((REPORT_ASPECTS_MAX_ATTEMPTS + 3 * COMPARE_MAX_ATTEMPTS) * (LLM_SDK_MAX_RETRIES + 1))
    expect(e.peak).toBe(Math.min(3, COMPARE_CONCURRENCY))
    expect(estimateGapDiff(1).peak).toBe(1)
    expect(estimateGapDiff(COMPARE_CONCURRENCY + 2).peak).toBe(COMPARE_CONCURRENCY)
  })
})
