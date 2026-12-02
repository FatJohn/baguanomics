export interface VideoRef {
  videoId: string
  title: string
  url: string
  /** null＝直播頁沒有認得出的發布時間文字。 */
  publishedAt: string | null
  durationSec: number
}

export interface SelectionFlags {
  count?: number | 'all'
  range?: [number, number]
  videoIds?: string[]
}

const DEFAULT_COUNT = 7

export function parseStreamsHtml(html: string): VideoRef[] {
  const match = html.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]+?\});/)
  if (!match || !match[1])
    return []

  let data: unknown

  try {
    data = JSON.parse(match[1])
  }
  catch {
    return []
  }

  // 整頁共用同一個「現在」：每支各取一次的話，時鐘跳動會讓同樣「1 年前」的影片排序顛倒。
  const now = new Date()
  const videos: VideoRef[] = []
  walk(data, videos, now)
  return videos
}

function walk(node: unknown, out: VideoRef[], now: Date): void {
  if (node === null || typeof node !== 'object')
    return

  if (Array.isArray(node)) {
    for (const item of node) walk(item, out, now)
    return
  }

  const obj = node as Record<string, unknown>

  // 新結構（2026 中起）：YouTube 以 lockupViewModel 取代 videoRenderer
  if (isObject(obj.lockupViewModel)) {
    const video = parseLockupViewModel(obj.lockupViewModel, now)
    if (video)
      out.push(video)
  }
  // 舊結構 fallback：videoRenderer（向後相容、保留舊 fixture 可解）
  else if (isObject(obj.videoRenderer)) {
    const video = obj.videoRenderer
    const videoId = typeof video.videoId === 'string' ? video.videoId : null
    const title = extractText(video.title)
    const duration = parseDuration(extractText(video.lengthText))
    const publishedText = extractText(video.publishedTimeText)

    if (videoId && title) {
      out.push({
        videoId,
        title,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        publishedAt: estimatePublishedAt(publishedText, now),
        durationSec: duration,
      })
    }
  }

  for (const key of Object.keys(obj)) {
    walk(obj[key], out, now)
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseLockupViewModel(lockup: Record<string, unknown>, now: Date): VideoRef | null {
  // 只收影片型 lockup（排除 playlist / channel 等其他 contentType）
  if (lockup.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO')
    return null

  const videoId = typeof lockup.contentId === 'string' ? lockup.contentId : null
  if (!videoId)
    return null

  const title = extractLockupTitle(lockup.metadata)
  if (!title)
    return null

  return {
    videoId,
    title,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    publishedAt: estimatePublishedAt(extractLockupPublishedText(lockup.metadata), now),
    durationSec: parseDuration(extractLockupDuration(lockup.contentImage)),
  }
}

function extractLockupTitle(metadata: unknown): string {
  if (!isObject(metadata))
    return ''
  const meta = metadata.lockupMetadataViewModel
  if (!isObject(meta) || !isObject(meta.title))
    return ''
  return typeof meta.title.content === 'string' ? meta.title.content : ''
}

function extractLockupPublishedText(metadata: unknown): string {
  if (!isObject(metadata))
    return ''
  const meta = metadata.lockupMetadataViewModel
  if (!isObject(meta) || !isObject(meta.metadata))
    return ''
  const cmv = meta.metadata.contentMetadataViewModel
  if (!isObject(cmv) || !Array.isArray(cmv.metadataRows))
    return ''

  for (const row of cmv.metadataRows) {
    if (!isObject(row) || !Array.isArray(row.metadataParts))
      continue
    for (const part of row.metadataParts) {
      if (!isObject(part) || !isObject(part.text))
        continue
      const content = typeof part.text.content === 'string' ? part.text.content : ''
      // 觀看次數那欄沒有時間關鍵字、只取含「前 / ago」的那欄
      if (/前|ago/.test(content))
        return content
    }
  }
  return ''
}

function extractLockupDuration(contentImage: unknown): string {
  if (!isObject(contentImage))
    return ''
  const tvm = contentImage.thumbnailViewModel
  if (!isObject(tvm) || !Array.isArray(tvm.overlays))
    return ''

  for (const overlay of tvm.overlays) {
    if (!isObject(overlay))
      continue
    const bottom = overlay.thumbnailBottomOverlayViewModel
    if (!isObject(bottom) || !Array.isArray(bottom.badges))
      continue
    for (const badge of bottom.badges) {
      if (!isObject(badge))
        continue
      const bvm = badge.thumbnailBadgeViewModel
      if (isObject(bvm) && typeof bvm.text === 'string')
        return bvm.text
    }
  }
  return ''
}

function extractText(value: unknown): string {
  if (typeof value === 'string')
    return value

  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>

    if (typeof obj.simpleText === 'string')
      return obj.simpleText

    if (Array.isArray(obj.runs)) {
      return (obj.runs as Array<{ text?: string }>)
        .map(run => run.text ?? '')
        .join('')
    }
  }

  return ''
}

function parseDuration(text: string): number {
  const parts = text.split(':').map(part => Number.parseInt(part, 10))
  if (parts.some(Number.isNaN))
    return 0

  if (parts.length === 3)
    // eslint-disable-next-line ts/no-non-null-assertion -- length === 3 guarantees indices 0,1,2 exist
    return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
  if (parts.length === 2)
    // eslint-disable-next-line ts/no-non-null-assertion -- length === 2 guarantees indices 0,1 exist
    return parts[0]! * 60 + parts[1]!

  return 0
}

// 3/31 往回一個月直接 setUTCMonth 會變 2/31、溢位成 3/3，所以日子夾到目標月的最後一天。
function subtractMonths(d: Date, months: number): void {
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - months)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, lastDay))
}

