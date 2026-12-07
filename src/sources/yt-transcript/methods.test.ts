import type { Trajectory } from '../../types.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEST_YT_VARS } from '../../__fixtures__/forbidden-phrases.js'
import { callStructured, LlmOutputError } from '../../llm.js'
import { createLogger } from './logger.js'
import { buildMethodsUserPrompt, METHODS_MAX_ATTEMPTS, runMethods } from './methods.js'

vi.mock('../../llm.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../llm.js')>()),
  callStructured: vi.fn(),
}))

const mockCall = vi.mocked(callStructured)

function traj(id: string, episodeId: string, secs: number[]): Trajectory {
  return {
    id,
    episodeId,
    url: `https://www.youtube.com/watch?v=${episodeId}`,
    publishedAt: null,
    topic: `題目 ${id}`,
    steps: secs.map((sec, i) => ({ quote: `原話${i + 1}`, sec, move: `動作${i + 1}`, why: i === 0 ? null : `理由${i + 1}` })),
  }
}

const TRAJECTORIES = [
  traj('E1-T1', 'epA', [100, 160, 400]),
  traj('E1-T2', 'epA', [900, 950]),
  traj('E2-T1', 'epB', [30, 80, 200]),
]

const METHOD = {
  name: '從異常列對立假說',
  description: '看到走勢不合常理時，先列出另一種解釋，再找能區分兩者的資料。',
  whenToUse: '價格變動的幅度與流行說法對不上時',
  evidence: [{ trajectoryId: 'E1-T1', steps: [1, 2] }, { trajectoryId: 'E2-T1', steps: [3] }],
}

describe('runMethods', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'methods-'))
    mockCall.mockReset()
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  async function run(response: unknown, trajectories: readonly Trajectory[] = TRAJECTORIES) {
    mockCall.mockResolvedValueOnce(response)
    const logger = createLogger({ runId: 'r', runDir: dir })
    try {
      return await runMethods(trajectories, logger, TEST_YT_VARS)
    }
    finally {
      logger.close()
    }
  }

  it('keeps a method backed by two episodes and resolves its evidence to clickable sources', async () => {
    const out = await run({ methods: [METHOD] })
    expect(out.dropped).toEqual([])
    expect(out.methods).toHaveLength(1)
    expect(out.methods[0]).toMatchObject({
      name: METHOD.name,
      description: METHOD.description,
      whenToUse: METHOD.whenToUse,
      evidence: [
        { trajectoryId: 'E1-T1', steps: [1, 2], source: { url: 'https://www.youtube.com/watch?v=epA', startSec: 100, endSec: 160, publishedAt: null } },
        { trajectoryId: 'E2-T1', steps: [3], source: { url: 'https://www.youtube.com/watch?v=epB', startSec: 200, endSec: 200, publishedAt: null } },
      ],
    })
    expect(out.methods[0]?.id).toMatch(/^[0-9a-f]{8}$/)
    expect(mockCall.mock.calls[0]?.[0]).toMatchObject({ stage: 'methods', user: buildMethodsUserPrompt(TRAJECTORIES) })
  })

  it.each([
    ['evidence from a single episode', { evidence: [{ trajectoryId: 'E1-T1', steps: [1] }, { trajectoryId: 'E1-T2', steps: [2] }] }, /只涵蓋 1 集/],
    ['no evidence', { evidence: [] }, /只涵蓋 0 集/],
    ['an unknown trajectory id', { evidence: [{ trajectoryId: 'E1-T1', steps: [1] }, { trajectoryId: 'E9-T9', steps: [1] }] }, /E9-T9.*不存在/],
    ['a step number outside the trajectory', { evidence: [{ trajectoryId: 'E1-T2', steps: [3] }, { trajectoryId: 'E2-T1', steps: [1] }] }, /E1-T2.*第 3 步/],
    ['an evidence entry without steps', { evidence: [{ trajectoryId: 'E1-T1', steps: [] }, { trajectoryId: 'E2-T1', steps: [1] }] }, /E1-T1.*沒有指到步驟/],
    ['a digit in the name', { name: '看 10 年期利差' }, /阿拉伯數字/],
    ['a full-width digit in the description', { description: '回頭看２０１８年的情況' }, /阿拉伯數字/],
    ['a digit in whenToUse', { whenToUse: '指數跌破 5 日線時' }, /阿拉伯數字/],
    ['a forbidden phrase', { description: '判斷什麼時候該做空' }, /禁用語/],
    ['a ticker direction', { description: '台積電這檔要加碼的時候' }, /個股/],
    ['an empty description', { description: ' ' }, /description 是空的/],
  ])('drops a method with %s', async (_name, patch, reason) => {
    const out = await run({ methods: [{ ...METHOD, ...patch }, METHOD] })
    expect(out.methods.map(m => m.name)).toEqual([METHOD.name])
    expect(out.dropped).toHaveLength(1)
    expect(out.dropped[0]?.name).toBe({ ...METHOD, ...patch }.name)
    expect(out.dropped[0]?.evidence).toEqual({ ...METHOD, ...patch }.evidence)
    expect(out.dropped[0]?.reasons.join('\n')).toMatch(reason)
  })

  it('makes no LLM call when the trajectories come from one episode', async () => {
    const logger = createLogger({ runId: 'r', runDir: dir })
    const out = await runMethods(TRAJECTORIES.filter(t => t.episodeId === 'epA'), logger, TEST_YT_VARS)
    logger.close()
    expect(out).toEqual({ methods: [], dropped: [] })
    expect(mockCall).not.toHaveBeenCalled()
  })

  it('accepts zero methods without retrying', async () => {
    const out = await run({ methods: [] })
    expect(out).toEqual({ methods: [], dropped: [] })
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('retries LlmOutputError up to METHODS_MAX_ATTEMPTS and not network errors', async () => {
    const logger = createLogger({ runId: 'r', runDir: dir })
    mockCall.mockRejectedValue(new LlmOutputError('methods', new Error('bad')))
    await expect(runMethods(TRAJECTORIES, logger, TEST_YT_VARS)).rejects.toBeInstanceOf(LlmOutputError)
    expect(mockCall).toHaveBeenCalledTimes(METHODS_MAX_ATTEMPTS)
    mockCall.mockReset()
    mockCall.mockRejectedValue(new Error('ECONNRESET'))
    await expect(runMethods(TRAJECTORIES, logger, TEST_YT_VARS)).rejects.toThrow('ECONNRESET')
    expect(mockCall).toHaveBeenCalledTimes(1)
    logger.close()
  })
})

describe('buildMethodsUserPrompt', () => {
  it('lists every trajectory with its id, episode number and numbered steps', () => {
    const p = buildMethodsUserPrompt(TRAJECTORIES)
    expect(p).toContain('## E1-T1｜第 1 集｜題目 E1-T1')
    expect(p).toContain('## E2-T1｜第 2 集｜題目 E2-T1')
    expect(p).toContain('1. 動作1｜原話：「原話1」')
    expect(p).toContain('2. 動作2｜為什麼跳過來：理由2｜原話：「原話2」')
  })

  it('labels each trajectory with the episode number in its id when an earlier episode has none', () => {
    const p = buildMethodsUserPrompt([traj('E2-T1', 'epB', [30, 80]), traj('E3-T1', 'epC', [10, 20])])
    expect(p).toContain('## E2-T1｜第 2 集｜')
    expect(p).toContain('## E3-T1｜第 3 集｜')
  })
})
