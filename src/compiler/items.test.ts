import type { LoadedSpec } from '../spec/load-specs.js'
import type { MergedDraft } from '../types.js'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MergedDraftSchema } from '../types.js'
import { buildItems, renderItemFile, renderItemsTable } from './items.js'

const here = dirname(fileURLToPath(import.meta.url))
const baseDraft = MergedDraftSchema.parse(JSON.parse(
  readFileSync(resolve(here, '__fixtures__/sample-merged-draft.json'), 'utf-8'),
))

function spec(agent: string, over: Partial<LoadedSpec> = {}): LoadedSpec {
  return {
    agent,
    path: `/specs/${agent}.md`,
    frameStyle: 'analyst',
    prompts: [{ name: 'P', text: 'x' }],
    forbiddenPhrases: ['建議買'],
    garnishTerms: [],
    directionHintTerms: [],
    ...over,
  }
}

function withFrame(draft: MergedDraft, index: number, over: Partial<MergedDraft['frames'][number]['items'][number]['frame']>): MergedDraft {
  const clone = structuredClone(draft)
  const item = clone.frames[0]?.items[index]
  if (item)
    Object.assign(item.frame, over)
  return clone
}

const twoAgents = [spec('analyst-tier1'), spec('synthesizer', { frameStyle: 'synthesizer' })]

describe('buildItems', () => {
  it('每條框架與每個用詞各一個項目，依序編號，帶來源 slug 與適用 agent', () => {
    const items = buildItems(twoAgents, baseDraft)
    expect(items.map(i => [i.id, i.kind, i.title, i.sourceSlug, i.agents])).toEqual([
      ['F01', 'frame', '5-phase scoping workflow', 'skill-financial-analyst', ['analyst-tier1', 'synthesizer']],
      ['F02', 'frame', 'ratio-check', 'skill-financial-analyst', ['analyst-tier1', 'synthesizer']],
      ['T01', 'term', '配置比重提升', 'skill-financial-analyst', ['analyst-tier1', 'synthesizer']],
      ['R01', 'redFlag', '個股 ticker + 方向性動詞 — 禁', 'skill-financial-analyst', ['synthesizer']],
    ])
  })

  it('紅線只列給 synthesizer 樣式的 agent，不過濾禁用語', () => {
    const draft = structuredClone(baseDraft)
    const flag = draft.redFlags[0]
    if (flag)
      flag.entry.rule = '不得寫建議買'
    const red = buildItems(twoAgents, draft).find(i => i.kind === 'redFlag')
    expect(red?.agents).toEqual(['synthesizer'])
    expect(red?.body).toBe('紅線：不得寫建議買')
  })

  it('沒有 synthesizer 樣式的 agent 時紅線不出項目', () => {
    expect(buildItems([spec('analyst-tier1')], baseDraft).some(i => i.kind === 'redFlag')).toBe(false)
  })

  it('同一條框架適用多個 agent 時只出一個項目', () => {
    const items = buildItems([...twoAgents, spec('decomposer', { frameStyle: 'decomposer' })], baseDraft)
    expect(items.filter(i => i.title === 'ratio-check')).toHaveLength(1)
  })

  it('框架本文含出處、whenToApply、description 與 questions', () => {
    const draft = withFrame(baseDraft, 0, { citedSource: '美國勞工統計局' })
    const [f01] = buildItems(twoAgents, draft)
    expect(f01?.body).toEqual([
      '出處：https://raw.githubusercontent.com/o/r/main/SKILL.md',
      '數字來源：美國勞工統計局',
      '**whenToApply**: 央行政策改變時',
      'description: 5 階段拆解政策衝擊範圍',
      'questions:',
      '  - 政策改變的 horizon 是 short-term 還是 structural？',
      '  - 哪些 sector 直接受衝擊？',
    ].join('\n'))
  })

  it('用詞本文含建議用詞、避免用詞與理由', () => {
    const term = buildItems(twoAgents, baseDraft).find(i => i.kind === 'term')
    expect(term?.body).toBe('建議用詞：配置比重提升\n避免：增持、加碼\n理由：投信投顧法')
  })

  it('只被某個 agent 的禁用語擋下時，適用 agent 不含它', () => {
    const draft = withFrame(baseDraft, 0, { description: '遇到升息就保證獲利' })
    const specs = [spec('analyst-tier1'), spec('synthesizer', { forbiddenPhrases: ['保證獲利'] })]
    expect(buildItems(specs, draft)[0]?.agents).toEqual(['analyst-tier1'])
  })

  it('每個 agent 都擋下的框架與用詞不出項目，編號不留空號', () => {
    const draft = withFrame(baseDraft, 0, { description: '遇到升息就建議買' })
    draft.vocabulary.push({ id: 'v2', sourceSlug: 's', entry: { id: 'v2', preferred: '建議買進', avoid: [], reason: 'r' } })
    const items = buildItems(twoAgents, draft)
    expect(items.filter(i => i.kind !== 'redFlag').map(i => [i.id, i.title])).toEqual([['F01', 'ratio-check'], ['T01', '配置比重提升']])
  })

  it('規格檔列為抽象評價贅詞的用詞，對該 agent 不算適用', () => {
    const specs = [spec('analyst-tier1', { garnishTerms: ['配置比重提升'] }), spec('synthesizer')]
    expect(buildItems(specs, baseDraft).find(i => i.kind === 'term')?.agents).toEqual(['synthesizer'])
  })

  it('frame-style 為 none 或沒有現行 prompt 的 agent 不列為適用', () => {
    const specs = [spec('analyst-tier1'), spec('news-classifier', { frameStyle: 'none' }), spec('empty', { prompts: [] })]
    expect(buildItems(specs, baseDraft).every(i => i.agents.join() === 'analyst-tier1')).toBe(true)
  })

  it('項目超過 99 條時編號位數跟著加寬', () => {
    const draft = structuredClone(baseDraft)
    const template = draft.frames[0]?.items[0]
    if (!template)
      throw new Error('fixture 少了框架')
    draft.frames = [{ groupKey: 'g', items: Array.from({ length: 100 }, (_, i) => ({ ...template, id: `f${i}` })) }]
    const ids = buildItems(twoAgents, draft).filter(i => i.kind === 'frame').map(i => i.id)
    expect([ids[0], ids[99]]).toEqual(['F001', 'F100'])
  })
})

