import type { EpisodeL3 } from '../sources/yt-transcript/schemas.js'
import { describe, expect, it, vi } from 'vitest'
import { TEST_YT_VARS } from '../__fixtures__/forbidden-phrases.js'
import { distillToDigest } from './build-digest.js'
import { buildTranscriptToDigestPrompt, distillTranscriptToDigest, extractVideoIdsFromEpisodes } from './transcript-to-digest.js'

vi.mock('./build-digest.js', () => ({ distillToDigest: vi.fn() }))

const YT_DISTILLER_PROMPT_BASELINE = `你收到一份來自 YT KOL 直播 4 集的「萬言 Digest」markdown、由 consolidator 產出。
你的任務：把這份 markdown 萃取成嚴格符合 DigestSchema 的 JSON。

抽取原則：
1. analystFrames：把 digest Section 2 的 10-15 條「Frame N」mapping 成 DigestSchema.analystFrames
   - 每個 frame 的 name 取自 Section 2 的「Frame N：<招式一句話命名>」
   - description 從「邏輯敘事」段落節錄（≤ 200 字）
   - whenToApply 從「適用情境」節錄
   - questions：從 frame 的內容改寫成 3-5 條具體可執行 questions（針對單則新聞事件）
   - sourceRefs：從 user 訊息末尾的「招式出處索引」挑出這條 frame 依據的招式，逐筆抄 { episodeId, startSec, endSec }；多集合併的 frame 每一集都要列；索引裡沒有對應招式的 frame，改挑它依據的事件，不要留空
   - citedSource：「**數字來源：**」寫的引述對象；寫「出處不明」或「無」時填 null
   - unsourcedClaim：「**數字來源：**」寫「出處不明」時填 true，否則 false
2. vocabulary：從 digest 全文抽出中性分析詞 vs KOL 口語對照、最多 10 組
3. compliance.redFlags：digest Section 6 的合規重點
4. 回應嚴格 DigestSchema JSON。

【禁止】輸出含「建議買/賣/持有」等指令式；不得含個股 ticker + 方向性動詞組合。`

describe('buildTranscriptToDigestPrompt', () => {
  it('matches yt baseline byte-for-byte when given TEST_YT_VARS', () => {
    expect(buildTranscriptToDigestPrompt(TEST_YT_VARS, 4)).toBe(YT_DISTILLER_PROMPT_BASELINE)
  })

  it('mentions DigestSchema', () => {
    expect(buildTranscriptToDigestPrompt(TEST_YT_VARS, 4)).toContain('DigestSchema')
  })
})

describe('buildTranscriptToDigestPrompt 出處欄位', () => {
  it('要求從招式出處索引填 sourceRefs、從「數字來源」填 citedSource 與 unsourcedClaim', () => {
    const p = buildTranscriptToDigestPrompt(TEST_YT_VARS, 4)
    for (const word of ['招式出處索引', '多集合併的 frame 每一集都要列', '**數字來源：**', 'sourceRefs', 'citedSource', 'unsourcedClaim', '出處不明'])
      expect(p).toContain(word)
  })
})

describe('buildTranscriptToDigestPrompt additional coverage', () => {
  it('keeps digestTitlePrefix-derived word for distiller source label', () => {
    // yt: digestTitlePrefix='YT Analyst Digest' → first word 'YT'
    expect(buildTranscriptToDigestPrompt(TEST_YT_VARS, 4).split('\n')[0]).toContain('YT')
  })
})

