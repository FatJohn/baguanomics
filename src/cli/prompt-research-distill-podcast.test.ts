import type { Digest, SourceSpec } from '../types.js'
import type { DistillOpts } from './prompt-research-distill.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transcribeCostUsd } from '../llm.js'
import { METHODS_MAX_ATTEMPTS } from '../sources/yt-transcript/methods.js'
import { TRAJECTORY_MAX_ATTEMPTS } from '../sources/yt-transcript/trajectory.js'
import { resolveDistillSpecs } from './prompt-research-distill.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SPECS_DIR = resolve(HERE, '../__fixtures__/specs')
const FEED_XML = readFileSync(resolve(HERE, '../sources/podcast-rss/__fixtures__/sample-feed.xml'), 'utf8')
const FEED = 'https://example.com/feed.xml'

const { dispatchSourceMock, mergeDigestsMock } = vi.hoisted(() => ({ dispatchSourceMock: vi.fn(), mergeDigestsMock: vi.fn() }))
vi.mock('../sources/index.js', () => ({ dispatchSource: dispatchSourceMock }))
vi.mock('../merger.js', () => ({ mergeDigests: mergeDigestsMock }))

class FakeProcessExit extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`)
  }
}

function fakeDigest(slug: string): Digest {
  return {
    sourceSlug: slug,
    sourceKind: 'podcast-rss',
    generatedAt: new Date().toISOString(),
    analystFrames: [{ id: 'f', name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://example.com' }], citedSource: null, unsourcedClaim: false }],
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

describe('prompt-research-distill：--rss', () => {
  let outDir: string
  let fetchMock: ReturnType<typeof vi.fn>
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    outDir = mkdtempSync(join(tmpdir(), 'prd-cli-podcast-'))
    fetchMock = vi.fn(async () => new Response(FEED_XML))
    vi.stubGlobal('fetch', fetchMock)
    dispatchSourceMock.mockReset().mockImplementation(async (spec: { slug: string }) => fakeDigest(spec.slug))
    mergeDigestsMock.mockReset().mockReturnValue({ markdown: '# merged', draft: { sources: [] } })
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new FakeProcessExit(code)
    }) as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    rmSync(outDir, { recursive: true, force: true })
  })

  it('--dry-run：呼叫數涵蓋每段轉寫，另印轉寫的分鐘數與 USD 估算，不呼叫 dispatch', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { rss: FEED, count: 2, dryRun: true }))

    const out = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>
    // 最新兩集 1:23:45 與 45:30，每段上限 30 分鐘 → 3 + 2 段；其餘同 YouTube 兩集：2 × 14 + 3 + 3。
    expect(out.estimated_calls).toBe(5 + 2 * TRAJECTORY_MAX_ATTEMPTS + METHODS_MAX_ATTEMPTS)
    expect(out.transcribe).toEqual({ episodes: 2, minutes: (5025 + 2730) / 60, usd: transcribeCostUsd(5025 + 2730), episodesWithoutDuration: 0 })
    expect(fetchMock).toHaveBeenCalledWith(FEED, expect.anything())
    expect(dispatchSourceMock).not.toHaveBeenCalled()
  })

  it('真跑：dispatchSource 收到釘住開跑前選到集數的來源', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await runDistill(baseOpts(outDir, { rss: FEED, count: 2 }))

    const spec = dispatchSourceMock.mock.calls[0]?.[0] as SourceSpec
    expect(spec).toMatchObject({ kind: 'podcast-rss', config: { feedUrl: FEED, count: 2, episodeIds: ['ep-003', 'ep-001'] } })
  })

  it('選到不是 MP3 的集數 → 真跑在 dispatch 前丟錯並列出，不建 run 目錄；--dry-run 在 stderr 提醒', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, { rss: FEED, count: 3 }))).rejects.toThrow(/MP3[\s\S]*ep-002\.m4a/)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])

    await runDistill(baseOpts(outDir, { rss: FEED, count: 3, dryRun: true }))
    const errs = vi.mocked(console.error).mock.calls.map(c => String(c[0])).join('\n')
    expect(errs).toMatch(/真跑會在呼叫 LLM 前停下[\s\S]*ep-002\.m4a/)
  })

  it('轉寫估算超過 BAGUANOMICS_MAX_USD → 真跑在 dispatch 前丟錯，--dry-run 在 stderr 提醒', async () => {
    vi.stubEnv('BAGUANOMICS_MAX_USD', '0.5')
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, { rss: FEED, count: 2 }))).rejects.toThrow(/語音轉文字估算 US\$0\.646.*BAGUANOMICS_MAX_USD/)
    expect(dispatchSourceMock).not.toHaveBeenCalled()

    await runDistill(baseOpts(outDir, { rss: FEED, count: 2, dryRun: true }))
    const errs = vi.mocked(console.error).mock.calls.map(c => String(c[0])).join('\n')
    expect(errs).toMatch(/真跑會在呼叫 LLM 前停下[\s\S]*BAGUANOMICS_MAX_USD/)
    vi.unstubAllEnvs()
  })

  it.each([
    ['503', () => new Response('', { status: 503 }), 'HTTP 503'],
    ['連不上', () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND example.com'), { code: 'ENOTFOUND' }) })
    }, '連線失敗：ENOTFOUND'],
  ])('feed %s → 真跑與 --dry-run 都丟出寫明網址與狀態的錯誤，不建 run 目錄、不呼叫 dispatch', async (_label, impl, status) => {
    fetchMock.mockImplementation(async () => impl())
    const { runDistill, cliErrorMessage } = await import('./prompt-research-distill.js')

    for (const dryRun of [false, true]) {
      const err = await runDistill(baseOpts(outDir, { rss: FEED, dryRun })).catch((e: unknown) => e)
      expect(cliErrorMessage(err)).toBe(`抓不到 RSS feed（${status}），沒有呼叫 LLM：${FEED}`)
    }
    expect(dispatchSourceMock).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])
  })

  it('--kind 不符時擋下並寫出 podcast-rss', async () => {
    const { runDistill } = await import('./prompt-research-distill.js')

    await expect(runDistill(baseOpts(outDir, { rss: FEED, kind: 'yt-transcript' }))).rejects.toThrow(/--kind yt-transcript.*podcast-rss/)
    expect(dispatchSourceMock).not.toHaveBeenCalled()
  })
})

describe('cliErrorMessage', () => {
  it('非預期的錯誤保留 stack，方便除錯', async () => {
    const { cliErrorMessage } = await import('./prompt-research-distill.js')
    const err = new Error('boom')
    expect(cliErrorMessage(err)).toBe(err.stack)
  })
})

describe('parseCli：--rss', () => {
  beforeEach(() => {
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new FakeProcessExit(code)
    }) as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('讀 --rss 與 --kind podcast-rss', async () => {
    const { parseCli } = await import('./prompt-research-distill.js')

    expect(parseCli(['--specs', SPECS_DIR, '--rss', FEED, '--kind', 'podcast-rss'])).toMatchObject({ rss: FEED, kind: 'podcast-rss' })
  })

  it.each([
    ['--rss \'\'', ['--rss', '']],
    ['--rss 加 --url', ['--rss', FEED, '--url', 'https://youtu.be/a']],
    ['--rss 加 --file', ['--rss', FEED, '--file', './a.md']],
  ])('%s → exit(2)', async (_label, argv) => {
    const { parseCli } = await import('./prompt-research-distill.js')

    expect(() => parseCli(['--specs', SPECS_DIR, ...argv])).toThrow(FakeProcessExit)
    expect(process.exit).toHaveBeenCalledWith(2)
  })
})

describe('resolveDistillSpecs：--rss', () => {
  it('產生 deep pipeline 的 podcast-rss 來源，--count 覆寫集數', () => {
    expect(resolveDistillSpecs(baseOpts('/tmp/x', { rss: FEED, count: 3 }))).toEqual([
      expect.objectContaining({ kind: 'podcast-rss', pipeline: 'deep', config: { feedUrl: FEED, count: 3 } }),
    ])
  })
})
