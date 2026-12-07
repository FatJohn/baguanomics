import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runCompile } from './cli-compile.js'

const here = dirname(fileURLToPath(import.meta.url))
const SPECS_DIR = resolve(here, '../__fixtures__/specs')

let runDir: string

beforeEach(() => {
  runDir = mkdtempSync(join(tmpdir(), 'cli-compile-test-'))
  copyFileSync(resolve(here, '__fixtures__/sample-merged-draft.json'), join(runDir, 'merged-analyzer-prompt-draft.json'))
})

afterEach(() => {
  rmSync(runDir, { recursive: true, force: true })
})

describe('runCompile', () => {
  it('在 <runDir>/compiled 下寫 candidate、diff 與 summary.json，writtenPaths 與實際檔案一致', async () => {
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    expect(result.outDir).toBe(join(runDir, 'compiled'))
    expect(result.writtenPaths).toEqual([
      join(runDir, 'compiled/candidates/analyst-tier1.ANALYST_TIER1_SYSTEM.txt'),
      join(runDir, 'compiled/diffs/analyst-tier1.ANALYST_TIER1_SYSTEM.diff'),
      join(runDir, 'compiled/candidates/synthesizer.SYNTHESIZER_SYSTEM.txt'),
      join(runDir, 'compiled/diffs/synthesizer.SYNTHESIZER_SYSTEM.diff'),
      join(runDir, 'compiled/items/F01.md'),
      join(runDir, 'compiled/items/F02.md'),
      join(runDir, 'compiled/items/T01.md'),
      join(runDir, 'compiled/items/R01.md'),
      join(runDir, 'compiled/items.md'),
      join(runDir, 'compiled/summary.json'),
    ])
    for (const p of result.writtenPaths) expect(existsSync(p)).toBe(true)
    expect(readFileSync(result.writtenPaths[0] ?? '', 'utf8')).toBe(result.candidates[0]?.candidate)
  })

  it('summary.json 列出來源、跳過的 agent 與每份候選的新增行數', async () => {
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    const summary = JSON.parse(readFileSync(join(result.outDir, 'summary.json'), 'utf8'))
    expect(summary.sources).toEqual(['skill-financial-analyst'])
    expect(summary.skippedAgents).toEqual(['news-classifier', 'podcast-writer'])
    expect(summary.candidates).toHaveLength(2)
    expect(summary.candidates[0].addedLines).toBeGreaterThan(0)
  })

  it('summary.json 依候選記出處不明的框架數', async () => {
    const draftPath = join(runDir, 'merged-analyzer-prompt-draft.json')
    const draft = JSON.parse(readFileSync(draftPath, 'utf8'))
    draft.frames[0].items[1].frame.unsourcedClaim = true
    writeFileSync(draftPath, JSON.stringify(draft), 'utf8')
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    const summary = JSON.parse(readFileSync(join(result.outDir, 'summary.json'), 'utf8'))
    expect(summary.candidates.map((c: { unsourcedFrames: number }) => c.unsourcedFrames)).toEqual([1, 1])
  })

  it('寫出項目總表與每個項目一檔，總表連到的檔案都存在', async () => {
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    const table = readFileSync(join(result.outDir, 'items.md'), 'utf8')
    const links = [...table.matchAll(/\]\((items\/[^)]+)\)/g)].map(m => m[1] ?? '')
    expect(links).toEqual(['items/F01.md', 'items/F02.md', 'items/T01.md', 'items/R01.md'])
    for (const l of links) expect(existsSync(join(result.outDir, l))).toBe(true)
    expect(readFileSync(join(result.outDir, 'items/F01.md'), 'utf8')).toContain('- 適用 agent：analyst-tier1、synthesizer')
  })

  it('summary.json 列出每個項目的編號、類型、來源、適用 agent 與檔案', async () => {
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    const summary = JSON.parse(readFileSync(join(result.outDir, 'summary.json'), 'utf8'))
    expect(summary.itemsTable).toBe('items.md')
    expect(summary.items).toEqual([
      { id: 'F01', kind: 'frame', title: '5-phase scoping workflow', sourceSlug: 'skill-financial-analyst', agents: ['analyst-tier1', 'synthesizer'], file: 'items/F01.md' },
      { id: 'F02', kind: 'frame', title: 'ratio-check', sourceSlug: 'skill-financial-analyst', agents: ['analyst-tier1', 'synthesizer'], file: 'items/F02.md' },
      { id: 'T01', kind: 'term', title: '配置比重提升', sourceSlug: 'skill-financial-analyst', agents: ['analyst-tier1', 'synthesizer'], file: 'items/T01.md' },
      { id: 'R01', kind: 'redFlag', title: '個股 ticker + 方向性動詞 — 禁', sourceSlug: 'skill-financial-analyst', agents: ['synthesizer'], file: 'items/R01.md' },
    ])
  })

  it('含規格檔走向暗示詞的框架照常進候選，候選、項目與 summary.json 都不標記', async () => {
    const draftPath = join(runDir, 'merged-analyzer-prompt-draft.json')
    const draft = JSON.parse(readFileSync(draftPath, 'utf8'))
    draft.frames[0].items[1].frame.description = '價格仍在上漲時也可能已有見頂風險。'
    writeFileSync(draftPath, JSON.stringify(draft), 'utf8')
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    expect(result.candidates.map(c => c.candidate.includes('價格仍在上漲時也可能已有見頂風險。'))).toEqual([true, true])
    const summary = JSON.parse(readFileSync(join(result.outDir, 'summary.json'), 'utf8'))
    expect(Object.keys(summary)).toEqual(['draft', 'specsDir', 'sources', 'notes', 'skippedAgents', 'candidates', 'itemsTable', 'items'])
    expect(Object.keys(summary.candidates[0])).toEqual(['agent', 'prompt', 'spec', 'addedLines', 'droppedFrames', 'droppedTerms', 'unsourcedFrames'])
    expect(Object.keys(summary.items[1])).toEqual(['id', 'kind', 'title', 'sourceSlug', 'agents', 'file'])
    expect(readFileSync(join(result.outDir, 'items.md'), 'utf8')).not.toContain('走向暗示')
    expect(readFileSync(join(result.outDir, 'items/F02.md'), 'utf8')).not.toContain('走向暗示')
  })

  it('規格檔沒有走向暗示詞段時照常產出候選與項目', async () => {
    const specsDir = mkdtempSync(join(tmpdir(), 'cli-compile-specs-'))
    try {
      for (const name of readdirSync(SPECS_DIR)) {
        const text = readFileSync(join(SPECS_DIR, name), 'utf8')
        writeFileSync(join(specsDir, name), text.replace(/### 走向暗示詞[\s\S]*$/, ''), 'utf8')
      }
      const result = await runCompile({ runDir, specsDir })
      expect(result.candidates.map(c => c.agent)).toEqual(['analyst-tier1', 'synthesizer'])
      expect(existsSync(join(result.outDir, 'items.md'))).toBe(true)
    }
    finally {
      rmSync(specsDir, { recursive: true, force: true })
    }
  })

  it('重跑時先清掉 compiled 下的舊檔，不留已不存在的候選', async () => {
    const stale = join(runDir, 'compiled/candidates/old-agent.OLD_PROMPT.txt')
    mkdirSync(dirname(stale), { recursive: true })
    writeFileSync(stale, 'stale', 'utf8')
    const staleItem = join(runDir, 'compiled/items/F99.md')
    mkdirSync(dirname(staleItem), { recursive: true })
    writeFileSync(staleItem, 'stale', 'utf8')
    await runCompile({ runDir, specsDir: SPECS_DIR })
    expect(existsSync(stale)).toBe(false)
    expect(existsSync(staleItem)).toBe(false)
  })

  it('run 目錄沒有 merged draft 時丟錯', async () => {
    rmSync(join(runDir, 'merged-analyzer-prompt-draft.json'))
    await expect(runCompile({ runDir, specsDir: SPECS_DIR })).rejects.toThrow(/merged-analyzer-prompt-draft\.json/)
  })

  it('只有方法與軌跡的 draft：候選與現行 prompt 逐字相同、diff 是空的，並說明原因', async () => {
    const source = { url: 'https://www.youtube.com/watch?v=epA', startSec: 1, endSec: 2, publishedAt: null }
    const trajectory = { id: 'E1-T1', episodeId: 'epA', url: source.url, publishedAt: null, topic: 't', steps: [{ quote: 'q', sec: 1, move: 'm', why: null }, { quote: 'q', sec: 2, move: 'm', why: 'w' }] }
    const method = { id: 'm1', name: '列對立假說', description: 'd', whenToUse: 'w', evidence: [{ trajectoryId: 'E1-T1', steps: [1], source }, { trajectoryId: 'E2-T1', steps: [1], source }] }
    writeFileSync(join(runDir, 'merged-analyzer-prompt-draft.json'), JSON.stringify({
      generatedAt: '2026-12-07T00:00:00Z',
      sources: [],
      frames: [],
      vocabulary: [],
      redFlags: [],
      trajectories: [{ id: 'E1-T1', sourceSlug: 'yt', trajectory }],
      methods: [{ id: 'm1', sourceSlug: 'yt', method }],
      rawSourceRefs: [],
    }), 'utf8')
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    const specText = readFileSync(join(SPECS_DIR, 'analyst-tier1.md'), 'utf8')
    expect(result.candidates.length).toBeGreaterThan(0)
    for (const c of result.candidates) {
      expect(c.diff).toBe('')
      expect(readFileSync(join(result.outDir, 'candidates', `${c.agent}.${c.promptName}.txt`), 'utf8')).toBe(c.candidate)
    }
    expect(specText).toContain(result.candidates[0]?.candidate ?? 'missing')
    expect(result.notes).toEqual(['方法與軌跡只列在項目總表，不進候選 prompt；這次的 draft 沒有框架、用詞與紅線可排進候選，候選與現行 prompt 相同。'])
    const summary = JSON.parse(readFileSync(join(result.outDir, 'summary.json'), 'utf8'))
    expect(summary.notes).toEqual(result.notes)
    expect(summary.items.map((i: { id: string, kind: string }) => [i.id, i.kind])).toEqual([['M01', 'method'], ['J01', 'trajectory']])
    expect(existsSync(join(result.outDir, 'items/M01.md'))).toBe(true)
    expect(existsSync(join(result.outDir, 'items/J01.md'))).toBe(true)
  })

  it('draft 的框架、用詞與紅線全被濾掉時不說 draft 沒有這三類', async () => {
    const path = join(runDir, 'merged-analyzer-prompt-draft.json')
    const draft = JSON.parse(readFileSync(path, 'utf8'))
    for (const group of draft.frames) {
      for (const item of group.items) item.frame.description = '建議買進'
    }
    const source = { url: 'https://www.youtube.com/watch?v=epA', startSec: 1, endSec: 2, publishedAt: null }
    const trajectory = { id: 'E1-T1', episodeId: 'epA', url: source.url, publishedAt: null, topic: 't', steps: [{ quote: 'q', sec: 1, move: 'm', why: null }, { quote: 'q', sec: 2, move: 'm', why: 'w' }] }
    writeFileSync(path, JSON.stringify({ ...draft, vocabulary: [], redFlags: [], trajectories: [{ id: 'E1-T1', sourceSlug: 'yt', trajectory }] }), 'utf8')
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    expect(result.candidates.every(c => c.diff === '')).toBe(true)
    expect(result.notes).toEqual([])
  })

  it('draft 有框架時沒有說明', async () => {
    expect((await runCompile({ runDir, specsDir: SPECS_DIR })).notes).toEqual([])
  })
})
