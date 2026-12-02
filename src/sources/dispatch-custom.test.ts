import type { LoadedSpec } from '../spec/load-specs.js'
import type { SourceSpec } from '../types.js'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_FORBIDDEN_PHRASES } from '../__fixtures__/forbidden-phrases.js'
import { buildItems, renderItemFile } from '../compiler/items.js'
import { mergeDigests } from '../merger.js'

vi.mock('../llm.js', async importActual => ({
  ...(await importActual<typeof import('../llm.js')>()),
  callStructured: vi.fn(async () => ({
    analystFrames: [{ name: '框架', description: 'd', whenToApply: 'w', questions: ['q'], sourceRefs: [], citedSource: null, unsourcedClaim: false }],
    analysisChecks: [],
    vocabulary: [],
    compliance: { redFlags: [], suggestedDisclaimer: null },
  })),
}))

const { dispatchSource } = await import('./index.js')

const ctx = { forbiddenPhrases: FIXTURE_FORBIDDEN_PHRASES }
const agent: LoadedSpec = { agent: 'analyst-tier1', path: '/specs/a.md', frameStyle: 'analyst', prompts: [{ name: 'P', text: 'x' }], forbiddenPhrases: [], garnishTerms: [] }
const originalCwd = process.cwd()
const created: string[] = []

function fileSpec(filePath: string): SourceSpec {
  return { kind: 'custom-text', slug: 'custom', displayName: 'custom', pipeline: 'light', config: { filePath } }
}

function fixtureDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'custom-provenance-')))
  mkdirSync(join(dir, 'sub'))
  writeFileSync(join(dir, 'sub', 'notes.md'), '# 筆記', 'utf8')
  created.push(dir)
  return dir
}

afterEach(() => {
  process.chdir(originalCwd)
  for (const dir of created.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

describe('dispatchSource：本機文字檔的出處', () => {
  it('digest、合併草稿（含來源設定）與 compile 項目的出處只有檔名，不含所在目錄與家目錄', async () => {
    const dir = fixtureDir()
    const spec = fileSpec(join(dir, 'sub', 'notes.md'))
    const digest = await dispatchSource(spec, '.', ctx)
    const { draft, markdown } = mergeDigests([digest], { sources: [spec] })
    const item = buildItems([agent], draft).find(i => i.kind === 'frame')
    const outputs = [JSON.stringify(digest), JSON.stringify(draft), markdown, item ? renderItemFile(item) : '']

    expect(digest.analystFrames[0]?.sources).toEqual([{ url: 'notes.md' }])
    expect(digest.rawSourceRef.localPath).toBe('notes.md')
    expect(outputs[3]).toContain('出處：notes.md')
    expect(draft.sources[0]?.config).toEqual({ filePath: 'notes.md' })
    for (const text of outputs) {
      expect(text).not.toContain(dir)
      expect(text).not.toContain(homedir())
    }
  })

  it('同一個檔從不同的工作目錄用相對路徑跑，出處相同', async () => {
    const dir = fixtureDir()
    process.chdir(dir)
    const fromRoot = await dispatchSource(fileSpec('sub/notes.md'), '.', ctx)
    process.chdir(join(dir, 'sub'))
    const fromSub = await dispatchSource(fileSpec('./notes.md'), '.', ctx)

    expect(fromRoot.analystFrames[0]?.sources).toEqual([{ url: 'notes.md' }])
    expect(fromSub.analystFrames[0]?.sources).toEqual(fromRoot.analystFrames[0]?.sources)
    expect(fromSub.rawSourceRef).toEqual(fromRoot.rawSourceRef)
  })
})
