import type { TranscriptInput } from '../pipeline/deep-pipeline.js'
import type { GapDiffOpts } from './gap-diff.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMPARE_MAX_ATTEMPTS } from '../gap/compare.js'
import { REPORT_ASPECTS_MAX_ATTEMPTS } from '../gap/report-aspects.js'
import { callStructured, resetLlmUsage } from '../llm.js'
import { main, runGapDiff } from './gap-diff.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SPECS_DIR = resolve(HERE, '../__fixtures__/specs')
const PAGE = readFileSync(resolve(HERE, '../gap/__fixtures__/report-2026-12-01.html'), 'utf8')
const FALLBACK = readFileSync(resolve(HERE, '../gap/__fixtures__/report-fallback-home.html'), 'utf8')
const URL = 'https://www.youtube.com/watch?v=abcdefghijk'

const { videoInputMock } = vi.hoisted(() => ({ videoInputMock: vi.fn() }))
vi.mock('../sources/index.js', () => ({ videoInputFromUrl: videoInputMock }))
vi.mock('../llm.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../llm.js')>()),
  callStructured: vi.fn(),
}))
const mockCall = vi.mocked(callStructured)

const PROGRAM: TranscriptInput = {
  episodeId: 'abcdefghijk',
  title: '早盤',
  url: URL,
  publishedAt: null,
  durationSec: 600,
  transcriptText: '[0:00] 大家好\n[1:30] 今天談日圓升值的影響',
}

function snapshot(dir: string): string[] {
  return readdirSync(dir, { recursive: true }).map(String).sort().map(f => `${f}:${statSync(join(dir, f)).mtimeMs}`)
}

describe('pnpm gap', () => {
  let out: string
  let opts: GapDiffOpts
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    out = mkdtempSync(join(tmpdir(), 'gap-cli-'))
    opts = { specs: SPECS_DIR, date: '2026-12-01', url: [URL], out, dryRun: false, yes: false }
    resetLlmUsage()
    mockCall.mockReset()
    videoInputMock.mockReset().mockResolvedValue(PROGRAM)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(PAGE))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(out, { recursive: true, force: true })
  })

  it('在 --out 下寫出落差清單、JSON、報告全文與花費，不寫 --specs', async () => {
    mockCall
      .mockResolvedValueOnce({ aspects: [{ aspect: '期貨部位', stance: '淨空擴大', quote: '外資台指期淨空擴大至 109,983 口' }] })
      .mockResolvedValueOnce({ gaps: [{ aspect: '日圓', kind: 'missing', programClaim: '日圓升值壓出口', programQuote: '日圓升值的影響', startSec: 90, reportAspectId: null }] })
    const specsBefore = snapshot(SPECS_DIR)

    const runDir = await runGapDiff(opts)

    expect(dirname(runDir)).toBe(out)
    expect(readdirSync(out)).toEqual([runDir.slice(out.length + 1)])
    expect(readdirSync(runDir).sort()).toEqual(['gaps.json', 'gaps.md', 'llm-usage.json', 'report.md'])
    const md = readFileSync(join(runDir, 'gaps.md'), 'utf8')
    expect(md).toContain('## 1. 日圓（報告沒提到）')
    expect(md).toContain('https://www.youtube.com/watch?v=abcdefghijk&t=90s')
    const json = JSON.parse(readFileSync(join(runDir, 'gaps.json'), 'utf8'))
    expect(json.gaps).toHaveLength(1)
    expect(json.report.date).toBe('2026-12-01')
    expect(JSON.parse(readFileSync(join(runDir, 'llm-usage.json'), 'utf8')).calls).toEqual([])
    expect(mockCall.mock.calls.map(c => c[0].stage)).toEqual(['report-aspects', 'compare'])
    expect(snapshot(SPECS_DIR)).toEqual(specsBefore)
  })

  it.each([
    ['網站回首頁（沒有這天的報告）', () => new Response(FALLBACK)],
    ['HTTP 503', () => new Response('x', { status: 503 })],
  ])('報告取不到或解析不出：%s → 結束碼 1、不呼叫 LLM、不建 run 目錄', async (_label, respond) => {
    vi.mocked(globalThis.fetch).mockImplementation(async () => respond())
    const code = await main(['--specs', SPECS_DIR, '--date', '2026-12-01', '--url', URL, '--out', out])
    expect(code).toBe(1)
    expect(mockCall).not.toHaveBeenCalled()
    expect(videoInputMock).not.toHaveBeenCalled()
    expect(readdirSync(out)).toEqual([])
  })

  it('--dry-run 印出涵蓋兩段呼叫的估算，不呼叫 LLM、不寫檔', async () => {
    videoInputMock.mockResolvedValueOnce(PROGRAM).mockResolvedValueOnce({ ...PROGRAM, episodeId: 'zyxwvutsrqp' })
    await runGapDiff({ ...opts, url: [URL, 'https://www.youtube.com/watch?v=zyxwvutsrqp'], dryRun: true })
    const printed = JSON.parse(String(logSpy.mock.calls[0]?.[0]))
    expect(printed.estimated_calls).toBe(REPORT_ASPECTS_MAX_ATTEMPTS + 2 * COMPARE_MAX_ATTEMPTS)
    expect(printed.peak).toBe(2)
    expect(printed.report).toMatchObject({ date: '2026-12-01', url: 'https://suanomics.everbegin.net/d/2026-12-01/' })
    expect(printed.programs).toHaveLength(2)
    expect(mockCall).not.toHaveBeenCalled()
    expect(readdirSync(out)).toEqual([])
  })

  it('同一支影片給兩次只比對一次', async () => {
    await runGapDiff({ ...opts, url: [URL, 'https://youtu.be/abcdefghijk'], dryRun: true })
    const printed = JSON.parse(String(logSpy.mock.calls[0]?.[0]))
    expect(printed.programs).toHaveLength(1)
    expect(printed.estimated_calls).toBe(REPORT_ASPECTS_MAX_ATTEMPTS + COMPARE_MAX_ATTEMPTS)
  })

  it('缺 --date、--url 或 --specs 時結束碼 2', async () => {
    expect(await main(['--specs', SPECS_DIR, '--url', URL])).toBe(2)
    expect(await main(['--specs', SPECS_DIR, '--date', '2026-12-01'])).toBe(2)
    expect(await main(['--date', '2026-12-01', '--url', URL])).toBe(2)
    expect(mockCall).not.toHaveBeenCalled()
  })
})
