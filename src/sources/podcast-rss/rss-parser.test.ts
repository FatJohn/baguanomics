import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseDuration, parseRssXml } from './rss-parser.js'

const xml = readFileSync(new URL('./__fixtures__/sample-feed.xml', import.meta.url), 'utf8')

describe('parseRssXml', () => {
  const feed = parseRssXml(xml)

  it('讀頻道標題，沒有 enclosure 的 item 略過', () => {
    expect(feed.title).toBe('範例財經 Podcast')
    expect(feed.episodes.map(e => e.title)).not.toContain('沒有音檔的公告')
    expect(feed.episodes).toHaveLength(3)
  })

  it('依發布時間新到舊排序，發布時間讀不到的排最後並標 null', () => {
    expect(feed.episodes.map(e => e.episodeId)).toEqual(['ep-003', 'ep-001', 'https://example.com/ep-002.m4a'])
    expect(feed.episodes[0]?.publishedAt).toBe('2026-05-21T08:00:00.000Z')
    expect(feed.episodes[2]?.publishedAt).toBeNull()
  })

  it('解 CDATA 與 XML entity，屬性順序不影響 enclosure 解析', () => {
    expect(feed.episodes[0]).toEqual({
      episodeId: 'ep-003',
      title: '第三集：Q&A <特別篇>',
      publishedAt: '2026-05-21T08:00:00.000Z',
      enclosureUrl: 'https://cdn.example.com/ep-003.mp3?a=1&b=2',
      enclosureType: 'audio/mpeg',
      enclosureBytes: 123456,
      durationSec: 5025,
      pageUrl: null,
    })
    expect(feed.episodes[2]?.title).toBe('第二集 & 來賓')
  })

  it('沒給 guid 用音檔網址當集數 id，沒給長度與片長時標 null', () => {
    expect(feed.episodes[2]).toMatchObject({ enclosureBytes: null, durationSec: null, enclosureType: 'audio/x-m4a' })
    expect(feed.episodes[1]?.pageUrl).toBe('https://example.com/podcast/ep-001')
  })

  it('cDATA 夾在一般文字中間也解開，超出範圍的數字 entity 原樣保留', () => {
    const one = (title: string) => parseRssXml(`<rss><channel><item><title>${title}</title><enclosure url="https://x/a.mp3"/></item></channel></rss>`).episodes[0]?.title
    expect(one('EP12 <![CDATA[A&B]]> &amp; 談')).toBe('EP12 A&B & 談')
    expect(one('壞 &#99999999; 字')).toBe('壞 &#99999999; 字')
  })

  it('link 不是絕對網址時不當集數頁', () => {
    const feed = parseRssXml('<rss><channel><item><link>/ep/1</link><enclosure url="https://x/a.mp3"/></item></channel></rss>')
    expect(feed.episodes[0]?.pageUrl).toBeNull()
  })

  it('不是 RSS 時丟錯', () => {
    expect(() => parseRssXml('<html><body>hi</body></html>')).toThrow(/RSS/)
  })
})

describe('parseDuration', () => {
  it('支援秒數、mm:ss、hh:mm:ss，讀不懂回 null', () => {
    expect(parseDuration('3600')).toBe(3600)
    expect(parseDuration('45:30')).toBe(2730)
    expect(parseDuration('1:23:45')).toBe(5025)
    expect(parseDuration('1:23:45.5')).toBe(5025)
    expect(parseDuration('abc')).toBeNull()
    expect(parseDuration('')).toBeNull()
  })
})
