import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { z } from 'zod'
import { NO_ITEMS_LINE } from '../compiler/items.js'

/**
 * 一次 run 的衡量數字（#11 的第 1 與第 3 組）：從人填過決定欄的項目總表算採用率，從 llm-usage.json
 * 與 run-log.jsonl 算花費。只讀檔、不呼叫 LLM、不寫任何檔案；決定欄有空白時不算採用率。
 */

const DECISIONS = ['採用', '改寫後採用', '不採用'] as const
type Decision = typeof DECISIONS[number]
type Kind = 'frame' | 'term' | 'redFlag' | 'method' | 'trajectory'

const KIND_LABEL: Record<Kind, string> = { frame: '框架', term: '用詞', redFlag: '紅線', method: '方法', trajectory: '軌跡' }
const KINDS: Kind[] = ['frame', 'term', 'redFlag', 'method', 'trajectory']
const KIND_BY_LABEL = new Map(KINDS.map(k => [KIND_LABEL[k], k]))
// 改流程前的總表只有前三類，這兩類沒有項目時不列，舊 run 的報告才跟原本一樣。
const OPTIONAL_KINDS: readonly Kind[] = ['method', 'trajectory']

interface ReviewedItem {
  id: string
  kind: Kind
  decision: Decision | null
  line: number
}

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim())
}

function isDecision(value: string): value is Decision {
  return (DECISIONS as readonly string[]).includes(value)
}

export function parseReviewTable(markdown: string): ReviewedItem[] {
  const lines = markdown.split('\n')
  const headerIndex = lines.findIndex((l) => {
    const c = l.trim().startsWith('|') ? cells(l) : []
    return c.includes('編號') && c.includes('類型') && c.includes('決定')
  })
  if (headerIndex < 0 && lines.some(l => l.trim() === NO_ITEMS_LINE))
    return []
  if (headerIndex < 0)
    throw new Error('項目總表找不到含「編號」「類型」「決定」欄的表頭')
  const header = cells(lines[headerIndex] ?? '')
  const col = { id: header.indexOf('編號'), kind: header.indexOf('類型'), decision: header.indexOf('決定') }
  const items: ReviewedItem[] = []
  for (let i = headerIndex + 2; i < lines.length && (lines[i] ?? '').trim().startsWith('|'); i++) {
    const line = i + 1
    const row = cells(lines[i] ?? '')
    if (row.length !== header.length)
      throw new Error(`項目總表第 ${line} 行有 ${row.length} 欄，表頭有 ${header.length} 欄`)
    const idCell = row[col.id] ?? ''
    const id = /^\[([^\]]+)\]/.exec(idCell)?.[1] ?? idCell
    const kindLabel = row[col.kind] ?? ''
    const kind = KIND_BY_LABEL.get(kindLabel)
    if (!kind)
      throw new Error(`項目總表第 ${line} 行（${id}）的類型「${kindLabel}」不是${KINDS.map(k => KIND_LABEL[k]).join('／')}`)
    const value = row[col.decision] ?? ''
    if (value !== '' && !isDecision(value))
      throw new Error(`項目總表第 ${line} 行（${id}）的決定「${value}」不是 ${DECISIONS.join('／')}`)
    items.push({ id, kind, decision: value === '' ? null : value, line })
  }
  return items
}

interface Count { adopted: number, total: number }

interface Adoption {
  undecided: string[]
  byKind: Record<Kind, Count>
  total: Count
}

export function summarizeAdoption(items: readonly ReviewedItem[]): Adoption {
  const count = (list: readonly ReviewedItem[]): Count => ({
    adopted: list.filter(i => i.decision === '採用' || i.decision === '改寫後採用').length,
    total: list.length,
  })
  return {
    undecided: items.filter(i => i.decision === null).map(i => i.id),
    byKind: Object.fromEntries(KINDS.map(k => [k, count(items.filter(i => i.kind === k))])) as Record<Kind, Count>,
    total: count(items),
  }
}

