import { describe, expect, it } from 'vitest'
import { FIXTURE_EPISODES } from '../__fixtures__/episode-dates.js'
import { TEST_YT_VARS } from '../__fixtures__/forbidden-phrases.js'
import { buildTranscriptToDigestPrompt, extractVideoIdsFromEpisodes } from './transcript-to-digest.js'

const YT_DISTILLER_PROMPT_BASELINE = `你收到一份來自 YT KOL 直播、發布於 2026-11-21 至 2026-11-27 的 4 集的「萬言 Digest」markdown、由 consolidator 產出。
你的任務：把這份 markdown 萃取成嚴格符合 DigestSchema 的 JSON。

抽取原則：
1. analystFrames：把 digest Section 2 的 10-15 條「Frame N」mapping 成 DigestSchema.analystFrames
   - 每個 frame 的 name 取自 Section 2 的「Frame N：<招式一句話命名>」
   - description 從「邏輯敘事」段落節錄（≤ 200 字）
   - whenToApply 從「適用情境」節錄
   - questions：從 frame 的內容改寫成 3-5 條具體可執行 questions（針對單則新聞事件）
2. vocabulary：從 digest 全文抽出中性分析詞 vs KOL 口語對照、最多 10 組
3. compliance.redFlags：digest Section 6 的合規重點
4. 回應嚴格 DigestSchema JSON。

【禁止】輸出含「建議買/賣/持有」等指令式；不得含個股 ticker + 方向性動詞組合。`

describe('buildTranscriptToDigestPrompt', () => {
  it('matches yt baseline byte-for-byte when given TEST_YT_VARS', () => {
    expect(buildTranscriptToDigestPrompt(TEST_YT_VARS, FIXTURE_EPISODES)).toBe(YT_DISTILLER_PROMPT_BASELINE)
  })

  it('mentions DigestSchema', () => {
    expect(buildTranscriptToDigestPrompt(TEST_YT_VARS, FIXTURE_EPISODES)).toContain('DigestSchema')
  })
})

describe('buildTranscriptToDigestPrompt additional coverage', () => {
  it('keeps digestTitlePrefix-derived word for distiller source label', () => {
    // yt: digestTitlePrefix='YT Analyst Digest' → first word 'YT'
    expect(buildTranscriptToDigestPrompt(TEST_YT_VARS, FIXTURE_EPISODES).split('\n')[0]).toContain('YT')
  })
})

describe('buildTranscriptToDigestPrompt 依實際輸入描述素材', () => {
  it('輸入 1 集時寫 1 集', () => {
    const p = buildTranscriptToDigestPrompt(TEST_YT_VARS, [{ publishedAt: '2026-11-27T12:00:00Z' }])
    expect(p.split('\n')[0]).toContain('發布於 2026-11-27 的 1 集')
  })

  it('輸入 4 集時寫 4 集，且不寫死 7 集', () => {
    const p = buildTranscriptToDigestPrompt(TEST_YT_VARS, FIXTURE_EPISODES)
    expect(p.split('\n')[0]).toContain('發布於 2026-11-21 至 2026-11-27 的 4 集')
    expect(p).not.toMatch(/7 ?[天集]/)
  })
})

describe('extractVideoIdsFromEpisodes', () => {
  it('pulls out episodeIds', () => {
    type MinimalEpisode = Parameters<typeof extractVideoIdsFromEpisodes>[0][0]
    const result = extractVideoIdsFromEpisodes([
      { episodeId: 'abc' } as unknown as MinimalEpisode,
      { episodeId: 'def' } as unknown as MinimalEpisode,
    ])
    expect(result).toEqual(['abc', 'def'])
  })
})
