import type { FrameSource } from './types.js'

function clock(totalSec: number): string {
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = String(totalSec % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

// 影片出處要能點了直接跳到那一段，所以網址帶 t 參數；文字檔的檔名不是 URL，原樣輸出。
export function sourceLink(source: FrameSource): string {
  if (source.startSec === undefined || !URL.canParse(source.url))
    return source.url
  const url = new URL(source.url)
  url.searchParams.set('t', `${source.startSec}s`)
  return url.toString()
}

// 影片頁的 datePublished 帶 YouTube 的時區（例如 -08:00），取 UTC 日期會跟在台灣看到的發布日差一天，所以換成台灣日期。
// 台灣沒有日光節約，固定加 8 小時再切日期，不靠 ICU 的語系資料。
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000

function published(publishedAt: string | null | undefined): string | undefined {
  if (publishedAt === undefined)
    return undefined
  if (publishedAt === null)
    return '發布時間不明'
  return `${new Date(Date.parse(publishedAt) + TAIPEI_OFFSET_MS).toISOString().slice(0, 10)} 發布`
}

export function formatFrameSources(sources: readonly FrameSource[]): string {
  return sources.map((s) => {
    const parts = [
      s.startSec !== undefined && s.endSec !== undefined ? `${clock(s.startSec)}–${clock(s.endSec)}` : undefined,
      published(s.publishedAt),
    ].filter(p => p !== undefined)
    return parts.length > 0 ? `${sourceLink(s)}（${parts.join('，')}）` : sourceLink(s)
  }).join('、')
}
