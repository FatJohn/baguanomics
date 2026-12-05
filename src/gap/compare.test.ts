import type { ReportAspect } from './report-aspects.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { callStructured, LlmOutputError } from '../llm.js'
import { COMPARE_MAX_ATTEMPTS, compareProgram } from './compare.js'

vi.mock('../llm.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../llm.js')>()),
  callStructured: vi.fn(),
}))

const mockCall = vi.mocked(callStructured)
const ASPECTS: ReportAspect[] = [{ id: 'R1', aspect: '期貨部位', stance: '外資淨空擴大', quote: '外資台指期淨空擴大至 109,983 口' }]
const PROGRAM = {
  episodeId: 'abcdefghijk',
  title: '早盤',
  url: 'https://www.youtube.com/watch?v=abcdefghijk',
  publishedAt: null,
  durationSec: 600,
  transcriptText: '[0:00] 大家好\n[1:30] 今天談日圓 升值的影響\n[1:35] 對出口股是壓力\n[5:00] 外資期貨空單其實在回補',
}
const FORBIDDEN = ['穩賺']

function gap(over: Record<string, unknown> = {}) {
  return { aspect: '日圓', kind: 'missing', programClaim: '日圓升值壓出口', programQuote: '日圓升值的影響', startSec: 90, reportAspectId: null, ...over }
}

describe('compareProgram', () => {
  beforeEach(() => mockCall.mockReset())

  it('用 compare stage 呼叫，user 帶報告面向與逐字稿，system 帶禁用語', async () => {
    mockCall.mockResolvedValueOnce({ gaps: [gap()] })
    const out = await compareProgram(ASPECTS, PROGRAM, FORBIDDEN)
    const p = mockCall.mock.calls[0]?.[0]
    expect(p?.stage).toBe('compare')
    expect(p?.user).toContain('R1')
    expect(p?.user).toContain(ASPECTS[0]?.quote)
    expect(p?.user).toContain(PROGRAM.transcriptText)
    expect(p?.system).toContain('「穩賺」')
    expect(out.gaps).toEqual([{ ...gap(), episodeId: PROGRAM.episodeId }])
    expect(out.dropped).toEqual([])
  })

  it('方向相反要對到存在的報告面向；沒提到的不帶面向', async () => {
    mockCall.mockResolvedValueOnce({ gaps: [
      gap({ kind: 'opposite', aspect: '期貨部位', programQuote: '外資期貨空單其實在回補', startSec: 300, reportAspectId: 'R1' }),
      gap({ kind: 'opposite', reportAspectId: 'R9' }),
      gap({ reportAspectId: 'R1' }),
    ] })
    const out = await compareProgram(ASPECTS, PROGRAM, FORBIDDEN)
    expect(out.gaps.map(g => [g.kind, g.reportAspectId])).toEqual([['opposite', 'R1'], ['missing', null]])
    expect(out.dropped.map(d => d.reason)).toEqual(['方向相反卻對不到報告面向 R9'])
  })

  it('原話要出現在 startSec 前 30 秒到後 90 秒的字幕裡（忽略空白與跨行），否則丟掉', async () => {
    mockCall.mockResolvedValueOnce({ gaps: [
      gap({ programQuote: '升值的影響對出口股', startSec: 95 }),
      gap({ programQuote: '外資期貨空單其實在回補', startSec: 60 }),
      gap({ programQuote: '節目沒說過', startSec: 90 }),
      gap({ startSec: 691 }),
    ] })
    const out = await compareProgram(ASPECTS, PROGRAM, FORBIDDEN)
    expect(out.gaps).toHaveLength(1)
    expect(out.dropped.map(d => d.reason)).toEqual([
      '原話不在 0:30–2:30 的字幕裡',
      '原話不在 1:00–3:00 的字幕裡',
      '秒數 691 超過片長 600 加 90 秒',
    ])
  })

  it('字幕段內換行的續行併回上一行；最後一句之後在窗口寬限內的秒數不算超過片長', async () => {
    const program = { ...PROGRAM, transcriptText: `${PROGRAM.transcriptText}\n[9:50] 外資期貨\n淨空單擴大` }
    mockCall.mockResolvedValueOnce({ gaps: [
      gap({ programQuote: '外資期貨淨空單擴大', startSec: 590 }),
      gap({ programQuote: '外資期貨淨空單擴大', startSec: 610 }),
      gap({ programQuote: '外資期貨淨空單擴大', startSec: 691 }),
    ] })
    const out = await compareProgram(ASPECTS, program, FORBIDDEN)
    expect(out.gaps.map(g => g.startSec)).toEqual([590, 610])
    expect(out.dropped.map(d => d.reason)).toEqual(['秒數 691 超過片長 600 加 90 秒'])
  })

  it('輸出不符 schema 時重試，用完次數丟錯', async () => {
    for (let i = 0; i < COMPARE_MAX_ATTEMPTS; i++) mockCall.mockRejectedValueOnce(new LlmOutputError('compare', null))
    await expect(compareProgram(ASPECTS, PROGRAM, FORBIDDEN)).rejects.toThrow(LlmOutputError)
    expect(mockCall).toHaveBeenCalledTimes(COMPARE_MAX_ATTEMPTS)
  })

  it('節目跟報告沒有落差時回空清單，不重試', async () => {
    mockCall.mockResolvedValueOnce({ gaps: [] })
    const out = await compareProgram(ASPECTS, PROGRAM, FORBIDDEN)
    expect(out.gaps).toEqual([])
    expect(mockCall).toHaveBeenCalledTimes(1)
  })
})
