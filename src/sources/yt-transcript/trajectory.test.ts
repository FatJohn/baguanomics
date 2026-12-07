import type { TranscriptInput } from '../../pipeline/deep-pipeline.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEST_YT_VARS } from '../../__fixtures__/forbidden-phrases.js'
import { callStructured, LlmOutputError } from '../../llm.js'
import { createLogger } from './logger.js'
import { runTrajectories, TRAJECTORY_MAX_ATTEMPTS } from './trajectory.js'

vi.mock('../../llm.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../llm.js')>()),
  callStructured: vi.fn(),
}))

const mockCall = vi.mocked(callStructured)

const TRANSCRIPT = [
  '[18:02] 美元這幾天漲得太快',
  '[18:10] 不像是單純看好經濟',
  '[19:30] 我懷疑是市場缺錢',
  '[19:41] 所以去看公債買回的量',
  '[24:05] 可是經濟成長率這麼高',
  '[24:12] 憑什麼不緊縮',
  '[25:40] 你看奢侈品都在降價',
].join('\n')

const INPUT: TranscriptInput = {
  episodeId: 'vid00000001',
  title: 't',
  url: 'https://www.youtube.com/watch?v=vid00000001',
  publishedAt: '2026-12-04T00:30:00.000Z',
  durationSec: 1540,
  transcriptText: TRANSCRIPT,
}

const STEPS = [
  { quote: '美元這幾天漲得太快', sec: 1082, move: '注意到異常', why: null },
  { quote: '我懷疑是市場缺錢', sec: 1170, move: '提出另一種解釋', why: '單純看好經濟說不通' },
  { quote: '憑什麼不緊縮', sec: 1452, move: '反問自己的結論', why: '成長數字與寬鬆的推論矛盾' },
  { quote: '奢侈品都在降價', sec: 1540, move: '換一個領域找證據', why: '總體數字看不出體感' },
]

function trajectory(steps: unknown[] = STEPS, topic = '美元走勢與流動性') {
  return { topic, steps }
}

