import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderItemsTable } from '../compiler/items.js'
import { parseReviewTable, runMetrics, summarizeAdoption, summarizeSpend } from './metrics.js'

const here = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = resolve(here, '../__fixtures__/metrics/run')
const DECIDED = resolve(here, '../__fixtures__/metrics/items-decided.md')
const UNDECIDED = resolve(here, '../__fixtures__/metrics/items-undecided.md')
const decidedTable = readFileSync(DECIDED, 'utf8')
const CLI = resolve(here, '../cli/prompt-research-metrics.ts')

function blankDecision(table: string, id: string): string {
  return table.replace(new RegExp(`(\\[${id}\\][^\\n]*\\| )[^|\\n]+( \\|)$`, 'm'), '$1$2')
}

function runCli(args: string[]): { status: number, stdout: string, stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, ['--import', 'tsx', CLI, ...args], { encoding: 'utf8', stdio: 'pipe' })
    return { status: 0, stdout, stderr: '' }
  }
  catch (err) {
    const e = err as { status: number, stdout: string, stderr: string }
    return { status: e.status, stdout: e.stdout, stderr: e.stderr }
  }
}

const fiveKindTable = `${decidedTable.trimEnd()}
| [M01](items/M01.md) | 方法 | 列對立假說 | adhoc-youtube | analyst-tier1 | 採用 |
| [M02](items/M02.md) | 方法 | 歷史附反例 | adhoc-youtube | analyst-tier1 | 不採用 |
| [J01](items/J01.md) | 軌跡 | E1-T1 美元與流動性 | adhoc-youtube | analyst-tier1 | 改寫後採用 |
`

describe('parseReviewTable', () => {
  it('每列取出編號、類型、決定與檔案行號；跳脫的 | 不切欄', () => {
    const rows = parseReviewTable(decidedTable)
    expect(rows.map(r => [r.id, r.kind, r.decision, r.line])).toEqual([
      ['F01', 'frame', '採用', 9],
      ['F02', 'frame', '改寫後採用', 10],
      ['F03', 'frame', '不採用', 11],
      ['T01', 'term', '採用', 12],
      ['T02', 'term', '不採用', 13],
      ['R01', 'redFlag', '不採用', 14],
    ])
  })

  it('決定欄留空時 decision 為 null', () => {
    const rows = parseReviewTable(blankDecision(decidedTable, 'T02'))
    expect(rows.find(r => r.id === 'T02')?.decision).toBeNull()
  })

  it('決定欄不是三個合法值時丟錯並指出行號與編號', () => {
    const bad = decidedTable.replace('| 歷史循環類比 | adhoc-youtube | analyst-tier1 | 不採用 |', '| 歷史循環類比 | adhoc-youtube | analyst-tier1 | 待定 |')
    expect(() => parseReviewTable(bad)).toThrow(/第 11 行（F03）.*「待定」/)
  })

  it('類型欄不認得時丟錯並指出行號，訊息列出五種類型', () => {
    const bad = decidedTable.replace('| 用詞 | 風險貼水 |', '| 術語 | 風險貼水 |')
    expect(() => parseReviewTable(bad)).toThrow(/第 12 行（T01）.*「術語」不是框架／用詞／紅線／方法／軌跡/)
  })

  it('認得方法與軌跡兩種類型', () => {
    const rows = parseReviewTable(fiveKindTable)
    expect(rows.slice(-3).map(r => [r.id, r.kind, r.decision])).toEqual([['M01', 'method', '採用'], ['M02', 'method', '不採用'], ['J01', 'trajectory', '改寫後採用']])
  })

  it('compile 沒有產出項目時的總表當成 0 項', () => {
    expect(parseReviewTable(renderItemsTable([]))).toEqual([])
  })

  it('找不到含編號、類型、決定欄的表頭時丟錯', () => {
    expect(() => parseReviewTable('# 空的\n\n沒有表格\n')).toThrow(/表頭/)
  })
})

describe('summarizeAdoption', () => {
  it('採用與改寫後採用算採用，三類分開並給合計', () => {
    expect(summarizeAdoption(parseReviewTable(decidedTable))).toEqual({
      undecided: [],
      byKind: {
        frame: { adopted: 2, total: 3 },
        term: { adopted: 1, total: 2 },
        redFlag: { adopted: 0, total: 1 },
        method: { adopted: 0, total: 0 },
        trajectory: { adopted: 0, total: 0 },
      },
      total: { adopted: 3, total: 6 },
    })
  })

  it('方法與軌跡各自計數並計入合計', () => {
    const a = summarizeAdoption(parseReviewTable(fiveKindTable))
    expect(a.byKind.method).toEqual({ adopted: 1, total: 2 })
    expect(a.byKind.trajectory).toEqual({ adopted: 1, total: 1 })
    expect(a.total).toEqual({ adopted: 5, total: 9 })
  })

  it('有未決定的項目時列出編號', () => {
    const table = blankDecision(blankDecision(decidedTable, 'F03'), 'R01')
    expect(summarizeAdoption(parseReviewTable(table)).undecided).toEqual(['F03', 'R01'])
  })
})

