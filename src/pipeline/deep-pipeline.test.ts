import type { SourceSpec } from '../types.js'
import type { TranscriptInput } from './deep-pipeline.js'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEST_YT_VARS } from '../__fixtures__/forbidden-phrases.js'
import { callStructured, LlmOutputError } from '../llm.js'
import { EPISODE_CONCURRENCY, runDeepPipeline } from './deep-pipeline.js'

vi.mock('../llm.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../llm.js')>()),
  callStructured: vi.fn(),
}))

const mockCall = vi.mocked(callStructured)
const SPEC: SourceSpec = { kind: 'yt-transcript', slug: 'src', displayName: 'd', pipeline: 'deep', config: {} }

function input(id: string): TranscriptInput {
  return {
    episodeId: id,
    title: `title ${id}`,
    url: `https://www.youtube.com/watch?v=${id}`,
    publishedAt: null,
    durationSec: 120,
    transcriptText: `[0:10] ${id} 覺得不對勁\n[1:00] ${id} 換個角度看`,
  }
}

function trajectoryFor(id: string) {
  return { trajectories: [{ topic: `題目 ${id}`, steps: [
    { quote: `${id} 覺得不對勁`, sec: 10, move: '注意到異常', why: null },
    { quote: `${id} 換個角度看`, sec: 60, move: '換一個領域找證據', why: '原本的解釋說不通' },
  ] }] }
}

const METHODS = { methods: [{ name: '換角度找證據', description: '原本的解釋說不通時換一個領域看。', whenToUse: '解釋與觀察對不上時', evidence: [{ trajectoryId: 'E1-T1', steps: [2] }, { trajectoryId: 'E2-T1', steps: [2] }] }] }

function mockStages(trajectory: (episodeId: string) => unknown) {
  mockCall.mockImplementation(async (p) => {
    if (p.stage === 'trajectory')
      return trajectory(/^episodeId: (\S+)/.exec(p.user)?.[1] ?? '')
    if (p.stage === 'methods')
      return METHODS
    throw new Error(`unexpected stage ${p.stage}`)
  })
}

function stageCalls(stage: string): number {
  return mockCall.mock.calls.filter(c => c[0].stage === stage).length
}

