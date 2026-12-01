import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runCompile } from './cli-compile.js'

const here = dirname(fileURLToPath(import.meta.url))
const SPECS_DIR = resolve(here, '../__fixtures__/specs')
const ALT_SPECS_DIR = resolve(here, '../__fixtures__/specs-alt-direction-hints')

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
      { id: 'F01', kind: 'frame', title: '5-phase scoping workflow', sourceSlug: 'skill-financial-analyst', agents: ['analyst-tier1', 'synthesizer'], directionHints: [], file: 'items/F01.md' },
      { id: 'F02', kind: 'frame', title: 'ratio-check', sourceSlug: 'skill-financial-analyst', agents: ['analyst-tier1', 'synthesizer'], directionHints: [], file: 'items/F02.md' },
      { id: 'T01', kind: 'term', title: '配置比重提升', sourceSlug: 'skill-financial-analyst', agents: ['analyst-tier1', 'synthesizer'], directionHints: [], file: 'items/T01.md' },
      { id: 'R01', kind: 'redFlag', title: '個股 ticker + 方向性動詞 — 禁', sourceSlug: 'skill-financial-analyst', agents: ['synthesizer'], directionHints: [], file: 'items/R01.md' },
    ])
  })

  it('summary.json 記走向暗示的條數、哪幾條與理由，每份候選記被排除的條數', async () => {
    const draftPath = join(runDir, 'merged-analyzer-prompt-draft.json')
    const draft = JSON.parse(readFileSync(draftPath, 'utf8'))
    draft.frames[0].items[1].frame.description = '價格仍在上漲時也可能已有見頂風險。'
    writeFileSync(draftPath, JSON.stringify(draft), 'utf8')
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    const summary = JSON.parse(readFileSync(join(result.outDir, 'summary.json'), 'utf8'))
    const reasons = ['「見頂」：價格仍在上漲時也可能已有見頂風險。']
    expect(summary.directionHints).toEqual({ count: 1, items: [{ id: 'F02', title: 'ratio-check', reasons }] })
    expect(summary.candidates.map((c: { directionHintFrames: number }) => c.directionHintFrames)).toEqual([1, 1])
    expect(summary.items[1].directionHints).toEqual(reasons)
    expect(result.candidates.some(c => c.candidate.includes('見頂'))).toBe(false)
  })

  it('沒有走向暗示時 summary.json 記 0 條', async () => {
    const result = await runCompile({ runDir, specsDir: SPECS_DIR })
    const summary = JSON.parse(readFileSync(join(result.outDir, 'summary.json'), 'utf8'))
    expect(summary.directionHints).toEqual({ count: 0, items: [] })
  })

  it('走向暗示詞換成另一份規格檔的詞表時，被標記的框架跟著換', async () => {
    const draftPath = join(runDir, 'merged-analyzer-prompt-draft.json')
    const draft = JSON.parse(readFileSync(draftPath, 'utf8'))
    draft.frames[0].items[0].frame.description = '價格在缺口收斂前達到高點。'
    draft.frames[0].items[1].frame.description = '仍在上漲時也可能已有見頂風險。'
    writeFileSync(draftPath, JSON.stringify(draft), 'utf8')
    const hinted = async (specsDir: string) => {
      const result = await runCompile({ runDir, specsDir })
      return JSON.parse(readFileSync(join(result.outDir, 'summary.json'), 'utf8')).directionHints
    }
    expect(await hinted(SPECS_DIR)).toEqual({ count: 1, items: [{ id: 'F02', title: 'ratio-check', reasons: ['「見頂」：仍在上漲時也可能已有見頂風險。'] }] })
    expect(await hinted(ALT_SPECS_DIR)).toEqual({ count: 1, items: [{ id: 'F01', title: '5-phase scoping workflow', reasons: ['「高點」：價格在缺口收斂前達到高點。'] }] })
  })

  it('規格檔缺走向暗示詞段時丟錯並指出是哪個檔', async () => {
    const specsDir = mkdtempSync(join(tmpdir(), 'cli-compile-specs-'))
    try {
      for (const name of readdirSync(SPECS_DIR)) copyFileSync(join(SPECS_DIR, name), join(specsDir, name))
      const target = join(specsDir, 'synthesizer.md')
      writeFileSync(target, readFileSync(target, 'utf8').replace(/### 走向暗示詞[\s\S]*$/, ''), 'utf8')
      await expect(runCompile({ runDir, specsDir })).rejects.toThrow(`${target}: 找不到「### 走向暗示詞」段`)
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
})