const RELATIVE_UNITS: ReadonlyArray<[RegExp, (d: Date, n: number) => void]> = [
  [/(\d+)\s*(?:second|秒)/, (d, n) => d.setUTCSeconds(d.getUTCSeconds() - n)],
  [/(\d+)\s*(?:minute|分鐘)/, (d, n) => d.setUTCMinutes(d.getUTCMinutes() - n)],
  [/(\d+)\s*(?:hour|小時)/, (d, n) => d.setUTCHours(d.getUTCHours() - n)],
  [/(\d+)\s*(?:day|天)/, (d, n) => d.setUTCDate(d.getUTCDate() - n)],
  [/(\d+)\s*(?:week|週)/, (d, n) => d.setUTCDate(d.getUTCDate() - 7 * n)],
  [/(\d+)\s*(?:month|個月)/, (d, n) => subtractMonths(d, n)],
  [/(\d+)\s*(?:year|年)/, (d, n) => subtractMonths(d, 12 * n)],
]

// 直播頁只給「3 天前」這類相對文字（中英都有）；認不出就回 null，不拿執行當下冒充發布時間。
function estimatePublishedAt(text: string, now: Date): string | null {
  for (const [pattern, subtract] of RELATIVE_UNITS) {
    const n = text.match(pattern)?.[1]
    if (n === undefined)
      continue
    const date = new Date(now)
    subtract(date, Number.parseInt(n, 10))
    return date.toISOString()
  }
  return null
}

export function applySelectionFlags(
  videos: readonly VideoRef[],
  flags: SelectionFlags,
): VideoRef[] {
  // 發布時間不明的排最後；同一個時間（例如都是「1 年前」）保留直播頁原本的順序。
  const sorted = [...videos].sort((a, b) =>
    (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''),
  )

  if (flags.videoIds && flags.videoIds.length > 0) {
    const ids = new Set(flags.videoIds)
    return sorted.filter(video => ids.has(video.videoId))
  }

  if (flags.range) {
    const [start, end] = flags.range
    return sorted.slice(start, end + 1)
  }

  const count = flags.count ?? DEFAULT_COUNT
  if (count === 'all')
    return sorted

  return sorted.slice(0, count)
}

export async function fetchStreamsPage(playlistUrl: string): Promise<string> {
  const response = await fetch(playlistUrl, {
    headers: {
      'user-agent': 'Mozilla/5.0 suanomics/1.0',
      'accept-language': 'zh-TW',
    },
  })

  if (!response.ok) {
    throw new Error(`YT streams page HTTP ${response.status}`)
  }

  return response.text()
}
