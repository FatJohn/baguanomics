import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FIXTURE_FORBIDDEN_PHRASES, TEST_YT_VARS } from '../../__fixtures__/forbidden-phrases.js'
import {
  buildConsolidatorSystemPrompt,
  buildLensExtractorSystemPrompt,
  buildMethodsSystemPrompt,
  buildSegmenterSystemPrompt,
  buildTrajectorySystemPrompt,
} from './prompts.js'

describe('buildSegmenterSystemPrompt', () => {
  it('shouldListAllSegmentTopics', () => {
    const p = buildSegmenterSystemPrompt(TEST_YT_VARS)
    for (const t of ['market', 'macro_event', 'joke', 'ad', 'chitchat', 'other']) {
      expect(p).toContain(t)
    }
  })

  it('shouldReferenceSegmenterOutputSchema', () => {
    expect(buildSegmenterSystemPrompt(TEST_YT_VARS)).toContain('SegmenterOutputSchema')
  })
})

describe('buildTrajectorySystemPrompt', () => {
  const p = buildTrajectorySystemPrompt(TEST_YT_VARS)

  it('asks for steps in the original order and to skip passages without a clear turn', () => {
    expect(p).toContain('按講者原本的順序')
    expect(p).toContain('沒有清楚轉折就不抽')
  })

  it('sets no minimum count or length', () => {
    expect(p).not.toMatch(/至少\s*[\d,]+\s*(條|字)/)
    expect(p).not.toMatch(/最多\s*\d+\s*條/)
    expect(p).toContain('回空陣列')
  })

  it('lists every forbidden phrase and exempts the quote', () => {
    for (const phrase of FIXTURE_FORBIDDEN_PHRASES)
      expect(p).toContain(`「${phrase}」`)
    expect(p).toContain('quote 是講者原話，不受禁用詞限制')
  })
})

describe('buildMethodsSystemPrompt', () => {
  const p = buildMethodsSystemPrompt(TEST_YT_VARS)

  it('only accepts habits seen in at least two episodes and rejects what the speaker disowns', () => {
    expect(p).toContain('只收至少兩集的軌跡都出現過的習慣')
    expect(p).toContain('講者自己否定的做法不收')
  })

  it('bans concrete numbers and single names from the method text', () => {
    expect(p).toContain('不得含具體數字與單一標的')
  })

  it('sets no minimum count or length', () => {
    expect(p).not.toMatch(/至少\s*[\d,]+\s*(條|字)/)
    expect(p).not.toMatch(/最多\s*\d+\s*條/)
    expect(p).toContain('回空陣列')
  })

  it('lists every forbidden phrase', () => {
    for (const phrase of FIXTURE_FORBIDDEN_PHRASES)
      expect(p).toContain(`「${phrase}」`)
  })
})

describe('buildLensExtractorSystemPrompt', () => {
  it.each([
    'events',
    'cited_sources',
    'entities',
    'reasoning_chains',
    'impacts',
    'analyst_frames',
  ] as const)('shouldReturnPromptForLens_%s', (lens) => {
    const p = buildLensExtractorSystemPrompt(lens, TEST_YT_VARS)
    expect(p.length).toBeGreaterThan(200)
  })

  it('shouldEmbedComplianceGuardrailInEveryLensPrompt', () => {
    for (const lens of ['events', 'cited_sources', 'entities', 'reasoning_chains', 'impacts', 'analyst_frames'] as const) {
      const p = buildLensExtractorSystemPrompt(lens, TEST_YT_VARS)
      expect(p).toContain('投信投顧法')
      expect(p).toContain('ticker')
      expect(p).toContain('個股')
    }
  })

  it('shouldListAllForbiddenPhrasesInAnyLensPrompt', () => {
    const p = buildLensExtractorSystemPrompt('events', TEST_YT_VARS)
    for (const phrase of FIXTURE_FORBIDDEN_PHRASES)
      expect(p).toContain(`「${phrase}」`)
  })

  it('shouldHaveLensSpecificInstructionsForEntities', () => {
    expect(buildLensExtractorSystemPrompt('entities', TEST_YT_VARS)).toContain('sector')
    expect(buildLensExtractorSystemPrompt('entities', TEST_YT_VARS)).toContain('macro_indicator')
  })

  it('shouldHaveLensSpecificInstructionsForAnalystFrames', () => {
    const p = buildLensExtractorSystemPrompt('analyst_frames', TEST_YT_VARS)
    expect(p).toContain('招式')
    expect(p).toContain('推論模式')
  })
})

