import type { DigestResponse } from './digest-response-schema.js'
import { describe, expect, it } from 'vitest'
import { toDigest } from './build-digest.js'

type ResponseFrame = DigestResponse['analystFrames'][number]

function frame(over: Partial<ResponseFrame> = {}): ResponseFrame {
  return { name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sourceRefs: [], citedSource: null, unsourcedClaim: false, ...over }
}

function response(frames: ResponseFrame[]): DigestResponse {
  return { analystFrames: frames, analysisChecks: [], vocabulary: [], compliance: { redFlags: [], suggestedDisclaimer: null } }
}

const skillMeta = { sourceSlug: 'skill', sourceKind: 'skill-markdown' as const, rawSourceRef: { url: 'https://raw.githubusercontent.com/o/r/main/SKILL.md' } }

describe('toDigest：框架出處', () => {
  it('skill markdown 來源的出處是檔案網址，不帶秒數', () => {
    const d = toDigest(response([frame(), frame({ name: 'b' })]), skillMeta)
    expect(d.analystFrames.map(f => f.sources)).toEqual([[{ url: skillMeta.rawSourceRef.url }], [{ url: skillMeta.rawSourceRef.url }]])
  })

  it('文字檔來源的出處沿用 rawSourceRef 的檔名', () => {
    const d = toDigest(response([frame()]), { sourceSlug: 'c', sourceKind: 'custom-text', rawSourceRef: { localPath: 'a.md' } })
    expect(d.analystFrames[0]?.sources).toEqual([{ url: 'a.md' }])
  })

  it('rawSourceRef 沒有網址也沒有檔名時丟錯，讓 distill 重試', () => {
    expect(() => toDigest(response([frame()]), { sourceSlug: 'c', sourceKind: 'custom-text', rawSourceRef: {} })).toThrow()
  })

  it('一條框架都沒有時丟錯，讓 distill 重試', () => {
    expect(() => toDigest(response([]), skillMeta)).toThrow()
  })

  it('citedSource 只有空白時當成沒有引述', () => {
    expect(toDigest(response([frame({ citedSource: '  ' })]), skillMeta).analystFrames[0]?.citedSource).toBeNull()
  })

  it('標為出處不明時不留引述來源', () => {
    expect(toDigest(response([frame({ citedSource: '某報告', unsourcedClaim: true })]), skillMeta).analystFrames[0]?.citedSource).toBeNull()
  })

  it('保留引述來源與出處不明標記', () => {
    const d = toDigest(response([frame({ name: 'a', citedSource: '美國勞工統計局' }), frame({ name: 'b', unsourcedClaim: true })]), skillMeta)
    expect(d.analystFrames.map(f => [f.citedSource, f.unsourcedClaim])).toEqual([['美國勞工統計局', false], [null, true]])
  })

  it.each(['gov類政策文件', 'gov', 'Market_Data 類數據', 'media類', 'academic 類型研究', 'corporate型財報', 'other類', 'gov 政策文件', 'Gov/政策文件', '(gov)政策文件', 'gov：政策文件', 'market data類', 'gov類\n政策文件'])(
    '引用來源「%s」是來源分組類型而不是講者說出的名稱，不留引述、標為出處不明',
    (cited) => {
      const d = toDigest(response([frame({ citedSource: cited })]), skillMeta)
      expect([d.analystFrames[0]?.citedSource, d.analystFrames[0]?.unsourcedClaim]).toEqual([null, true])
    },
  )

  it.each(['美國勞工統計局', '台灣央行理監事會議紀錄', '華爾街日報', 'Goldman Sachs', 'Corporate Finance Institute', 'MediaTek 法說會', '巴菲特'])(
    '講者說出的來源「%s」照常保留',
    (cited) => {
      const d = toDigest(response([frame({ citedSource: cited })]), skillMeta)
      expect([d.analystFrames[0]?.citedSource, d.analystFrames[0]?.unsourcedClaim]).toEqual([cited, false])
    },
  )
})
