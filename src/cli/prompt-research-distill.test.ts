import type { CaptionCheck } from '../sources/yt-transcript/caption-check.js'
import type { Digest, SourceSpec } from '../types.js'
import type { DistillOpts } from './prompt-research-distill.js'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { estimateTotalCalls } from './lib/llm-run-budget.js'
import { estimatePromptResearchDistill } from './lib/prompt-research-distill-estimate.js'
import { resolveDistillSpecs } from './prompt-research-distill.js'

// 斷言實際被呼叫的那一層（dispatchSource／mergeDigests），不是只斷言 resolveDistillSpecs 的結果。

const SPECS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../__fixtures__/specs')

const { dispatchSourceMock, mergeDigestsMock, checkCaptionsMock } = vi.hoisted(() => ({
  dispatchSourceMock: vi.fn(),
  mergeDigestsMock: vi.fn(),
  checkCaptionsMock: vi.fn(),
}))

vi.mock('../sources/index.js', () => ({ dispatchSource: dispatchSourceMock }))
vi.mock('../merger.js', () => ({ mergeDigests: mergeDigestsMock }))
// 只換掉對 YouTube 發請求的那一層；跳過與錯誤訊息的純函式用真的。
vi.mock('../sources/yt-transcript/caption-check.js', async importActual => ({
  ...(await importActual<typeof import('../sources/yt-transcript/caption-check.js')>()),
  checkCaptions: checkCaptionsMock,
}))

