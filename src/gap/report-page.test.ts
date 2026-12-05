import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { fetchReport, parseReportHtml, reportUrl } from './report-page.js'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__')
const PAGE = readFileSync(join(FIXTURES, 'report-2026-12-01.html'), 'utf8')
const FALLBACK = readFileSync(join(FIXTURES, 'report-fallback-home.html'), 'utf8')

describe('parseReportHtml', () => {
  it('取出講義全文：重點、導讀、各篇詳解與正反觀點，依頁面順序', () => {
    const r = parseReportHtml(PAGE, '2026-12-01')
    expect(r.title).toBe('AI 半導體單日反彈，利率、能源供給與出口管制三條線仍待確認')
    expect(r.url).toBe('https://suanomics.everbegin.net/d/2026-12-01/')
    const order = ['本日必考重點', '導讀', '詳解 1／3', '詳解 2／3', '詳解 3／3', '正反觀點'].map(h => r.text.indexOf(h))
    expect(order.every(i => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(r.text).toContain('昨日報導指出，輝達在黃仁勳赴國會作證前推出晶片追蹤技術')
    expect(r.text).toContain('可能推翻主軸的風險')
  })

  it('正文裡標成詞條的術語保留原字', () => {
    expect(parseReportHtml(PAGE, '2026-12-01').text).toContain('費城半導體指數上漲 2.74%、加權指數上漲 4.61% 收在 41,120 點')
  })

  it('有的報告沒有正反觀點段，照樣解析', () => {
    const noViews = PAGE.replace(/<section[^>]* id="views"[\s\S]*?<\/section>/, '')
    const r = parseReportHtml(noViews, '2026-12-01')
    expect(r.text).toContain('詳解 3／3')
    expect(r.text).not.toContain('正反觀點')
  })

  it('不收詞條解釋、出處列、回到重點連結與語音段', () => {
    const r = parseReportHtml(PAGE, '2026-12-01')
    expect(r.text).not.toContain('由在美國掛牌的主要半導體公司組成')
    expect(r.text).not.toContain('關閉')
    expect(r.text).not.toContain('回到本日必考重點')
    expect(r.text).not.toContain('AI股續揚　美股開高')
    expect(r.text).not.toContain('收聽今日講義')
  })

  it('網站對沒有報告的日期回首頁（canonical 不是該日）時丟錯，不拿最新一份充數', () => {
    expect(() => parseReportHtml(FALLBACK, '2026-11-28')).toThrow(/2026-11-28/)
  })

  it('canonical 對但缺講義段落時丟錯', () => {
    const noSections = PAGE.replace(/<section[^>]* id="sec-\d+"[\s\S]*?<\/section>/g, '')
    expect(() => parseReportHtml(noSections, '2026-12-01')).toThrow(/詳解/)
    const noKey = PAGE.replace(/<section[^>]* id="key"[\s\S]*?<\/section>/, '')
    expect(() => parseReportHtml(noKey, '2026-12-01')).toThrow(/key/)
  })

  it('段落裡出現巢狀 span 的詞條時丟錯，不猜結構', () => {
    const nested = PAGE.replace('<span class="gloss"', '<span class="gloss"><span>x</span')
    expect(() => parseReportHtml(nested, '2026-12-01')).toThrow(/詞條/)
  })

  it('解碼 HTML entity', () => {
    const withEntity = PAGE.replace('昨日報導指出', '昨日報導&amp;指出&#x3001;&lt;')
    expect(parseReportHtml(withEntity, '2026-12-01').text).toContain('昨日報導&指出、<')
    const invalid = PAGE.replace('昨日報導指出', '昨日報導&#x110000;指出')
    expect(parseReportHtml(invalid, '2026-12-01').text).toContain('昨日報導&#x110000;指出')
  })
})

describe('fetchReport', () => {
  it('對報告日的網址做一般 GET，不帶憑證', async () => {
    const fetchImpl = vi.fn(async () => new Response(PAGE, { status: 200 }))
    const r = await fetchReport('2026-12-01', fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(reportUrl('2026-12-01'))
    expect(init.credentials).toBe('omit')
    expect(init.headers).toBeUndefined()
    expect(r.title).toContain('AI 半導體')
  })

  it('非 2xx 時丟錯並帶狀態碼', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 503 }))
    await expect(fetchReport('2026-12-01', fetchImpl)).rejects.toThrow(/503/)
  })

  it('報告日格式不對時不發請求', async () => {
    const fetchImpl = vi.fn(async () => new Response(PAGE))
    await expect(fetchReport('2026/12/01', fetchImpl)).rejects.toThrow(/YYYY-MM-DD/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
