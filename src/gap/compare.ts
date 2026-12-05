import type { TranscriptInput } from '../pipeline/deep-pipeline.js'
import type { ReportAspect } from './report-aspects.js'
import { z } from 'zod'
import { callStructured } from '../llm.js'
import { formatTimestamp } from '../sources/yt-transcript/transcript-fetcher.js'
import { complianceClause, squash, withOutputRetries } from './stage.js'

export const COMPARE_MAX_ATTEMPTS = 2
/** 同時比對幾支影片。 */
export const COMPARE_CONCURRENCY = 3
const TIMEOUT_MS = 180_000
// 模型給的秒數常落在講到那句話的前後一段；窗口外才算出處對不上。
const QUOTE_WINDOW_BEFORE_SEC = 30
const QUOTE_WINDOW_AFTER_SEC = 90

const Response = z.object({
  gaps: z.array(z.object({
    aspect: z.string(),
    kind: z.enum(['missing', 'opposite']),
    programClaim: z.string(),
    programQuote: z.string(),
    startSec: z.number().int(),
    reportAspectId: z.string().nullable(),
  })),
})

export interface Gap {
  episodeId: string
  aspect: string
  kind: 'missing' | 'opposite'
  programClaim: string
  programQuote: string
  startSec: number
  reportAspectId: string | null
}

export interface DroppedGap {
  episodeId: string
  aspect: string
  programQuote: string
  startSec: number
  reason: string
}

function systemPrompt(forbiddenPhrases: readonly string[]): string {
  return `你是財經節目與報告的比對員。收到兩份東西：
1. 一份台股開盤前報告拆出的面向清單（每個面向有 id、名稱、報告說法與原文片段）
2. 同一天一集財經節目的逐字稿，每行開頭是 [分:秒] 時間戳

找出節目有分析、報告卻有落差的面向，只列兩種：
- missing：節目分析了某個面向，報告的面向清單裡沒有它；reportAspectId 填 null
- opposite：兩邊都講了同一面向，但方向或結論相反；reportAspectId 填報告面向的 id

每條給：
- aspect：面向名稱，10 字內
- programClaim：節目的說法與理由，一到兩句
- programQuote：節目原話，逐字照抄逐字稿，30 字內，不改字、不補字
- startSec：programQuote 出現那一行的時間戳換成秒數

不列業配、閒聊、觀眾互動與個股推薦；兩邊只是用詞不同、方向一致的不算落差。最多 15 條，沒有落差就回空陣列。

${complianceClause(forbiddenPhrases)}`
}

function userPrompt(aspects: readonly ReportAspect[], program: TranscriptInput): string {
  const list = aspects.map(a => `- ${a.id}｜${a.aspect}｜${a.stance}｜原文：「${a.quote}」`).join('\n')
  return `## 報告面向\n\n${list}\n\n## 節目逐字稿：${program.title}\n\n${program.transcriptText}`
}

interface CaptionLine { sec: number, text: string }

// 字幕段的文字本身可能帶換行（transcript-fetcher 只 trim），沒有時間戳的行屬於上一段。
function captionLines(transcript: string): CaptionLine[] {
  const lines: CaptionLine[] = []
  for (const line of transcript.split('\n')) {
    const m = line.match(/^\[(?:(\d+):)?(\d+):(\d+)\]\s?(.*)$/)
    const last = lines.at(-1)
    if (m)
      lines.push({ sec: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), text: m[4] ?? '' })
    else if (last)
      last.text += line
  }
  return lines
}

function rejectReason(g: z.infer<typeof Response>['gaps'][number], aspects: readonly ReportAspect[], lines: readonly CaptionLine[], durationSec: number): string | null {
  // durationSec 是最後一段字幕的起點，不是影片結尾，所以給一個窗口的寬限。
  if (g.startSec < 0 || g.startSec > durationSec + QUOTE_WINDOW_AFTER_SEC)
    return `秒數 ${g.startSec} 超過片長 ${durationSec} 加 ${QUOTE_WINDOW_AFTER_SEC} 秒`
  if (g.kind === 'opposite' && !aspects.some(a => a.id === g.reportAspectId))
    return `方向相反卻對不到報告面向 ${g.reportAspectId ?? 'null'}`
  const from = Math.max(0, g.startSec - QUOTE_WINDOW_BEFORE_SEC)
  const to = g.startSec + QUOTE_WINDOW_AFTER_SEC
  const windowText = squash(lines.filter(l => l.sec >= from && l.sec <= to).map(l => l.text).join(''))
  const quote = squash(g.programQuote)
  if (quote === '' || !windowText.includes(quote))
    return `原話不在 ${formatTimestamp(from)}–${formatTimestamp(to)} 的字幕裡`
  return null
}

export async function compareProgram(aspects: readonly ReportAspect[], program: TranscriptInput, forbiddenPhrases: readonly string[]): Promise<{ gaps: Gap[], dropped: DroppedGap[] }> {
  const lines = captionLines(program.transcriptText)
  const raw = await withOutputRetries(COMPARE_MAX_ATTEMPTS, () => callStructured({
    stage: 'compare',
    system: systemPrompt(forbiddenPhrases),
    user: userPrompt(aspects, program),
    schema: Response,
    timeoutMs: TIMEOUT_MS,
  }))
  const gaps: Gap[] = []
  const dropped: DroppedGap[] = []
  for (const g of raw.gaps) {
    const reason = rejectReason(g, aspects, lines, program.durationSec)
    if (reason) {
      dropped.push({ episodeId: program.episodeId, aspect: g.aspect, programQuote: g.programQuote, startSec: g.startSec, reason })
      continue
    }
    gaps.push({ ...g, reportAspectId: g.kind === 'opposite' ? g.reportAspectId : null, episodeId: program.episodeId })
  }
  return { gaps, dropped }
}