describe('buildItems 的走向暗示', () => {
  const flagRatio = (f: { name: string }) => (f.name === 'ratio-check' ? ['「見頂」：價格可能已見頂'] : [])

  it('偵測到走向暗示的框架仍出項目，帶理由；其他項目為空陣列', () => {
    const items = buildItems(twoAgents, baseDraft, flagRatio)
    expect(items.map(i => [i.id, i.directionHints])).toEqual([
      ['F01', []],
      ['F02', ['「見頂」：價格可能已見頂']],
      ['T01', []],
      ['R01', []],
    ])
  })

  it('沒給偵測函式時每個項目都沒有走向暗示', () => {
    expect(buildItems(twoAgents, baseDraft).every(i => i.directionHints.length === 0)).toBe(true)
  })
})

describe('renderItemFile', () => {
  it('單一項目檔有編號標題、來源 slug、適用 agent 與本文', () => {
    const [f01] = buildItems(twoAgents, baseDraft)
    if (!f01)
      throw new Error('沒有項目')
    expect(renderItemFile(f01)).toBe([
      '# F01 5-phase scoping workflow',
      '',
      '- 類型：分析框架',
      '- 來源：skill-financial-analyst',
      '- 適用 agent：analyst-tier1、synthesizer',
      '',
      f01.body,
      '',
    ].join('\n'))
  })

  it('標題裡的換行收成空白，不弄斷標題', () => {
    const [f01] = buildItems(twoAgents, withFrame(baseDraft, 0, { name: 'A\nB' }))
    if (!f01)
      throw new Error('沒有項目')
    expect(renderItemFile(f01).split('\n')[0]).toBe('# F01 A B')
  })

  it('有走向暗示的項目在中繼資料列出理由，沒有的不出這一行', () => {
    const [f01, f02] = buildItems(twoAgents, baseDraft, f => (f.name === 'ratio-check' ? ['「見頂」：甲', '「修復」：乙'] : []))
    if (!f01 || !f02)
      throw new Error('沒有項目')
    expect(renderItemFile(f02)).toContain('- 適用 agent：analyst-tier1、synthesizer\n- 走向暗示（沒有放進候選 prompt）：「見頂」：甲；「修復」：乙\n')
    expect(renderItemFile(f01)).not.toContain('走向暗示')
  })

  it('紅線項目標成紅線類型', () => {
    const red = buildItems(twoAgents, baseDraft).find(i => i.kind === 'redFlag')
    if (!red)
      throw new Error('沒有紅線項目')
    expect(renderItemFile(red)).toContain('- 類型：紅線')
  })
})

describe('renderItemsTable', () => {
  it('總表一行一項，留空的決定欄，列出可填的三種決定', () => {
    const table = renderItemsTable(buildItems(twoAgents, baseDraft))
    expect(table).toContain('決定欄填：採用／改寫後採用／不採用')
    expect(table).toContain('重跑 compile 會整個重建 compiled/，本檔與編號都會重產；填之前先把整個 compiled/ 複製一份，在副本填')
    expect(table).toContain('| [R01](items/R01.md) | 紅線 | 個股 ticker + 方向性動詞 — 禁 | skill-financial-analyst | synthesizer |  |  |')
    expect(table).toContain('| 編號 | 類型 | 項目 | 來源 | 適用 agent | 走向暗示 | 決定 |')
    expect(table).toContain('| [F01](items/F01.md) | 框架 | 5-phase scoping workflow | skill-financial-analyst | analyst-tier1、synthesizer |  |  |')
    expect(table).toContain('| [T01](items/T01.md) | 用詞 | 配置比重提升 | skill-financial-analyst | analyst-tier1、synthesizer |  |  |')
    expect(table.split('\n').filter(l => l.startsWith('| ['))).toHaveLength(4)
  })

  it('走向暗示欄列出理由並說明這些框架沒有放進候選 prompt', () => {
    const items = buildItems(twoAgents, baseDraft, f => (f.name === 'ratio-check' ? ['「見頂」：a|b', '「修復」：c'] : []))
    const table = renderItemsTable(items)
    expect(table).toContain('| [F02](items/F02.md) | 框架 | ratio-check | skill-financial-analyst | analyst-tier1、synthesizer | 「見頂」：a\\|b；「修復」：c |  |')
    expect(table).toContain('走向暗示欄有內容的框架沒有放進候選 prompt')
  })

  it('項目名稱裡的直線與換行不弄壞表格', () => {
    const items = buildItems(twoAgents, withFrame(baseDraft, 0, { name: 'A|B\nC' }))
    expect(renderItemsTable(items)).toContain('| [F01](items/F01.md) | 框架 | A\\|B C |')
  })

  it('沒有項目時說明沒有可審的項目', () => {
    expect(renderItemsTable([])).toContain('這次 compile 沒有產出任何項目')
  })
})