describe('runTrajectories', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'traj-'))
    mockCall.mockReset()
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  async function run(response: unknown, input = INPUT) {
    mockCall.mockResolvedValueOnce(response)
    const logger = createLogger({ runId: 'r', runDir: dir })
    try {
      return await runTrajectories(input, 3, logger, TEST_YT_VARS)
    }
    finally {
      logger.close()
    }
  }

  it('keeps a trajectory whose quotes all match, in the original step order', async () => {
    const out = await run({ trajectories: [trajectory()] })
    expect(out.dropped).toEqual([])
    expect(out.trajectories).toEqual([{
      id: 'E3-T1',
      episodeId: 'vid00000001',
      url: INPUT.url,
      publishedAt: INPUT.publishedAt,
      topic: '美元走勢與流動性',
      steps: STEPS,
    }])
    expect(mockCall.mock.calls[0]?.[0]).toMatchObject({ stage: 'trajectory', user: `episodeId: vid00000001\n\n---\n\n${TRANSCRIPT}` })
  })

  it('drops the whole trajectory and records the step when a quote is not near its second', async () => {
    const bad = [STEPS[0], { ...STEPS[1], quote: '聯準會已經沒有子彈' }, STEPS[2]]
    const out = await run({ trajectories: [trajectory(bad, '編出來的'), trajectory()] })
    expect(out.trajectories.map(t => t.id)).toEqual(['E3-T1'])
    expect(out.trajectories[0]?.topic).toBe('美元走勢與流動性')
    expect(out.dropped).toHaveLength(1)
    expect(out.dropped[0]).toMatchObject({ episodeId: 'vid00000001', topic: '編出來的', steps: bad })
    expect(out.dropped[0]?.reasons).toEqual([expect.stringMatching(/第 2 步.*引句不在/)])
  })

  it('drops a quote that exists in the transcript but far from the given second', async () => {
    const out = await run({ trajectories: [trajectory([STEPS[0], { ...STEPS[3], sec: 1082 }])] })
    expect(out.trajectories).toEqual([])
    expect(out.dropped[0]?.reasons).toEqual([expect.stringMatching(/第 2 步.*引句不在/)])
  })

  it('treats quotes that differ only in whitespace or punctuation as matching', async () => {
    const out = await run({ trajectories: [trajectory([
      { ...STEPS[0], quote: '美元這幾天，漲得 太快。' },
      { ...STEPS[1], quote: '我懷疑是市場缺錢，所以去看公債買回的量' },
    ])] })
    expect(out.dropped).toEqual([])
    expect(out.trajectories).toHaveLength(1)
  })

  it.each([
    ['only one step', [STEPS[0]], /至少要兩步/],
    ['negative second', [{ ...STEPS[0], sec: -1 }, STEPS[1]], /第 1 步.*秒數/],
    ['second past the duration', [STEPS[0], { ...STEPS[1], sec: 9999 }], /第 2 步.*秒數.*片長/],
    ['second past the duration but with the quote still inside the window', [STEPS[0], { ...STEPS[3], sec: 1560 }], /第 2 步.*秒數.*片長/],
    ['empty quote', [{ ...STEPS[0], quote: ' ，' }, STEPS[1]], /第 1 步.*引句/],
    ['quote longer than 30 characters', [{ ...STEPS[0], quote: '美元這幾天漲得太快不像是單純看好經濟'.repeat(2) }, STEPS[1]], /第 1 步.*30 字/],
    ['later step without a reason', [STEPS[0], { ...STEPS[1], why: null }], /第 2 步.*為什麼/],
    ['forbidden phrase in move', [STEPS[0], { ...STEPS[1], move: '判斷該做空' }], /第 2 步.*禁用語/],
    ['ticker direction in why', [STEPS[0], { ...STEPS[1], why: '2330 這檔在加碼' }], /第 2 步.*個股/],
  ])('drops a trajectory with %s', async (_name, steps, reason) => {
    const out = await run({ trajectories: [trajectory(steps)] })
    expect(out.trajectories).toEqual([])
    expect(out.dropped[0]?.reasons.join('\n')).toMatch(reason)
  })

  it('stores null for a blank reason on the first step, which has no previous step', async () => {
    const out = await run({ trajectories: [trajectory([{ ...STEPS[0], why: ' ' }, STEPS[1]])] })
    expect(out.dropped).toEqual([])
    expect(out.trajectories[0]?.steps[0]?.why).toBeNull()
  })

  it('does not apply the forbidden phrase check to the speaker quote', async () => {
    const transcript = `${TRANSCRIPT}\n[25:50] 很多人想做空美元`
    const steps = [STEPS[0], { quote: '很多人想做空美元', sec: 1550, move: '轉述市場看法', why: '對照自己的判斷' }]
    const out = await run({ trajectories: [trajectory(steps)] }, { ...INPUT, transcriptText: transcript, durationSec: 1550 })
    expect(out.dropped).toEqual([])
  })

  it('skips the duration check when the duration is unknown', async () => {
    const out = await run({ trajectories: [trajectory()] }, { ...INPUT, durationSec: 0 })
    expect(out.trajectories).toHaveLength(1)
  })

  it('accepts zero trajectories without retrying', async () => {
    const out = await run({ trajectories: [] })
    expect(out).toEqual({ trajectories: [], dropped: [] })
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('does not retry when every trajectory is dropped', async () => {
    const out = await run({ trajectories: [trajectory([STEPS[0]])] })
    expect(out.trajectories).toEqual([])
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('retries LlmOutputError up to TRAJECTORY_MAX_ATTEMPTS and not network errors', async () => {
    const logger = createLogger({ runId: 'r', runDir: dir })
    mockCall.mockRejectedValue(new LlmOutputError('trajectory', new Error('bad')))
    await expect(runTrajectories(INPUT, 1, logger, TEST_YT_VARS)).rejects.toBeInstanceOf(LlmOutputError)
    expect(mockCall).toHaveBeenCalledTimes(TRAJECTORY_MAX_ATTEMPTS)
    mockCall.mockReset()
    mockCall.mockRejectedValue(new Error('ECONNRESET'))
    await expect(runTrajectories(INPUT, 1, logger, TEST_YT_VARS)).rejects.toThrow('ECONNRESET')
    expect(mockCall).toHaveBeenCalledTimes(1)
    logger.close()
  })
})
