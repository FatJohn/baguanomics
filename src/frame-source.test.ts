import { describe, expect, it } from 'vitest'
import { formatFrameSources } from './frame-source.js'

describe('formatFrameSources：發布時間', () => {
  it('影片出處附上發布日（台灣日期）', () => {
    const text = formatFrameSources([{ url: 'https://www.youtube.com/watch?v=vidA', startSec: 75, endSec: 3725, publishedAt: '2026-11-19T16:30:00.000Z' }])
    expect(text).toBe('https://www.youtube.com/watch?v=vidA&t=75s（1:15–1:02:05，2026-11-20 發布）')
  })

  it('發布時間不明的影片出處標「發布時間不明」', () => {
    const text = formatFrameSources([{ url: 'https://www.youtube.com/watch?v=vidB', startSec: 10, endSec: 20, publishedAt: null }])
    expect(text).toBe('https://www.youtube.com/watch?v=vidB&t=10s（0:10–0:20，發布時間不明）')
  })

  it('沒有發布時間欄位的出處（檔案來源、舊 digest）照舊輸出', () => {
    expect(formatFrameSources([{ url: 'https://www.youtube.com/watch?v=vidC', startSec: 10, endSec: 20 }])).toBe('https://www.youtube.com/watch?v=vidC&t=10s（0:10–0:20）')
    expect(formatFrameSources([{ url: '/notes/a.md' }])).toBe('/notes/a.md')
  })
})
