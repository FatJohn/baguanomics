import type { LoadedSpec } from '../spec/load-specs.js'
import type { MergedDraft } from '../types.js'
import type { DirectionHintDetector } from './research-block.js'
import { collectFramesFromDraft } from './collect.js'
import { frameBodyLines, frameText, keptTerms, noDirectionHints, violates } from './research-block.js'

/**
 * 把整段研究素材拆成可逐條採用的項目：每條框架、每個用詞、每條紅線各一項，跨 agent 只出一次。
 * 框架與用詞的適用 agent 依各規格檔的合規過濾判定，每個 agent 都擋下的不出項目；紅線沿用候選的
 * 做法，只給 synthesizer 樣式且不過濾。偵測到走向暗示的框架照樣出項目並帶理由（候選 prompt 不放它），
 * 讓審的人決定改寫或不採用。採不採用由人在總表上標。
 */

export interface CandidateItem {
  id: string
  kind: 'frame' | 'term' | 'redFlag'
  title: string
  sourceSlug: string
  agents: string[]
  /** 走向暗示的理由；只有框架可能非空。 */
  directionHints: string[]
  body: string
}

const KIND_LABEL = { frame: '框架', term: '用詞', redFlag: '紅線' } as const

function ids(prefix: string, count: number): string[] {
  const width = Math.max(2, String(count).length)
  return Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(width, '0')}`)
}

function numbered(prefix: string, items: Omit<CandidateItem, 'id'>[]): CandidateItem[] {
  const assigned = ids(prefix, items.length)
  return items.map((item, i) => ({ id: assigned[i] ?? '', ...item }))
}

export function buildItems(
  specs: readonly LoadedSpec[],
  draft: MergedDraft,
  detectDirectionHints: DirectionHintDetector = noDirectionHints,
): CandidateItem[] {
  const targets = specs.filter(s => s.frameStyle !== 'none' && s.prompts.length > 0)
  const frames = collectFramesFromDraft(draft).map(f => ({
    kind: 'frame' as const,
    title: f.name,
    sourceSlug: f.sourceSlug,
    agents: targets.filter(s => !violates(frameText(f), s.forbiddenPhrases)).map(s => s.agent),
    directionHints: detectDirectionHints(f),
    // decomposer 樣式列全部欄位；項目不分 agent，讓審的人看到完整內容。
    body: frameBodyLines(f, 'decomposer').join('\n'),
  }))
  const terms = draft.vocabulary.map(v => ({
    kind: 'term' as const,
    title: v.entry.preferred,
    sourceSlug: v.sourceSlug,
    agents: targets.filter(s => keptTerms([v.entry.preferred], s).length > 0).map(s => s.agent),
    directionHints: [],
    body: [
      `建議用詞：${v.entry.preferred}`,
      ...(v.entry.avoid.length > 0 ? [`避免：${v.entry.avoid.join('、')}`] : []),
      `理由：${v.entry.reason}`,
    ].join('\n'),
  }))
  const synthesizers = targets.filter(s => s.frameStyle === 'synthesizer').map(s => s.agent)
  const redFlags = draft.redFlags.map(r => ({
    kind: 'redFlag' as const,
    title: r.entry.rule,
    sourceSlug: r.sourceSlug,
    agents: synthesizers,
    directionHints: [],
    body: `紅線：${r.entry.rule}`,
  }))
  return [
    ...numbered('F', frames.filter(f => f.agents.length > 0)),
    ...numbered('T', terms.filter(t => t.agents.length > 0)),
    ...numbered('R', redFlags.filter(r => r.agents.length > 0)),
  ]
}

export function itemPath(item: Pick<CandidateItem, 'id'>): string {
  return `items/${item.id}.md`
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ')
}

export function renderItemFile(item: CandidateItem): string {
  return [
    `# ${item.id} ${oneLine(item.title)}`,
    '',
    `- 類型：${item.kind === 'frame' ? '分析框架' : KIND_LABEL[item.kind]}`,
    `- 來源：${item.sourceSlug}`,
    `- 適用 agent：${item.agents.join('、')}`,
    ...(item.directionHints.length > 0 ? [`- 走向暗示（沒有放進候選 prompt）：${item.directionHints.join('；')}`] : []),
    '',
    item.body,
    '',
  ].join('\n')
}

function cell(text: string): string {
  return oneLine(text.replace(/\|/g, '\\|'))
}

export function renderItemsTable(items: readonly CandidateItem[]): string {
  const head = [
    '# 候選項目總表',
    '',
    '每列一個項目，內容在連結的檔案裡。決定欄填：採用／改寫後採用／不採用。',
    '',
    '重跑 compile 會整個重建 compiled/，本檔與編號都會重產；填之前先把整個 compiled/ 複製一份，在副本填。',
    '',
    '走向暗示欄有內容的框架沒有放進候選 prompt：欄內是暗示價格走向的理由，採用前要先改寫掉那一句。',
    '',
  ]
  if (items.length === 0)
    return [...head, '這次 compile 沒有產出任何項目。', ''].join('\n')
  const rows = items.map(i =>
    `| [${i.id}](${itemPath(i)}) | ${KIND_LABEL[i.kind]} | ${cell(i.title)} | ${cell(i.sourceSlug)} | ${i.agents.join('、')} | ${cell(i.directionHints.join('；'))} |  |`,
  )
  return [...head, '| 編號 | 類型 | 項目 | 來源 | 適用 agent | 走向暗示 | 決定 |', '|---|---|---|---|---|---|---|', ...rows, ''].join('\n')
}