describe('buildTranscriptToDigestPrompt 依實際輸入描述素材', () => {
  it.each([1, 4])('輸入 %i 集時 prompt 寫同一個集數', (n) => {
    expect(buildTranscriptToDigestPrompt(TEST_YT_VARS, n).split('\n')[0]).toContain(`直播 ${n} 集的`)
  })

  it('distillTranscriptToDigest 依傳入的 episodes 數量組 system prompt', async () => {
    const episodes = [{ episodeId: 'a', url: 'https://x.test/a', analystFrames: [], events: [] }, { episodeId: 'b', url: 'https://x.test/b', analystFrames: [], events: [] }] as unknown as EpisodeL3[]
    await distillTranscriptToDigest({ sourceSlug: 's', sourceKind: 'yt-transcript', consolidatedMarkdown: '# md', episodes, promptVars: TEST_YT_VARS })
    expect(vi.mocked(distillToDigest).mock.calls[0]?.[1]).toContain('直播 2 集的')
  })

  it('distillTranscriptToDigest 把各集的 episodeId、網址、片長與發布時間交給出處對照', async () => {
    vi.mocked(distillToDigest).mockClear()
    const episodes = [{ episodeId: 'a', url: 'https://x.test/a', durationSec: 600, publishedAt: '2026-11-20T08:30:00.000Z', analystFrames: [], events: [] }, { episodeId: 'b', url: 'https://x.test/b', durationSec: 0, publishedAt: null, analystFrames: [], events: [] }] as unknown as EpisodeL3[]
    await distillTranscriptToDigest({ sourceSlug: 's', sourceKind: 'yt-transcript', consolidatedMarkdown: '# md', episodes, promptVars: TEST_YT_VARS })
    expect(vi.mocked(distillToDigest).mock.calls[0]?.[3].episodes).toEqual([
      { episodeId: 'a', url: 'https://x.test/a', durationSec: 600, publishedAt: '2026-11-20T08:30:00.000Z' },
      { episodeId: 'b', url: 'https://x.test/b', durationSec: 0, publishedAt: null },
    ])
  })

  it('distillTranscriptToDigest 在彙整稿後附上各集 lens 招式的出處索引', async () => {
    vi.mocked(distillToDigest).mockClear()
    const frame = { framePattern: '油價 → 通膨 → FED', whenApplicable: 'w', exampleQuote: 'q', strength: 'primary', segmentRef: { startSec: 1830, endSec: 2105 }, citedSource: '美國勞工統計局' }
    const episodes = [{ episodeId: 'vidA', url: 'https://x.test/a', durationSec: 3600, analystFrames: [frame, { ...frame, framePattern: '殖利率曲線', segmentRef: { startSec: 5, endSec: 60 }, citedSource: null }], events: [] }] as unknown as EpisodeL3[]
    await distillTranscriptToDigest({ sourceSlug: 's', sourceKind: 'yt-transcript', consolidatedMarkdown: '# md', episodes, promptVars: TEST_YT_VARS })
    const user = vi.mocked(distillToDigest).mock.calls[0]?.[2] ?? ''
    expect(user.indexOf('# md')).toBeLessThan(user.indexOf('## 招式出處索引'))
    expect(user).toContain('- episodeId: vidA | startSec: 1830 | endSec: 2105 | 招式：油價 → 通膨 → FED | 引述：美國勞工統計局')
    expect(user).toContain('- episodeId: vidA | startSec: 5 | endSec: 60 | 招式：殖利率曲線 | 引述：無')
  })
})

describe('buildFrameSourceIndex 事件出處', () => {
  it('招式之後列出各集 events lens 的事件與秒數，招式沒涵蓋的框架才有出處可挑', async () => {
    vi.mocked(distillToDigest).mockClear()
    const frame = { framePattern: '油價 → 通膨 → FED', whenApplicable: 'w', exampleQuote: 'q', strength: 'primary', segmentRef: { startSec: 1830, endSec: 2105 }, citedSource: null }
    const event = { title: '交易所遭駭', date: null, description: 'd', segmentRef: { startSec: 120, endSec: 180 } }
    const episodes = [{ episodeId: 'tag:soundcloud,2010:tracks/1', url: 'https://x.test/a', durationSec: 3600, analystFrames: [frame], events: [event] }] as unknown as EpisodeL3[]
    await distillTranscriptToDigest({ sourceSlug: 's', sourceKind: 'podcast-rss', consolidatedMarkdown: '# md', episodes, promptVars: TEST_YT_VARS })
    const user = vi.mocked(distillToDigest).mock.calls[0]?.[2] ?? ''
    const frameLine = '- episodeId: tag:soundcloud,2010:tracks/1 | startSec: 1830 | endSec: 2105 | 招式：油價 → 通膨 → FED | 引述：無'
    const eventLine = '- episodeId: tag:soundcloud,2010:tracks/1 | startSec: 120 | endSec: 180 | 事件：交易所遭駭'
    expect(user).toContain(eventLine)
    expect(user.indexOf(frameLine)).toBeLessThan(user.indexOf(eventLine))
  })
})

describe('distillTranscriptToDigest 被丟框架紀錄', () => {
  it('被丟框架紀錄寫在 run 目錄的 <slug>-dropped-frames.json', async () => {
    vi.mocked(distillToDigest).mockClear()
    const episodes = [{ episodeId: 'a', url: 'https://x.test/a', durationSec: 0, publishedAt: null, analystFrames: [], events: [] }] as unknown as EpisodeL3[]
    await distillTranscriptToDigest({ sourceSlug: 's', sourceKind: 'podcast-rss', consolidatedMarkdown: '# md', episodes, promptVars: TEST_YT_VARS, runDir: '/run' })
    expect(vi.mocked(distillToDigest).mock.calls[0]?.[3].droppedFramesPath).toBe('/run/s-dropped-frames.json')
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
