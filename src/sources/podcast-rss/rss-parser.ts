/**
 * Podcast RSS 2.0 的最小解析：只讀頻道標題與每個 item 的 title、guid、pubDate、link、
 * itunes:duration、enclosure。Node 沒有內建 XML parser，這幾個欄位用 regex 讀就夠，不引入套件。
 */

export interface PodcastEpisode {
  episodeId: string
  title: string
  /** null＝feed 沒給或讀不懂。 */
  publishedAt: string | null
  enclosureUrl: string
  enclosureType: string
  enclosureBytes: number | null
  durationSec: number | null
  pageUrl: string | null
}

export interface PodcastFeed {
  title: string
  episodes: PodcastEpisode[]
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }

function decodeText(raw: string): string {
  const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/)
  if (cdata)
    return (cdata[1] ?? '').trim()
  return raw.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X'))
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    if (name.startsWith('#'))
      return String.fromCodePoint(Number.parseInt(name.slice(1), 10))
    return ENTITIES[name] ?? whole
  }).trim()
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function tagText(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<${escapeRe(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRe(tag)}>`))
  if (!m)
    return null
  const text = decodeText(m[1] ?? '')
  return text === '' ? null : text
}

function attr(tagXml: string, name: string): string | null {
  const m = tagXml.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))
  if (!m)
    return null
  return decodeText(m[1] ?? m[2] ?? '')
}

export function parseDuration(raw: string | null): number | null {
  const s = (raw ?? '').trim()
  if (!/^\d+(?::\d+){0,2}(?:\.\d+)?$/.test(s))
    return null
  return s.split(':').reduce((sec, part) => sec * 60 + Math.floor(Number(part)), 0)
}

function toIso(raw: string | null): string | null {
  if (!raw)
    return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function parseItem(item: string): PodcastEpisode | null {
  const enclosure = item.match(/<enclosure\b[^>]*>/)?.[0]
  const url = enclosure ? attr(enclosure, 'url') : null
  if (!enclosure || !url)
    return null
  const bytes = Number(attr(enclosure, 'length'))
  return {
    episodeId: tagText(item, 'guid') ?? url,
    title: tagText(item, 'title') ?? url,
    publishedAt: toIso(tagText(item, 'pubDate')),
    enclosureUrl: url,
    enclosureType: attr(enclosure, 'type') ?? 'audio/mpeg',
    enclosureBytes: Number.isInteger(bytes) && bytes > 0 ? bytes : null,
    durationSec: parseDuration(tagText(item, 'itunes:duration')),
    pageUrl: tagText(item, 'link'),
  }
}

export function parseRssXml(xml: string): PodcastFeed {
  const channel = xml.match(/<channel\b[^>]*>([\s\S]*)<\/channel>/)?.[1]
  if (!/<rss\b/.test(xml) || channel === undefined)
    throw new Error('不是 RSS feed：找不到 <rss> 或 <channel>')
  const items = [...channel.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)].map(m => m[1] ?? '')
  const episodes = items
    .map(parseItem)
    .filter((e): e is PodcastEpisode => e !== null)
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
  const head = channel.replace(/<item\b[\s\S]*?<\/item>/g, '')
  return { title: tagText(head, 'title') ?? '', episodes }
}