describe('buildConsolidatorSystemPrompt', () => {
  it('shouldListAllSupplementSections', () => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)
    expect(p).toContain('Top Macro Themes')
    expect(p).toContain('Cross-Episode Analyst Frames')
    expect(p).toContain('Sector-Level Impact Map')
    expect(p).toContain('Key Events Referenced')
    expect(p).toContain('Cited Sources')
    expect(p).toContain('Compliance Note')
  })

  it('shouldSpecifyTargetLength10to12kChars', () => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)
    expect(p).toMatch(/10[,，]000.*12[,，]000/)
  })

  it('shouldBanTickerDirectionAndListForbiddenPhrases', () => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)
    expect(p).toContain('ticker')
    expect(p).toContain('個股方向性')
    for (const phrase of FIXTURE_FORBIDDEN_PHRASES)
      expect(p).toContain(`「${phrase}」`)
  })
})

describe('consolidator prompt 依實際輸入描述素材', () => {
  it.each([1, 4])('輸入 %i 集時 prompt 寫同一個集數', (n) => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, n)
    expect(p).toContain(`KOL 的 ${n} 集結構化 L3 資料`)
    expect(p).toContain(`<這 ${n} 集中的具體 reference`)
  })

  it('不寫死期間與集數', () => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)
    for (const stale of ['過去 7 天', '的 7 集', '本週', 'This Week'])
      expect(p).not.toContain(stale)
  })
})

describe('框架出處指示', () => {
  it('analyst_frames lens 要求 segmentRef 與引述來源', () => {
    const p = buildLensExtractorSystemPrompt('analyst_frames', TEST_YT_VARS)
    expect(p).toContain('segmentRef：這條招式')
    expect(p).toContain('citedSource')
  })

  it('consolidator 每條 Frame 寫數字來源，不寫秒數出處（四位數秒數會被合規掃描當成股號）', () => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)
    expect(p).toContain('**數字來源：**')
    expect(p).toContain('出處不明')
    expect(p).not.toContain('**出處：**')
  })

  it('consolidator 實證觀察只寫集數與內容，不要求 segmentRef 或秒數（秒數出處由 distill 讀 lens 的 segmentRef）', () => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)
    expect(p).not.toContain('segmentRef')
    expect(p).toMatch(/\*\*實證觀察：\*\* <[^>]*第幾集[^>]*>/)
    expect(p).not.toContain('集名')
  })

  it('consolidator 整份 digest 禁寫時間戳與秒數（四位數秒數會被合規掃描當成股號）', () => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)
    const forbidden = p.slice(p.indexOf('【絕對禁止】'), p.indexOf('【重要'))
    expect(forbidden).toContain('時間戳或秒數')
  })
})

describe('數據解讀聚焦指示', () => {
  it('analyst_frames lens 優先擷取數據解讀型招式', () => {
    const p = buildLensExtractorSystemPrompt('analyst_frames', TEST_YT_VARS)
    expect(p).toContain('數據解讀型')
    expect(p).toContain('統計口徑')
    expect(p).toContain('央行語言學')
  })

  it('consolidator Section 2 要求數據解讀型 frames 優先', () => {
    const p = buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)
    expect(p).toContain('數據解讀型')
  })
})

interface Baseline {
  segmenter: string
  lens_events: string
  lens_cited_sources: string
  lens_entities: string
  lens_reasoning_chains: string
  lens_impacts: string
  lens_analyst_frames: string
  consolidator: string
  trajectory: string
  methods: string
}

const __dirname = dirname(fileURLToPath(import.meta.url))

const baseline = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../pipeline/__fixtures__/yt-prompts-baseline.json'),
    'utf8',
  ),
) as Baseline

describe('yT prompt-vars byte-for-byte snapshot', () => {
  it('segmenter prompt with TEST_YT_VARS matches baseline exactly', () => {
    expect(buildSegmenterSystemPrompt(TEST_YT_VARS)).toBe(baseline.segmenter)
  })

  it.each([
    ['events', 'lens_events'],
    ['cited_sources', 'lens_cited_sources'],
    ['entities', 'lens_entities'],
    ['reasoning_chains', 'lens_reasoning_chains'],
    ['impacts', 'lens_impacts'],
    ['analyst_frames', 'lens_analyst_frames'],
  ] as const)('lens %s prompt with TEST_YT_VARS matches baseline', (lens, key) => {
    expect(buildLensExtractorSystemPrompt(lens, TEST_YT_VARS)).toBe(baseline[key])
  })

  it('trajectory prompt with TEST_YT_VARS matches baseline exactly', () => {
    expect(buildTrajectorySystemPrompt(TEST_YT_VARS)).toBe(baseline.trajectory)
  })

  it('methods prompt with TEST_YT_VARS matches baseline exactly', () => {
    expect(buildMethodsSystemPrompt(TEST_YT_VARS)).toBe(baseline.methods)
  })

  it('consolidator prompt with TEST_YT_VARS matches baseline exactly', () => {
    expect(buildConsolidatorSystemPrompt(TEST_YT_VARS, 4)).toBe(baseline.consolidator)
  })
})
