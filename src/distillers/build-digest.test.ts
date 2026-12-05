import type { DigestResponse } from './digest-response-schema.js'
import { describe, expect, it } from 'vitest'
import { droppedFrames, toDigest } from './build-digest.js'

type ResponseFrame = DigestResponse['analystFrames'][number]

function frame(over: Partial<ResponseFrame> = {}): ResponseFrame {
  return { name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sourceRefs: [], citedSource: null, unsourcedClaim: false, ...over }
}

function response(frames: ResponseFrame[]): DigestResponse {
  return { analystFrames: frames, analysisChecks: [], vocabulary: [], compliance: { redFlags: [], suggestedDisclaimer: null } }
}

const episodes = [
  { episodeId: 'vidA', url: 'https://www.youtube.com/watch?v=vidA', durationSec: 0, publishedAt: '2026-11-20T08:30:00.000Z' },
  { episodeId: 'vidB', url: 'https://www.youtube.com/watch?v=vidB', durationSec: 0, publishedAt: null },
]
const ytMeta = { sourceSlug: 'yt', sourceKind: 'yt-transcript' as const, rawSourceRef: { url: 'https://www.youtube.com/watch?v=vidA' }, episodes }

describe('toDigest：框架出處', () => {
  it('逐字稿來源把 sourceRefs 的 episodeId 換成影片網址並保留起訖秒數與發布時間', () => {
    const d = toDigest(response([frame({ sourceRefs: [{ episodeId: 'vidA', startSec: 120, endSec: 300 }] })]), ytMeta)
    expect(d.analystFrames[0]?.sources).toEqual([{ url: 'https://www.youtube.com/watch?v=vidA', startSec: 120, endSec: 300, publishedAt: '2026-11-20T08:30:00.000Z' }])
  })

  it('發布時間不明的集數，出處的發布時間是 null，不填執行當下的時間', () => {
    const d = toDigest(response([frame({ sourceRefs: [{ episodeId: 'vidB', startSec: 120, endSec: 300 }] })]), ytMeta)
    expect(d.analystFrames[0]?.sources).toEqual([{ url: 'https://www.youtube.com/watch?v=vidB', startSec: 120, endSec: 300, publishedAt: null }])
  })

  it('多集合併的框架列出每一集的出處', () => {
    const d = toDigest(response([frame({ sourceRefs: [
      { episodeId: 'vidA', startSec: 10, endSec: 20 },
      { episodeId: 'vidB', startSec: 30, endSec: 40 },
    ] })]), ytMeta)
    expect(d.analystFrames[0]?.sources.map(s => s.url)).toEqual([
      'https://www.youtube.com/watch?v=vidA',
      'https://www.youtube.com/watch?v=vidB',
    ])
  })

  it('丟掉不屬於本次集數或起訖顛倒的出處', () => {
    const d = toDigest(response([frame({ sourceRefs: [
      { episodeId: 'ghost', startSec: 10, endSec: 20 },
      { episodeId: 'vidA', startSec: 50, endSec: 40 },
      { episodeId: 'vidA', startSec: 60, endSec: 70 },
    ] })]), ytMeta)
    expect(d.analystFrames[0]?.sources).toEqual([{ url: 'https://www.youtube.com/watch?v=vidA', startSec: 60, endSec: 70, publishedAt: '2026-11-20T08:30:00.000Z' }])
  })

  it('沒有有效出處的框架丟掉，其餘照留', () => {
    const d = toDigest(response([
      frame({ name: 'keep', sourceRefs: [{ episodeId: 'vidA', startSec: 1, endSec: 2 }] }),
      frame({ name: 'drop', sourceRefs: [{ episodeId: 'ghost', startSec: 1, endSec: 2 }] }),
    ]), ytMeta)
    expect(d.analystFrames.map(f => f.name)).toEqual(['keep'])
  })

  it('每條框架都沒有有效出處時丟錯，讓 distill 重試', () => {
    expect(() => toDigest(response([frame({ sourceRefs: [{ episodeId: 'ghost', startSec: 1, endSec: 2 }] })]), ytMeta)).toThrow()
  })

  it('起訖同一秒的出處照收', () => {
    const d = toDigest(response([frame({ sourceRefs: [{ episodeId: 'vidA', startSec: 754, endSec: 754 }] })]), ytMeta)
    expect(d.analystFrames[0]?.sources).toEqual([{ url: 'https://www.youtube.com/watch?v=vidA', startSec: 754, endSec: 754, publishedAt: '2026-11-20T08:30:00.000Z' }])
  })

  it('episodeId 寫成影片網址時仍對得上該集', () => {
    const d = toDigest(response([frame({ sourceRefs: [{ episodeId: 'https://youtu.be/vidB', startSec: 1, endSec: 2 }] })]), ytMeta)
    expect(d.analystFrames[0]?.sources.map(s => s.url)).toEqual(['https://www.youtube.com/watch?v=vidB'])
  })

  it('起點超過已知片長的出處丟掉，片長未知（0）時不檢查', () => {
    const meta = { ...ytMeta, episodes: episodes.map(e => e.episodeId === 'vidA' ? { ...e, durationSec: 600 } : e) }
    const d = toDigest(response([frame({ sourceRefs: [
      { episodeId: 'vidA', startSec: 700, endSec: 800 },
      { episodeId: 'vidB', startSec: 9000, endSec: 9100 },
    ] })]), meta)
    expect(d.analystFrames[0]?.sources.map(s => s.url)).toEqual(['https://www.youtube.com/watch?v=vidB'])
  })

  it('citedSource 只有空白時當成沒有引述', () => {
    const d = toDigest(response([frame({ citedSource: '  ', sourceRefs: [{ episodeId: 'vidA', startSec: 1, endSec: 2 }] })]), ytMeta)
    expect(d.analystFrames[0]?.citedSource).toBeNull()
  })

  it('標為出處不明時不留引述來源', () => {
    const d = toDigest(response([frame({ citedSource: '某報告', unsourcedClaim: true, sourceRefs: [{ episodeId: 'vidA', startSec: 1, endSec: 2 }] })]), ytMeta)
    expect(d.analystFrames[0]?.citedSource).toBeNull()
  })

  it('skill markdown 來源的出處是檔案網址，不帶秒數', () => {
    const d = toDigest(response([frame({ sourceRefs: [{ episodeId: 'x', startSec: 1, endSec: 2 }] })]), {
      sourceSlug: 'skill',
      sourceKind: 'skill-markdown',
      rawSourceRef: { url: 'https://raw.githubusercontent.com/o/r/main/SKILL.md' },
    })
    expect(d.analystFrames[0]?.sources).toEqual([{ url: 'https://raw.githubusercontent.com/o/r/main/SKILL.md' }])
  })

  it('文字檔來源的出處沿用 rawSourceRef 的檔名', () => {
    const d = toDigest(response([frame()]), { sourceSlug: 'c', sourceKind: 'custom-text', rawSourceRef: { localPath: 'a.md' } })
    expect(d.analystFrames[0]?.sources).toEqual([{ url: 'a.md' }])
  })

  it('保留引述來源與出處不明標記', () => {
    const d = toDigest(response([
      frame({ name: 'a', citedSource: '美國勞工統計局', sourceRefs: [{ episodeId: 'vidA', startSec: 1, endSec: 2 }] }),
      frame({ name: 'b', unsourcedClaim: true, sourceRefs: [{ episodeId: 'vidA', startSec: 3, endSec: 4 }] }),
    ]), ytMeta)
    expect(d.analystFrames.map(f => [f.citedSource, f.unsourcedClaim])).toEqual([['美國勞工統計局', false], [null, true]])
  })

  it.each(['gov類政策文件', 'gov', 'Market_Data 類數據', 'media類', 'academic 類型研究', 'corporate型財報', 'other類', 'gov 政策文件', 'Gov/政策文件', '(gov)政策文件', 'gov：政策文件', 'market data類', 'gov類\n政策文件'])(
    '引用來源「%s」是來源分組類型而不是講者說出的名稱，不留引述、標為出處不明',
    (cited) => {
      const d = toDigest(response([frame({ citedSource: cited, sourceRefs: [{ episodeId: 'vidA', startSec: 1, endSec: 2 }] })]), ytMeta)
      expect([d.analystFrames[0]?.citedSource, d.analystFrames[0]?.unsourcedClaim]).toEqual([null, true])
    },
  )

  it.each(['美國勞工統計局', '台灣央行理監事會議紀錄', '華爾街日報', 'Goldman Sachs', 'Corporate Finance Institute', 'MediaTek 法說會', '巴菲特'])(
    '講者說出的來源「%s」照常保留',
    (cited) => {
      const d = toDigest(response([frame({ citedSource: cited, sourceRefs: [{ episodeId: 'vidA', startSec: 1, endSec: 2 }] })]), ytMeta)
      expect([d.analystFrames[0]?.citedSource, d.analystFrames[0]?.unsourcedClaim]).toEqual([cited, false])
    },
  )
})