const UsageSchema = z.object({
  totalCostUsd: z.number(),
  calls: z.array(z.object({
    stage: z.string(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    costUsd: z.number(),
  })),
})

interface StageSpend { stage: string, calls: number, costUsd: number }

interface Spend {
  totalCostUsd: number
  calls: number
  inputTokens: number
  outputTokens: number
  episodes: number
  stages: StageSpend[]
}

export function summarizeSpend(usageJson: unknown, runLog: string): Spend {
  const usage = UsageSchema.parse(usageJson)
  const stages = new Map<string, StageSpend>()
  for (const c of usage.calls) {
    const s = stages.get(c.stage) ?? { stage: c.stage, calls: 0, costUsd: 0 }
    s.calls += 1
    s.costUsd += c.costUsd
    stages.set(c.stage, s)
  }
  const events = runLog.split('\n').map((l, i) => {
    if (l.trim() === '')
      return undefined
    try {
      return (JSON.parse(l) as { event?: unknown }).event
    }
    catch {
      throw new Error(`run-log.jsonl 第 ${i + 1} 行不是合法的 JSON`)
    }
  })
  // 每集恰好一筆：新流程是 trajectory.done，改流程前的 run 是 segmenter.done。
  const episodes = events.filter(e => e === 'trajectory.done' || e === 'segmenter.done').length
  return {
    totalCostUsd: usage.totalCostUsd,
    calls: usage.calls.length,
    inputTokens: usage.calls.reduce((sum, c) => sum + c.inputTokens, 0),
    outputTokens: usage.calls.reduce((sum, c) => sum + c.outputTokens, 0),
    episodes,
    stages: [...stages.values()],
  }
}

const usd = (n: number): string => n.toFixed(4)
const pct = (part: number, whole: number): string => whole === 0 ? '—' : `${Math.round(part / whole * 100)}%`
const thousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

function renderAdoption(a: Adoption): string[] {
  if (a.undecided.length > 0)
    return ['## 採用', '', `未決定：${a.undecided.join('、')}`, '', '決定欄全部填完才算比例。']
  const row = (label: string, c: Count): string => `| ${label} | ${c.adopted} | ${c.total} | ${pct(c.adopted, c.total)} |`
  return [
    '## 採用率',
    '',
    '| 類別 | 採用 | 總數 | 採用率 |',
    '|---|---|---|---|',
    ...KINDS.filter(k => !OPTIONAL_KINDS.includes(k) || a.byKind[k].total > 0).map(k => row(KIND_LABEL[k], a.byKind[k])),
    row('合計', a.total),
  ]
}

function renderSpend(s: Spend, adopted: number | null): string[] {
  const stageTotal = s.stages.reduce((sum, st) => sum + st.costUsd, 0)
  return [
    '## 花費',
    '',
    `- 總花費：US$${usd(s.totalCostUsd)}（${s.calls} 次呼叫，input ${thousands(s.inputTokens)} tokens、output ${thousands(s.outputTokens)} tokens）`,
    `- 集數：${s.episodes}`,
    `- 每集花費：${s.episodes === 0 ? '—' : `US$${usd(s.totalCostUsd / s.episodes)}`}`,
    ...(adopted === null ? [] : [`- 每個採用項目花費：${adopted === 0 ? '—' : `US$${usd(s.totalCostUsd / adopted)}`}（${adopted} 項）`]),
    '',
    '| stage | 次數 | 花費（US$） | 占比 |',
    '|---|---|---|---|',
    ...s.stages.map(st => `| ${st.stage} | ${st.calls} | ${usd(st.costUsd)} | ${pct(st.costUsd, stageTotal)} |`),
  ]
}

export interface RunMetricsParams {
  /** distill 的 run 目錄，內含 llm-usage.json 與 run-log.jsonl */
  runDir: string
  /** 已填決定欄的項目總表 */
  itemsPath: string
}

export async function runMetrics(p: RunMetricsParams): Promise<{ report: string, exitCode: number }> {
  const items = parseReviewTable(await readFile(resolve(p.itemsPath), 'utf8'))
  const usage = JSON.parse(await readFile(resolve(p.runDir, 'llm-usage.json'), 'utf8')) as unknown
  // run-log.jsonl 只有 YouTube 來源的 deep pipeline 會寫；只跑 skill、本機檔的 run 沒有這個檔，集數算 0。
  const runLog = await readFile(resolve(p.runDir, 'run-log.jsonl'), 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT')
      return ''
    throw err
  })
  const adoption = summarizeAdoption(items)
  const spend = summarizeSpend(usage, runLog)
  const decided = adoption.undecided.length === 0
  const report = [
    `# 衡量數字：${basename(resolve(p.runDir))}`,
    '',
    ...renderAdoption(adoption),
    '',
    ...renderSpend(spend, decided ? adoption.total.adopted : null),
    '',
  ].join('\n')
  return { report, exitCode: decided ? 0 : 1 }
}
