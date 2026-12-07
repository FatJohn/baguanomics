// 模型給的秒數常落在講到那句話的前後一段；窗口外才算出處對不上。
export const QUOTE_WINDOW_BEFORE_SEC = 30
export const QUOTE_WINDOW_AFTER_SEC = 90

export interface CaptionLine { sec: number, text: string }

// 字幕段的文字本身可能帶換行（transcript-fetcher 只 trim），沒有時間戳的行屬於上一段。
export function captionLines(transcript: string): CaptionLine[] {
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

/** sec 前後窗口內的字幕接成一段，供比對引句。 */
export function quoteWindow(lines: readonly CaptionLine[], sec: number): { from: number, to: number, text: string } {
  const from = Math.max(0, sec - QUOTE_WINDOW_BEFORE_SEC)
  const to = sec + QUOTE_WINDOW_AFTER_SEC
  return { from, to, text: lines.filter(l => l.sec >= from && l.sec <= to).map(l => l.text).join('') }
}
