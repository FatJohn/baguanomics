import type { FrameSource } from './types.js'

function clock(totalSec: number): string {
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = String(totalSec % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

// 影片出處要能點了直接跳到那一段，所以網址帶 t 參數；本機路徑不是 URL，原樣輸出。
function link(source: FrameSource): string {
  if (source.startSec === undefined || !URL.canParse(source.url))
    return source.url
  const url = new URL(source.url)
  url.searchParams.set('t', `${source.startSec}s`)
  return url.toString()
}

export function formatFrameSources(sources: readonly FrameSource[]): string {
  return sources.map((s) => {
    const span = s.startSec !== undefined && s.endSec !== undefined ? `（${clock(s.startSec)}–${clock(s.endSec)}）` : ''
    return `${link(s)}${span}`
  }).join('、')
}
