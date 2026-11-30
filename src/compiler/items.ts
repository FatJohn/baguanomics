import type { LoadedSpec } from '../spec/load-specs.js'
import type { MergedDraft } from '../types.js'
import { collectFramesFromDraft } from './collect.js'
import { frameBodyLines, frameText, keptTerms, violates } from './research-block.js'

/**
 * 把整段研究素材拆成可逐條採用的項目：每條框架、每個用詞各一項，跨 agent 只出一次，
 * 適用 agent 依各規格檔的合規過濾判定；每個 agent 都擋下的不出項目。採不採用由人在總表上標。
 */

export interface CandidateItem {
  id: string
  kind: 'frame' | 'term'
  title: string
  sourceSlug: string
  agents: string[]
  body: string
}

const KIND_LABEL = { frame: '框架', term: '用詞' } as const

function ids(prefix: string, count: number): string[] {
  const width = Math.max(2, String(count).length)
  return Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(width, '0')}`)
}

function numbered(prefix: string, items: Omit<CandidateItem, 'id'>[]): CandidateItem[] {
  const assigned = ids(prefix, items.length)
  return items.map((item, i) => ({ id: assigned[i] ?? '', ...item }))
}

export function buildItems(specs: readonly LoadedSpec[], draft: MergedDraft): CandidateItem[] {
  const targets = specs.filter(s => s.frameStyle !== 'none' && s.prompts.length > 0)
  const frames = collectFramesFromDraft(draft).map(f => ({
    kind: 'frame' as const,
    title: f.name,
    sourceSlug: f.sourceSlug,
    agents: targets.filter(s => !violates(frameText(f), s.forbiddenPhrases)).map(s => s.agent),
    // decomposer 樣式列全部欄位；項目不分 agent，讓審的人看到完整內容。
    body: frameBodyLines(f, 'decomposer').join('\n'),
  }))
  const terms = draft.vocabulary.map(v => ({
    kind: 'term' as const,
    title: v.entry.preferred,
    sourceSlug: v.sourceSlug,
    agents: targets.filter(s => keptTerms([v.entry.preferred], s).length > 0).map(s => s.agent),
    body: [
      `建議用詞：${v.entry.preferred}`,
      ...(v.entry.avoid.length > 0 ? [`避免：${v.entry.avoid.join('、')}`] : []),
      `理由：${v.entry.reason}`,
    ].join('\n'),
  }))
  return [
    ...numbered('F', frames.filter(f => f.agents.length > 0)),
    ...numbered('T', terms.filter(t => t.agents.length > 0)),
  ]
}

export function itemPath(item: Pick<CandidateItem, 'id'>): string {
  return `items/${item.id}.md`
}

export function renderItemFile(item: CandidateItem): string {
  return [
    `# ${item.id} ${item.title}`,
    '',
    `- 類型：${item.kind === 'frame' ? '分析框架' : '用詞'}`,
    `- 來源：${item.sourceSlug}`,
    `- 適用 agent：${item.agents.join('、')}`,
    '',
    item.body,
    '',
  ].join('\n')
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
}

export function renderItemsTable(items: readonly CandidateItem[]): string {
  const head = [
    '# 候選項目總表',
    '',
    '每列一個項目，內容在連結的檔案裡。決定欄填：採用／改寫後採用／不採用。',
    '',
  ]
  if (items.length === 0)
    return [...head, '這次 compile 沒有產出任何項目。', ''].join('\n')
  const rows = items.map(i =>
    `| [${i.id}](${itemPath(i)}) | ${KIND_LABEL[i.kind]} | ${cell(i.title)} | ${cell(i.sourceSlug)} | ${i.agents.join('、')} |  |`,
  )
  return [...head, '| 編號 | 類型 | 項目 | 來源 | 適用 agent | 決定 |', '|---|---|---|---|---|---|', ...rows, ''].join('\n')
}