describe('summarizeSpend', () => {
  it('總花費、呼叫數、token、集數與各 stage 次數與花費', () => {
    const usage = JSON.parse(readFileSync(resolve(RUN_DIR, 'llm-usage.json'), 'utf8')) as unknown
    const runLog = readFileSync(resolve(RUN_DIR, 'run-log.jsonl'), 'utf8')
    const spend = summarizeSpend(usage, runLog)
    expect(spend).toMatchObject({ totalCostUsd: 0.1, calls: 6, inputTokens: 10500, outputTokens: 2500, episodes: 2 })
    expect(spend.stages.map(s => [s.stage, s.calls, Number(s.costUsd.toFixed(4))])).toEqual([
      ['segmenter', 2, 0.02],
      ['lens:events', 2, 0.04],
      ['consolidator', 1, 0.03],
      ['distill', 1, 0.01],
    ])
  })

  it('新流程的 run 以 trajectory.done 算集數，其他事件不算', () => {
    const runLog = ['trajectory.done', 'trajectory.done', 'trajectory.done', 'methods.done', 'retry'].map(event => JSON.stringify({ event })).join('\n')
    expect(summarizeSpend({ totalCostUsd: 0, calls: [] }, runLog).episodes).toBe(3)
  })

  it('run-log.jsonl 有壞掉的行時丟錯並指出行號', () => {
    const usage = { totalCostUsd: 0, calls: [] }
    expect(() => summarizeSpend(usage, '{"event":"segmenter.done"}\n{"event":')).toThrow(/run-log.jsonl 第 2 行/)
  })

  it('llm-usage.json 格式不符時丟錯', () => {
    expect(() => summarizeSpend({ calls: [] }, '')).toThrow()
  })
})

describe('runMetrics', () => {
  it('決定欄填滿時輸出與手算相同的採用率、每集花費、每個採用項目花費與 stage 占比', async () => {
    const { report, exitCode } = await runMetrics({ runDir: RUN_DIR, itemsPath: DECIDED })
    expect(exitCode).toBe(0)
    expect(report).toContain([
      '| 類別 | 採用 | 總數 | 採用率 |',
      '|---|---|---|---|',
      '| 框架 | 2 | 3 | 67% |',
      '| 用詞 | 1 | 2 | 50% |',
      '| 紅線 | 0 | 1 | 0% |',
      '| 合計 | 3 | 6 | 50% |',
    ].join('\n'))
    expect(report).toContain('- 總花費：US$0.1000（6 次呼叫，input 10,500 tokens、output 2,500 tokens）')
    expect(report).toContain('- 集數：2')
    expect(report).toContain('- 每集花費：US$0.0500')
    expect(report).toContain('- 每個採用項目花費：US$0.0333（3 項）')
    expect(report).toContain([
      '| stage | 次數 | 花費（US$） | 占比 |',
      '|---|---|---|---|',
      '| segmenter | 2 | 0.0200 | 20% |',
      '| lens:events | 2 | 0.0400 | 40% |',
      '| consolidator | 1 | 0.0300 | 30% |',
      '| distill | 1 | 0.0100 | 10% |',
    ].join('\n'))
  })

  it('總表有方法與軌跡時採用率多列這兩類', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metrics-five-'))
    try {
      const itemsPath = join(dir, 'items.md')
      writeFileSync(itemsPath, fiveKindTable, 'utf8')
      const { report } = await runMetrics({ runDir: RUN_DIR, itemsPath })
      expect(report).toContain([
        '| 紅線 | 0 | 1 | 0% |',
        '| 方法 | 1 | 2 | 50% |',
        '| 軌跡 | 1 | 1 | 100% |',
        '| 合計 | 5 | 9 | 56% |',
      ].join('\n'))
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('有未決定的項目時只列編號、不輸出採用率，結束碼非 0', async () => {
    const { report, exitCode } = await runMetrics({ runDir: RUN_DIR, itemsPath: UNDECIDED })
    expect(exitCode).not.toBe(0)
    expect(report).toContain('未決定：F03、T02')
    expect(report).not.toContain('採用率')
    expect(report).not.toContain('每個採用項目花費')
  })
})

describe('runMetrics 的邊界情況', () => {
  it('沒有 run-log.jsonl（只有 skill、本機檔來源）時集數為 0，每集花費印 —', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metrics-no-log-'))
    try {
      copyFileSync(join(RUN_DIR, 'llm-usage.json'), join(dir, 'llm-usage.json'))
      const { report, exitCode } = await runMetrics({ runDir: dir, itemsPath: DECIDED })
      expect(exitCode).toBe(0)
      expect(report).toContain('- 集數：0')
      expect(report).toContain('- 每集花費：—')
      expect(report).toContain('| 合計 | 3 | 6 | 50% |')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('compile 沒有產出項目時仍印花費，採用率印 —，以 0 結束', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metrics-empty-'))
    try {
      const itemsPath = join(dir, 'items.md')
      writeFileSync(itemsPath, renderItemsTable([]))
      const { report, exitCode } = await runMetrics({ runDir: RUN_DIR, itemsPath })
      expect(exitCode).toBe(0)
      expect(report).toContain('| 合計 | 0 | 0 | — |')
      expect(report).toContain('- 每個採用項目花費：—（0 項）')
      expect(report).toContain('- 總花費：US$0.1000')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('pnpm metrics CLI', () => {
  it('決定欄填滿時印出報告並以 0 結束', () => {
    const r = runCli(['--run', RUN_DIR, '--items', DECIDED])
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('| 合計 | 3 | 6 | 50% |')
  })

  it('有未決定的項目時印出編號、不印採用率，以非 0 結束', () => {
    const r = runCli(['--run', RUN_DIR, '--items', UNDECIDED])
    expect(r.status).not.toBe(0)
    expect(r.stdout).toContain('未決定：F03、T02')
    expect(r.stdout).not.toContain('採用率')
  })

  it('非法決定值以非 0 結束，stderr 指出行號', () => {
    const r = runCli(['--run', RUN_DIR, '--items', resolve(here, '../__fixtures__/metrics/items-invalid.md')])
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('第 10 行（F02）')
  })

  it('缺參數時印用法並以 2 結束', () => {
    const r = runCli(['--run', RUN_DIR])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('用法')
  })
})