describe('runDeepPipeline', () => {
  let runDir: string
  beforeEach(() => {
    runDir = mkdtempSync(join(tmpdir(), 'deep-'))
    mockCall.mockReset()
  })
  afterEach(() => rmSync(runDir, { recursive: true, force: true }))

  it('沒有任何一集時丟錯，且不呼叫 LLM', async () => {
    await expect(runDeepPipeline([], SPEC, runDir, TEST_YT_VARS)).rejects.toThrow(/src.*沒有可蒸餾的集數/)
    expect(mockCall).not.toHaveBeenCalled()
  })

  it('每集抽一次軌跡、每個來源歸納一次方法，digest 只帶軌跡與方法', async () => {
    mockStages(trajectoryFor)
    const digest = await runDeepPipeline([input('epA'), input('epB')], SPEC, runDir, TEST_YT_VARS)
    expect(stageCalls('trajectory')).toBe(2)
    expect(stageCalls('methods')).toBe(1)
    expect(mockCall).toHaveBeenCalledTimes(3)
    expect(digest.sourceSlug).toBe('src')
    expect(digest.trajectories.map(t => [t.id, t.episodeId])).toEqual([['E1-T1', 'epA'], ['E2-T1', 'epB']])
    expect(digest.methods.map(m => m.name)).toEqual(['換角度找證據'])
    expect(digest.analystFrames).toEqual([])
    expect(digest.vocabulary).toEqual([])
    expect(digest.compliance?.redFlags ?? []).toEqual([])
    expect(digest.rawSourceRef.url).toBe('https://www.youtube.com/watch?v=epA')
  })

  it('run 目錄留下每集逐字稿、每集軌跡、來源方法與丟棄紀錄', async () => {
    mockStages(id => id === 'epB'
      ? { trajectories: [...trajectoryFor(id).trajectories, { topic: '編的', steps: [{ quote: '沒講過的話', sec: 10, move: 'm', why: null }, { quote: '也沒講過', sec: 60, move: 'm', why: 'w' }] }] }
      : trajectoryFor(id))
    const inputs = [input('epA'), input('epB')]
    await runDeepPipeline(inputs, SPEC, runDir, TEST_YT_VARS)
    const dir = join(runDir, 'per-source', 'src')
    expect(readFileSync(join(dir, 'transcripts', 'E1.txt'), 'utf8')).toBe(inputs[0]?.transcriptText)
    expect(readFileSync(join(dir, 'transcripts', 'E2.txt'), 'utf8')).toBe(inputs[1]?.transcriptText)
    const e2 = JSON.parse(readFileSync(join(dir, 'trajectories', 'E2.json'), 'utf8')) as { episodeId: string, url: string, trajectories: Array<{ id: string }> }
    expect(e2).toMatchObject({ episodeId: 'epB', url: inputs[1]?.url, title: 'title epB' })
    expect(e2.trajectories.map(t => t.id)).toEqual(['E2-T1'])
    expect(existsSync(join(dir, 'trajectories', 'E1.json'))).toBe(true)
    const methods = JSON.parse(readFileSync(join(dir, 'methods.json'), 'utf8')) as Array<{ name: string }>
    expect(methods.map(m => m.name)).toEqual(['換角度找證據'])
    const dropped = JSON.parse(readFileSync(join(dir, 'dropped.json'), 'utf8')) as { trajectories: Array<{ topic: string }>, methods: unknown[] }
    expect(dropped.trajectories.map(t => t.topic)).toEqual(['編的'])
    expect(dropped.methods).toEqual([])
  })

  it('全部集數都抽不出軌跡時照常完成並警告，不呼叫歸納方法', async () => {
    mockStages(() => ({ trajectories: [] }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const digest = await runDeepPipeline([input('epA'), input('epB')], SPEC, runDir, TEST_YT_VARS)
      expect(digest.trajectories).toEqual([])
      expect(digest.methods).toEqual([])
      expect(stageCalls('methods')).toBe(0)
      expect(warn.mock.calls.flat().join('\n')).toMatch(/src.*沒有抽出任何思路軌跡/)
    }
    finally {
      warn.mockRestore()
    }
  })

  it('後面的集數失敗時，前面集數被丟的軌跡已經寫進丟棄紀錄', async () => {
    const fabricated = { topic: '編的', steps: [{ quote: '沒講過的話', sec: 10, move: 'm', why: null }, { quote: '也沒講過', sec: 60, move: 'm', why: 'w' }] }
    mockCall.mockImplementation(async (p) => {
      if (p.user.startsWith('episodeId: epB')) {
        await new Promise(r => setTimeout(r, 20))
        throw new LlmOutputError(p.stage, new Error('bad'))
      }
      return { trajectories: [fabricated] }
    })
    await expect(runDeepPipeline([input('epA'), input('epB')], SPEC, runDir, TEST_YT_VARS)).rejects.toThrow(LlmOutputError)
    const dropped = JSON.parse(readFileSync(join(runDir, 'per-source', 'src', 'dropped.json'), 'utf8')) as { trajectories: Array<{ episodeId: string }>, methods: unknown[] }
    expect(dropped.trajectories.map(t => t.episodeId)).toEqual(['epA'])
    expect(dropped.methods).toEqual([])
  })

  it('只有一集時不呼叫歸納方法', async () => {
    mockStages(trajectoryFor)
    const digest = await runDeepPipeline([input('epA')], SPEC, runDir, TEST_YT_VARS)
    expect(stageCalls('methods')).toBe(0)
    expect(digest.trajectories).toHaveLength(1)
    expect(digest.methods).toEqual([])
  })
})

describe('deep pipeline 尖峰並行上限', () => {
  // 專案規則：對 LLM 的尖峰並行不得超過 10——共用 API key 在短時間內打出高並行請求
  // 會被平台判定為異常流量而降級（甚至停用），不是單純的效能考量。每集只有一次抽軌跡呼叫，
  // 尖峰就是同時處理的集數。
  it('同時處理的集數不超過 10', () => {
    expect(EPISODE_CONCURRENCY).toBeLessThanOrEqual(10)
  })
})