describe('droppedFrames：被丟框架的紀錄', () => {
  it('列出每條被丟框架的名稱、模型回的原始 sourceRefs 與被丟原因，留下的框架不列', () => {
    const meta = { ...ytMeta, episodes: episodes.map(e => e.episodeId === 'vidA' ? { ...e, durationSec: 600 } : e) }
    const dropped = droppedFrames(response([
      frame({ name: 'keep', sourceRefs: [{ episodeId: 'vidA', startSec: 1, endSec: 2 }] }),
      frame({ name: 'empty', sourceRefs: [] }),
      frame({ name: 'bad', sourceRefs: [
        { episodeId: 'ghost', startSec: 1, endSec: 2 },
        { episodeId: 'vidA', startSec: 50, endSec: 40 },
        { episodeId: 'vidA', startSec: 700, endSec: 800 },
      ] }),
    ]), meta)
    expect(dropped.map(d => d.name)).toEqual(['empty', 'bad'])
    expect(dropped[0]).toEqual({ name: 'empty', sourceRefs: [], reasons: ['sourceRefs 是空的'] })
    expect(dropped[1]?.sourceRefs).toEqual([
      { episodeId: 'ghost', startSec: 1, endSec: 2 },
      { episodeId: 'vidA', startSec: 50, endSec: 40 },
      { episodeId: 'vidA', startSec: 700, endSec: 800 },
    ])
    expect(dropped[1]?.reasons).toEqual([
      'episodeId「ghost」不在本次集數（vidA、vidB）',
      'startSec 50 到 endSec 40 起訖顛倒',
      'startSec 700 超過片長 600 秒',
    ])
  })

  it('沒有框架被丟時回空陣列', () => {
    expect(droppedFrames(response([frame({ sourceRefs: [{ episodeId: 'vidA', startSec: 1, endSec: 2 }] })]), ytMeta)).toEqual([])
  })
})

describe('toDigest：guid 含逗號與冒號的 podcast 集數', () => {
  const guid = 'tag:soundcloud,2010:tracks/2449791912'
  const podMeta = {
    sourceSlug: 'pod',
    sourceKind: 'podcast-rss' as const,
    rawSourceRef: { url: 'https://soundcloud.com/x/ep' },
    episodes: [{ episodeId: guid, url: 'https://soundcloud.com/x/ep', durationSec: 2149, publishedAt: null }],
  }

  it('模型原樣抄回 guid 時保留出處', () => {
    const d = toDigest(response([frame({ sourceRefs: [{ episodeId: guid, startSec: 120, endSec: 300 }] })]), podMeta)
    expect(d.analystFrames[0]?.sources).toEqual([{ url: 'https://soundcloud.com/x/ep', startSec: 120, endSec: 300, publishedAt: null }])
  })
})
