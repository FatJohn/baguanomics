import type { GapListInput } from './gap-list.js'
import { describe, expect, it } from 'vitest'
import { renderGapList, timestampUrl } from './gap-list.js'

const INPUT: GapListInput = {
  report: { date: '2026-12-01', title: '報告標題', url: 'https://suanomics.everbegin.net/d/2026-12-01/', text: '' },
  programs: [{ episodeId: 'abcdefghijk', title: '早盤', url: 'https://www.youtube.com/watch?v=abcdefghijk', publishedAt: null, durationSec: 600, transcriptText: '' }],
  aspects: [{ id: 'R1', aspect: '期貨部位', stance: '外資淨空擴大', quote: '外資台指期淨空擴大至 109,983 口' }],
  gaps: [
    { episodeId: 'abcdefghijk', aspect: '日圓', kind: 'missing', programClaim: '日圓升值壓出口', programQuote: '日圓升值的影響', startSec: 90, reportAspectId: null },
    { episodeId: 'abcdefghijk', aspect: '期貨部位', kind: 'opposite', programClaim: '空單在回補', programQuote: '外資期貨空單其實在回補', startSec: 3725, reportAspectId: 'R1' },
  ],
  droppedGaps: [{ episodeId: 'abcdefghijk', aspect: '捏造', programQuote: 'x', startSec: 5, reason: '原話不在 0:00–1:35 的字幕裡' }],
  droppedAspects: [],
}

describe('timestampUrl', () => {
  it('影片網址加上秒數（YouTube）', () => {
    expect(timestampUrl('abcdefghijk', 754)).toBe('https://www.youtube.com/watch?v=abcdefghijk&t=754s')
  })
})

describe('renderGapList', () => {
  const md = renderGapList(INPUT)

  it('開頭列報告日、報告網址、節目與條數統計', () => {
    expect(md).toContain('# 缺口對照：2026-12-01 報告')
    expect(md).toContain('[報告標題](https://suanomics.everbegin.net/d/2026-12-01/)')
    expect(md).toContain('[早盤](https://www.youtube.com/watch?v=abcdefghijk)')
    expect(md).toContain('2 條落差（報告沒提到 1、方向相反 1）')
  })

  it('每條含面向、節目說法、原話與帶秒數的出處、報告說法', () => {
    expect(md).toContain('## 1. 日圓（報告沒提到）')
    expect(md).toContain('- 節目：日圓升值壓出口')
    expect(md).toContain('- 節目原話：「日圓升值的影響」，[早盤 1:30](https://www.youtube.com/watch?v=abcdefghijk&t=90s)')
    expect(md).toContain('- 報告：沒提到')
    expect(md).toContain('## 2. 期貨部位（方向相反）')
    expect(md).toContain('[早盤 1:02:05](https://www.youtube.com/watch?v=abcdefghijk&t=3725s)')
    expect(md).toContain('- 報告：外資淨空擴大；原文「外資台指期淨空擴大至 109,983 口」')
  })

  it('列出因出處對不上而丟掉的項目，讓人知道清單不是全部', () => {
    expect(md).toContain('丟掉 1 條')
    expect(md).toContain('捏造：原話不在 0:00–1:35 的字幕裡')
  })

  it('標題裡的方括號跳脫，不弄壞連結', () => {
    const md = renderGapList({ ...INPUT, programs: INPUT.programs.map(p => ({ ...p, title: '[LIVE] 盤前' })) })
    expect(md).toContain('[\\[LIVE\\] 盤前 1:30](https://www.youtube.com/watch?v=abcdefghijk&t=90s)')
    expect(md).toContain('- [\\[LIVE\\] 盤前](https://www.youtube.com/watch?v=abcdefghijk)')
  })

  it('沒有落差時寫明沒有', () => {
    expect(renderGapList({ ...INPUT, gaps: [], droppedGaps: [] })).toContain('沒有找到落差')
  })
})