class FakeProcessExit extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`)
  }
}

function fakeDigest(slug: string): Digest {
  return {
    sourceSlug: slug,
    sourceKind: 'skill-markdown',
    generatedAt: new Date().toISOString(),
    analystFrames: [{ id: 'frame-1', name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://example.com' }], citedSource: null, unsourcedClaim: false }],
    analysisChecks: [],
    vocabulary: [],
    trajectories: [],
    methods: [],
    rawSourceRef: {},
  }
}

function baseOpts(out: string, over: Partial<DistillOpts> = {}): DistillOpts {
  return { specs: SPECS_DIR, out, dryRun: false, yes: false, skipNoCaptions: false, ...over }
}

const PLAYLIST = 'https://www.youtube.com/@x/streams'

/** 直播頁 count 集都有字幕；空陣列代表直播頁上 0 集。 */
function playlistChecks(spec: SourceSpec): CaptionCheck[] {
  const count = typeof spec.config.count === 'number' ? spec.config.count : 0
  if (spec.kind !== 'yt-transcript' || !spec.config.playlistUrl)
    return []
  return Array.from({ length: count }, (_, i) => ({ slug: spec.slug, videoId: `v${i}`, url: `u${i}`, hasCaptions: true as const, language: 'zh-TW' }))
}

describe('prompt-research-distill：預算閘門擋在 dispatchSource 之前', () => {
  let outDir: string

  beforeEach(() => {
    outDir = mkdtempSync(join(tmpdir(), 'prd-cli-test-'))
    dispatchSourceMock.mockReset().mockImplementation(async (spec: { slug: string }) => fakeDigest(spec.slug))
    mergeDigestsMock.mockReset().mockReturnValue({ markdown: '# merged', draft: { sources: [] } })
    checkCaptionsMock.mockReset().mockImplementation(async (specs: SourceSpec[]) => specs.flatMap(playlistChecks))
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new FakeProcessExit(code)
    }) as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(outDir, { recursive: true, force: true })
  })

  it('--playlist + --count=300（估算 602 次超標）且沒有 --yes → exit(3)、dispatchSource 0 次', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, { playlist: PLAYLIST, count: 300 }))).rejects.toThrow(FakeProcessExit)

    expect(dispatchSourceMock).not.toHaveBeenCalled()
    expect(mergeDigestsMock).not.toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(3)
    // 縮小範圍的提示要指向這支腳本真的有的參數。
    const errLines = vi.mocked(console.error).mock.calls.map(c => String(c[0]))
    expect(errLines.some(l => l.includes('--count'))).toBe(true)
  })

  it('--playlist + --count=5（估算 12 次、尖峰 3）沒有 --yes 也放行', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { playlist: PLAYLIST, count: 5 }))

    expect(dispatchSourceMock).toHaveBeenCalledTimes(1)
    expect(process.exit).not.toHaveBeenCalled()
  })

  it('超標但帶 --yes → 放行，dispatchSource 收到規格檔禁用語的聯集', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { playlist: PLAYLIST, count: 300, yes: true }))

    expect(dispatchSourceMock).toHaveBeenCalledTimes(1)
    expect(mergeDigestsMock).toHaveBeenCalledTimes(1)
    const ctx = dispatchSourceMock.mock.calls[0]?.[2] as { forbiddenPhrases: string[] }
    expect([...ctx.forbiddenPhrases].sort()).toEqual(['保證獲利', '建議買', '建議賣'].sort())
  })

  it.each([
    ['真跑', {}],
    ['--dry-run', { dryRun: true }],
    ['只給 --kind 與 --count', { kind: 'skill-markdown', count: 3 }],
  ] as const)('不給來源參數（%s）→ 印用法、exit(2)，不抓字幕也不呼叫 dispatchSource', async (_label, over) => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, over))).rejects.toThrow(FakeProcessExit)

    expect(process.exit).toHaveBeenCalledWith(2)
    const errLines = vi.mocked(console.error).mock.calls.map(c => String(c[0]))
    expect(errLines.some(l => l.startsWith('用法：pnpm distill') && l.includes('--url'))).toBe(true)
    expect(checkCaptionsMock).not.toHaveBeenCalled()
    expect(dispatchSourceMock).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])
  })

  it.each([
    ['--url 加 --file', { url: ['https://youtu.be/a'] as string[], file: './a.md' }, ['--url', '--file']],
    ['--playlist 加 --skill', { playlist: PLAYLIST, skill: 'o/r:a/SKILL.md' }, ['--playlist', '--skill']],
    ['--url、--playlist、--skill、--file 全給', { url: ['https://youtu.be/a'] as string[], playlist: PLAYLIST, skill: 'o/r:a/SKILL.md', file: './a.md' }, ['--url', '--playlist', '--skill', '--file']],
  ] as const)('同時給多個來源參數（%s）→ 印原因、exit(2)，不抓字幕也不建 run 目錄', async (_label, over, flags) => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, over))).rejects.toThrow(FakeProcessExit)

    expect(process.exit).toHaveBeenCalledWith(2)
    const errLines = vi.mocked(console.error).mock.calls.map(c => String(c[0]))
    expect(errLines.some(l => l.includes('只能給一個來源參數') && flags.every(f => l.includes(f)))).toBe(true)
    expect(checkCaptionsMock).not.toHaveBeenCalled()
    expect(dispatchSourceMock).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])
  })

  it('--url 只有空字串配 --playlist → 照直播頁跑，不拿空網址開跑', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { url: [''], playlist: PLAYLIST, count: 2 }))

    expect(checkCaptionsMock.mock.calls[0]?.[0]).toEqual([expect.objectContaining({ config: { playlistUrl: PLAYLIST, count: 2 } })])
  })

  it('--url 只有空字串 → 當成沒給來源，印用法、exit(2)', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, { url: [''] }))).rejects.toThrow(FakeProcessExit)

    expect(process.exit).toHaveBeenCalledWith(2)
    const errLines = vi.mocked(console.error).mock.calls.map(c => String(c[0]))
    expect(errLines.some(l => l.startsWith('用法：pnpm distill'))).toBe(true)
    expect(checkCaptionsMock).not.toHaveBeenCalled()
  })

  it('--dry-run 不受閘門管、也不呼叫 dispatchSource', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { playlist: PLAYLIST, count: 300, dryRun: true }))

    expect(dispatchSourceMock).not.toHaveBeenCalled()
  })

  it('規格檔沒有走向暗示詞段時 --dry-run 照常印出估算', async () => {
    const specsDir = mkdtempSync(join(tmpdir(), 'prd-cli-specs-'))
    try {
      for (const name of readdirSync(SPECS_DIR)) {
        const text = readFileSync(join(SPECS_DIR, name), 'utf8')
        writeFileSync(join(specsDir, name), text.replace(/### 走向暗示詞[\s\S]*$/, ''), 'utf8')
      }
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      const { runDistill } = await import('./prompt-research-distill.js')

      await runDistill(baseOpts(outDir, { specs: specsDir, file: '/tmp/x.txt', dryRun: true }))

      const printed = JSON.parse(String(log.mock.calls[0]?.[0]))
      expect(printed.forbiddenPhrases).toBeGreaterThan(0)
    }
    finally {
      rmSync(specsDir, { recursive: true, force: true })
    }
  })

  it('dispatchSource 失敗時仍寫出 llm-usage.json', async () => {
    dispatchSourceMock.mockRejectedValueOnce(new Error('boom'))
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, { file: '/tmp/x.txt' }))).rejects.toThrow('boom')

    const [runName] = readdirSync(outDir)
    const usagePath = join(outDir, runName ?? '', 'llm-usage.json')
    expect(existsSync(usagePath)).toBe(true)
    expect(JSON.parse(readFileSync(usagePath, 'utf8'))).toMatchObject({ totalCostUsd: 0, calls: [] })
  })
})

const A = 'https://www.youtube.com/watch?v=aaaaaaaaaaa'
const B = 'https://youtu.be/bbbbbbbbbbb'
const C = 'https://www.youtube.com/live/ccccccccccc'
const TWO_MISSING: CaptionCheck[] = [
  { slug: 'adhoc-youtube', videoId: 'aaaaaaaaaaa', url: A, hasCaptions: true, language: 'zh-TW' },
  { slug: 'adhoc-youtube', videoId: 'bbbbbbbbbbb', url: B, hasCaptions: false, reason: 'no_transcript' },
  { slug: 'adhoc-youtube', videoId: 'ccccccccccc', url: C, hasCaptions: false, reason: 'no_transcript' },
]

describe('prompt-research-distill：開跑前檢查字幕', () => {
  let outDir: string
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    outDir = mkdtempSync(join(tmpdir(), 'prd-cli-captions-'))
    dispatchSourceMock.mockReset().mockImplementation(async (spec: { slug: string }) => fakeDigest(spec.slug))
    mergeDigestsMock.mockReset().mockReturnValue({ markdown: '# merged', draft: { sources: [] } })
    checkCaptionsMock.mockReset().mockResolvedValue(TWO_MISSING)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(outDir, { recursive: true, force: true })
  })

  function dryRunOutput(): Record<string, unknown> {
    return JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>
  }

  it('真跑時有影片沒字幕 → 在 dispatchSource 之前丟錯，訊息列出全部沒字幕的影片', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    const run = runDistill(baseOpts(outDir, { url: [A, B, C] }))

    await expect(run).rejects.toThrow(B)
    await expect(run).rejects.toThrow(C)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])
  })

  it('--dry-run 對每支影片列出有沒有字幕與語系，不呼叫 dispatchSource', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { url: [A, B, C], dryRun: true }))

    expect(checkCaptionsMock).toHaveBeenCalledTimes(1)
    expect(dryRunOutput().captions).toEqual(TWO_MISSING)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
  })

  it('--skip-no-captions 真跑：只送有字幕的影片，跳過的影片印出來', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { url: [A, B, C], skipNoCaptions: true }))

    expect(dispatchSourceMock).toHaveBeenCalledTimes(1)
    expect(dispatchSourceMock.mock.calls[0]?.[0]).toMatchObject({ config: { videoUrls: [A] } })
    const warned = vi.mocked(console.warn).mock.calls.map(c => String(c[0])).join('\n')
    expect(warned).toContain(B)
    expect(warned).toContain(C)
  })

  it('--skip-no-captions + --dry-run：估算依剩下的集數算，輸出列出跳過的影片', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { url: [A, B, C], skipNoCaptions: true, dryRun: true }))

    const out = dryRunOutput()
    expect(out.estimated_calls).toBe(estimateTotalCalls(estimatePromptResearchDistill([
      { kind: 'yt-transcript', slug: 'adhoc-youtube', displayName: 'YouTube', pipeline: 'deep', config: { videoUrls: [A] } },
    ])))
    expect(out.skipped).toEqual([TWO_MISSING[1], TWO_MISSING[2]])
  })

  it('--skip-no-captions 但全部沒字幕 → 真跑丟錯，不呼叫 dispatchSource', async () => {
    checkCaptionsMock.mockResolvedValue(TWO_MISSING.slice(1))
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, { url: [B, C], skipNoCaptions: true }))).rejects.toThrow(/沒有剩下可跑的來源/)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
  })

  it('--skip-no-captions + --dry-run 但全部沒字幕 → stderr 提醒真跑會停下', async () => {
    checkCaptionsMock.mockResolvedValue(TWO_MISSING.slice(1))
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { url: [B, C], skipNoCaptions: true, dryRun: true }))

    const errs = vi.mocked(console.error).mock.calls.map(c => String(c[0])).join('\n')
    expect(errs).toMatch(/沒有剩下可跑的來源/)
  })

  it('檢查字幕的請求失敗 → 即使帶 --skip-no-captions 也不跳過，真跑在 dispatchSource 之前丟錯', async () => {
    checkCaptionsMock.mockResolvedValue([TWO_MISSING[0], { slug: 'adhoc-youtube', videoId: 'ccccccccccc', url: C, hasCaptions: false, reason: 'fetch_failed' }])
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, { url: [A, C], skipNoCaptions: true }))).rejects.toThrow(C)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
  })

  it('直播頁全部有字幕 → dispatchSource 收到釘住檢查過集數的 videoIds', async () => {
    checkCaptionsMock.mockResolvedValue([
      { slug: 'adhoc-youtube-streams', videoId: 'v1', url: 'u1', hasCaptions: true, language: 'zh-TW' },
      { slug: 'adhoc-youtube-streams', videoId: 'v2', url: 'u2', hasCaptions: true, language: 'en' },
    ])
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { playlist: PLAYLIST, count: 2 }))

    expect(dispatchSourceMock.mock.calls[0]?.[0]).toMatchObject({ config: { playlistUrl: PLAYLIST, count: 2, videoIds: ['v1', 'v2'] } })
  })

  it.each([
    ['--skill 配 --kind yt-transcript', { skill: 'o/r:a/SKILL.md', kind: 'yt-transcript' }, 'skill-markdown'],
    ['--url 配 --kind skill-markdown', { url: ['https://youtu.be/a'] as string[], kind: 'skill-markdown' }, 'yt-transcript'],
    ['--playlist 配 --kind custom-text', { playlist: PLAYLIST, kind: 'custom-text' }, 'yt-transcript'],
  ] as const)('--kind 濾掉全部來源（%s）→ 真跑丟錯寫出來源類型與 --kind，不建 run 目錄、不呼叫 dispatch 與合併', async (_label, over, sourceKind) => {
    const { runDistill } = await import('./prompt-research-distill.js')

    const err = await runDistill(baseOpts(outDir, over)).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toContain(sourceKind)
    expect((err as Error).message).toContain(`--kind ${over.kind}`)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
    expect(mergeDigestsMock).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])
  })

  it('--kind 濾掉全部來源時 --dry-run 在 stderr 提醒真跑會停下', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { playlist: PLAYLIST, kind: 'custom-text', dryRun: true }))

    const errLines = vi.mocked(console.error).mock.calls.map(c => String(c[0]))
    expect(errLines.some(l => l.startsWith('真跑會在呼叫 LLM 前停下') && l.includes('--kind custom-text') && l.includes('yt-transcript'))).toBe(true)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
  })

  it('--kind 與來源類型相符 → 照常跑', async () => {
    checkCaptionsMock.mockResolvedValue([])
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { skill: 'o/r:a/SKILL.md', kind: 'skill-markdown' }))

    expect(dispatchSourceMock).toHaveBeenCalledTimes(1)
  })
})

describe('prompt-research-distill：parseCli 的來源參數', () => {
  beforeEach(() => {
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new FakeProcessExit(code)
    }) as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['完全不帶參數', []],
    ['--url \'\'（沒設定的 shell 變數）', ['--url', '']],
    ['--file \'\'', ['--file', '']],
    ['--file 只有空白', ['--file', ' ']],
    ['--url 只有空白', ['--url', '  ']],
    ['有 --specs 但 --url 是空字串', ['--specs', SPECS_DIR, '--url', '']],
  ])('%s → 印用法、exit(2)，不丟錯', async (_label, argv) => {
    const { parseCli } = await import('./prompt-research-distill.js')

    expect(() => parseCli(argv)).toThrow(FakeProcessExit)

    expect(process.exit).toHaveBeenCalledWith(2)
    const errLines = vi.mocked(console.error).mock.calls.map(c => String(c[0]))
    expect(errLines.some(l => l.startsWith('用法：pnpm distill'))).toBe(true)
  })

  it('--url 夾空字串時只留有值的網址', async () => {
    const { parseCli } = await import('./prompt-research-distill.js')

    expect(parseCli(['--specs', SPECS_DIR, '--url', 'https://youtu.be/a', '--url', '']).url).toEqual(['https://youtu.be/a'])
  })

  it('--url 加 --file → 印原因、exit(2)', async () => {
    const { parseCli } = await import('./prompt-research-distill.js')

    expect(() => parseCli(['--specs', SPECS_DIR, '--url', 'https://youtu.be/a', '--file', './a.md'])).toThrow(FakeProcessExit)

    expect(process.exit).toHaveBeenCalledWith(2)
  })
})

describe('prompt-research-distill：0 集的來源', () => {
  let outDir: string
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    outDir = mkdtempSync(join(tmpdir(), 'prd-cli-empty-'))
    dispatchSourceMock.mockReset().mockImplementation(async (spec: { slug: string }) => fakeDigest(spec.slug))
    mergeDigestsMock.mockReset().mockReturnValue({ markdown: '# merged', draft: { sources: [] } })
    // 直播頁解析出 0 支影片時 checkCaptions 對該來源一筆也不回。
    checkCaptionsMock.mockReset().mockResolvedValue([])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(outDir, { recursive: true, force: true })
  })

  it('真跑：在 dispatchSource 之前丟錯，訊息列出來源 slug 與原因，不建 run 目錄', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    const run = runDistill(baseOpts(outDir, { playlist: PLAYLIST, count: 3 }))

    await expect(run).rejects.toThrow(/adhoc-youtube-streams/)
    await expect(run).rejects.toThrow(/沒有可蒸餾的集數/)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])
  })

  it('--dry-run：估算 0 次，輸出列出被略過的來源，stderr 提醒真跑會停下', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { playlist: PLAYLIST, count: 3, dryRun: true }))

    const out = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>
    expect(out.estimated_calls).toBe(0)
    expect(out.specs).toEqual([])
    expect(out.emptySources).toEqual([{ slug: 'adhoc-youtube-streams', reason: expect.stringContaining('沒有可蒸餾的集數') }])
    const errs = vi.mocked(console.error).mock.calls.map(c => String(c[0])).join('\n')
    expect(errs).toMatch(/adhoc-youtube-streams.*沒有可蒸餾的集數/)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
  })
})

describe('resolveDistillSpecs', () => {
  it('--url 可重複，合成一個 videoUrls 來源；--count 不套用到指定影片', () => {
    const urls = ['https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://youtu.be/bbbbbbbbbbb']
    const specs = resolveDistillSpecs(baseOpts('/tmp/x', { url: urls, count: 7 }))
    expect(specs).toEqual([
      expect.objectContaining({ kind: 'yt-transcript', pipeline: 'deep', config: { videoUrls: urls } }),
    ])
  })

  it('--playlist + --count 覆寫 config.count', () => {
    const specs = resolveDistillSpecs(baseOpts('/tmp/x', { playlist: PLAYLIST, count: 7 }))
    expect(specs).toEqual([
      expect.objectContaining({ kind: 'yt-transcript', config: { playlistUrl: PLAYLIST, count: 7 } }),
    ])
  })

  it('--skill 解析 owner/repo:path', () => {
    const specs = resolveDistillSpecs(baseOpts('/tmp/x', { skill: 'o/r:a/SKILL.md' }))
    expect(specs).toEqual([
      expect.objectContaining({ kind: 'skill-markdown', config: { repoOwner: 'o', repoName: 'r', skillPath: 'a/SKILL.md', ref: 'main' } }),
    ])
  })

  it('--file 產生 custom-text 來源', () => {
    const specs = resolveDistillSpecs(baseOpts('/tmp/x', { file: './notes.md' }))
    expect(specs).toEqual([expect.objectContaining({ kind: 'custom-text', config: { filePath: './notes.md' } })])
  })
})
