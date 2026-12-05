import type { TranscriptInput } from '../pipeline/deep-pipeline.js'
import type { DroppedGap, Gap } from './compare.js'
import type { DroppedAspect, ReportAspect } from './report-aspects.js'
import type { Report } from './report-page.js'
import { formatTimestamp } from '../sources/yt-transcript/transcript-fetcher.js'

export interface GapListInput {
  report: Report
  programs: readonly TranscriptInput[]
  aspects: readonly ReportAspect[]
  gaps: readonly Gap[]
  droppedGaps: readonly DroppedGap[]
  droppedAspects: readonly DroppedAspect[]
}

const KIND_LABEL: Record<Gap['kind'], string> = { missing: '報告沒提到', opposite: '方向相反' }

function linkText(s: string): string {
  return s.replace(/[[\]]/g, m => `\\${m}`)
}

export function timestampUrl(videoId: string, sec: number): string {
  return `https://www.youtube.com/watch?v=${videoId}&t=${sec}s`
}

function gapBlock(n: number, g: Gap, input: GapListInput): string {
  const program = input.programs.find(p => p.episodeId === g.episodeId)
  const aspect = input.aspects.find(a => a.id === g.reportAspectId)
  const reportLine = aspect ? `${aspect.stance}；原文「${aspect.quote}」` : '沒提到'
  return [
    `## ${n}. ${g.aspect}（${KIND_LABEL[g.kind]}）`,
    '',
    `- 節目：${g.programClaim}`,
    `- 節目原話：「${g.programQuote}」，[${linkText(program?.title ?? g.episodeId)} ${formatTimestamp(g.startSec)}](${timestampUrl(g.episodeId, g.startSec)})`,
    `- 報告：${reportLine}`,
  ].join('\n')
}

export function renderGapList(input: GapListInput): string {
  const missing = input.gaps.filter(g => g.kind === 'missing').length
  const head = [
    `# 缺口對照：${input.report.date} 報告`,
    '',
    `報告：[${input.report.title}](${input.report.url})`,
    '',
    '節目：',
    ...input.programs.map(p => `- [${linkText(p.title)}](${p.url})`),
    '',
    input.gaps.length === 0
      ? '沒有找到落差。'
      : `${input.gaps.length} 條落差（報告沒提到 ${missing}、方向相反 ${input.gaps.length - missing}）。落差的成因（prompt、市場資料或語料）由人判斷。`,
  ]
  const blocks = input.gaps.map((g, i) => gapBlock(i + 1, g, input))
  const dropped = input.droppedGaps.length + input.droppedAspects.length === 0
    ? []
    : [
        `## 丟掉的項目`,
        '',
        `比對時丟掉 ${input.droppedGaps.length} 條出處對不上的落差、${input.droppedAspects.length} 個原文對不上的報告面向；清單不含它們。`,
        '',
        ...input.droppedGaps.map(d => `- ${d.aspect}：${d.reason}（${d.episodeId} ${formatTimestamp(d.startSec)}）`),
        ...input.droppedAspects.map(d => `- 報告面向 ${d.aspect}：${d.reason}`),
      ]
  return `${[head.join('\n'), ...blocks, ...(dropped.length > 0 ? [dropped.join('\n')] : [])].join('\n\n')}\n`
}
