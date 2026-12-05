import { beforeEach, describe, expect, it, vi } from 'vitest'
import { callStructured, LlmOutputError } from '../llm.js'
import { extractReportAspects, REPORT_ASPECTS_MAX_ATTEMPTS } from './report-aspects.js'

vi.mock('../llm.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../llm.js')>()),
  callStructured: vi.fn(),
}))

const mockCall = vi.mocked(callStructured)
const REPORT = { date: '2026-12-01', title: 't', url: 'https://suanomics.everbegin.net/d/2026-12-01/', text: '導讀\n外資台指期淨空 擴大至 109,983 口。\nOPEC+ 配額仍未定。' }
const FORBIDDEN = ['穩賺']

describe('extractReportAspects', () => {
  beforeEach(() => mockCall.mockReset())

  it('用 report-aspects stage 呼叫一次，報告全文進 user、禁用語進 system，依序編號', async () => {
    mockCall.mockResolvedValueOnce({ aspects: [
      { aspect: '期貨部位', stance: '外資淨空擴大', quote: '外資台指期淨空擴大至 109,983 口' },
      { aspect: '油價', stance: '配額未定', quote: 'OPEC+ 配額仍未定' },
    ] })
    const out = await extractReportAspects(REPORT, FORBIDDEN)
    expect(mockCall).toHaveBeenCalledTimes(1)
    const p = mockCall.mock.calls[0]?.[0]
    expect(p?.stage).toBe('report-aspects')
    expect(p?.user).toContain(REPORT.text)
    expect(p?.system).toContain('「穩賺」')
    expect(out.aspects.map(a => a.id)).toEqual(['R1', 'R2'])
    expect(out.dropped).toEqual([])
  })

  it('原文片段在報告裡找不到（忽略空白）的面向丟掉並記下', async () => {
    mockCall.mockResolvedValueOnce({ aspects: [
      { aspect: '期貨部位', stance: 's', quote: '外資台指期淨空擴大至109,983口' },
      { aspect: '捏造', stance: 's', quote: '報告沒有這句' },
    ] })
    const out = await extractReportAspects(REPORT, FORBIDDEN)
    expect(out.aspects.map(a => a.aspect)).toEqual(['期貨部位'])
    expect(out.dropped).toEqual([{ aspect: '捏造', quote: '報告沒有這句', reason: '報告原文找不到這段片段' }])
  })

  it('全部面向都對不上原文時重試，用完次數丟錯', async () => {
    const bad = { aspects: [{ aspect: 'x', stance: 's', quote: '沒有' }] }
    for (let i = 0; i < REPORT_ASPECTS_MAX_ATTEMPTS; i++) mockCall.mockResolvedValueOnce(bad)
    await expect(extractReportAspects(REPORT, FORBIDDEN)).rejects.toThrow(/面向/)
    expect(mockCall).toHaveBeenCalledTimes(REPORT_ASPECTS_MAX_ATTEMPTS)
  })

  it('輸出不符 schema 時重試，第二次成功就用第二次', async () => {
    mockCall.mockRejectedValueOnce(new LlmOutputError('report-aspects', null))
    mockCall.mockResolvedValueOnce({ aspects: [{ aspect: '油價', stance: 's', quote: 'OPEC+ 配額仍未定' }] })
    const out = await extractReportAspects(REPORT, FORBIDDEN)
    expect(mockCall).toHaveBeenCalledTimes(2)
    expect(out.aspects).toHaveLength(1)
  })

  it('其他錯誤（網路、花費上限）不重試直接丟', async () => {
    mockCall.mockRejectedValueOnce(new Error('已花 US$1，達到上限'))
    await expect(extractReportAspects(REPORT, FORBIDDEN)).rejects.toThrow(/上限/)
    expect(mockCall).toHaveBeenCalledTimes(1)
  })
})
