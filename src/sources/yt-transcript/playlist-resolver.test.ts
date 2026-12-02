import type { VideoRef } from './playlist-resolver.js'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applySelectionFlags,
  parseStreamsHtml,

} from './playlist-resolver.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const fixtureHtml = readFileSync(
  join(__dirname, '__fixtures__/yt-streams-sample.html'),
  'utf8',
)
const lockupFixtureHtml = readFileSync(
  join(__dirname, '__fixtures__/streams-lockup-2026.html'),
  'utf8',
)
// 頁面順序刻意打亂；relUnknown 沒有發布時間文字
const relativeFixtureHtml = readFileSync(
  join(__dirname, '__fixtures__/streams-relative-dates.html'),
  'utf8',
)
const RELATIVE_NEWEST_FIRST = ['relHour5', 'relDay1En', 'relDay3', 'relWeek2', 'relWeeks3En', 'relMonth1En', 'relMonth3', 'relYear1', 'relYears2En', 'relUnknown']

describe('parseStreamsHtml', () => {
  it('shouldExtractVideoListFromYouTubeStreamsPage', () => {
    const videos = parseStreamsHtml(fixtureHtml)
    expect(videos.length).toBeGreaterThan(0)
    expect(videos[0]).toMatchObject({
      videoId: expect.any(String),
      title: expect.any(String),
      url: expect.stringMatching(/^https:\/\/www\.youtube\.com\/watch\?v=/),
    })
  })

  it('shouldParseLockupViewModelStreamsPage', () => {
    // YouTube 改用 lockupViewModel 取代 videoRenderer（2026 中）
    const videos = parseStreamsHtml(lockupFixtureHtml)
    expect(videos.length).toBeGreaterThanOrEqual(2)

    const [first] = videos
    if (!first)
      throw new Error('expected at least one parsed video')
    expect(first).toMatchObject({
      videoId: 'lockupVid01',
      url: 'https://www.youtube.com/watch?v=lockupVid01',
    })
    // title 含日期樣式可供 matcher 用
    expect(first.title).toMatch(/2026\/\d{1,2}\/\d{1,2}/)
    expect(first.durationSec).toBe(32 * 60 + 29)
    // publishedAt 形狀正確（ISO 8601）
    expect(first.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(Number.isNaN(Date.parse(first.publishedAt ?? ''))).toBe(false)
  })

  it('shouldReturnEmptyArrayForInvalidHtml', () => {
    expect(parseStreamsHtml('<html>no yt data here</html>')).toEqual([])
  })
})

describe('發布時間：直播頁的相對時間文字', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T12:00:00.000Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('週、月、年前與英文寫法排在 3 天前之後，判不出的排最後', () => {
    const out = applySelectionFlags(parseStreamsHtml(relativeFixtureHtml), { count: 'all' })
    expect(out.map(v => v.videoId)).toEqual(RELATIVE_NEWEST_FIRST)
  })

  it('--count N 選到清單裡發布最新的 N 集', () => {
    const out = applySelectionFlags(parseStreamsHtml(relativeFixtureHtml), { count: 4 })
    expect(out.map(v => v.videoId)).toEqual(['relHour5', 'relDay1En', 'relDay3', 'relWeek2'])
  })

  it('相對時間換算成日期', () => {
    const byId = new Map(parseStreamsHtml(relativeFixtureHtml).map(v => [v.videoId, v.publishedAt]))
    expect(byId.get('relWeek2')).toBe('2026-11-18T12:00:00.000Z')
    expect(byId.get('relMonth3')).toBe('2026-09-02T12:00:00.000Z')
    expect(byId.get('relYear1')).toBe('2025-12-02T12:00:00.000Z')
    expect(byId.get('relYears2En')).toBe('2024-12-02T12:00:00.000Z')
  })

  it('判不出發布時間時是 null，不填執行當下的時間', () => {
    const unknown = parseStreamsHtml(relativeFixtureHtml).find(v => v.videoId === 'relUnknown')
    expect(unknown?.publishedAt).toBeNull()
  })
})

describe('applySelectionFlags', () => {
  const videos: VideoRef[] = Array.from({ length: 10 }, (_, i) => ({
    videoId: `vid${i}`,
    title: `Ep ${i}`,
    url: `https://www.youtube.com/watch?v=vid${i}`,
    publishedAt: new Date(
      `2026-04-${String(22 - i).padStart(2, '0')}T00:00:00Z`,
    ).toISOString(),
    durationSec: 3600,
  }))

  it('shouldReturnLatest7WhenNoFlagsGiven', () => {
    expect(applySelectionFlags(videos, {}).length).toBe(7)
  })

  it('shouldRespectCountFlag', () => {
    expect(applySelectionFlags(videos, { count: 3 }).length).toBe(3)
  })

  it('shouldReturnAllWhenCountAll', () => {
    expect(applySelectionFlags(videos, { count: 'all' }).length).toBe(10)
  })

  it('shouldRespectRangeFlag', () => {
    const out = applySelectionFlags(videos, { range: [2, 4] })
    expect(out.length).toBe(3)
    expect(out.map(v => v.videoId)).toEqual(['vid2', 'vid3', 'vid4'])
  })

  it('shouldFilterByVideoIdsWhenGiven', () => {
    const out = applySelectionFlags(videos, { videoIds: ['vid3', 'vid7'] })
    expect(out.length).toBe(2)
    expect(out.map(v => v.videoId).sort()).toEqual(['vid3', 'vid7'])
  })

  it('shouldPreserveOrderNewestToOldest', () => {
    const out = applySelectionFlags(videos, { count: 5 })
    for (let i = 1; i < out.length; i++) {
      // eslint-disable-next-line ts/no-non-null-assertion -- i and i-1 are within bounds (loop guards i < out.length)
      expect((out[i - 1]!.publishedAt ?? '') >= (out[i]!.publishedAt ?? '')).toBe(true)
    }
  })
})
