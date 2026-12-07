import type { Digest } from './types.js'
import { describe, expect, it } from 'vitest'
import { mergeCompliance, mergeDigests, mergeFrames, mergeVocabulary, normalizeKey, renderMergedMarkdown } from './merger.js'
import { MergedDraftSchema } from './types.js'

function digest(slug: string, frames: Array<Partial<Digest['analystFrames'][number]>>): Digest {
  return {
    sourceSlug: slug,
    sourceKind: 'skill-markdown',
    generatedAt: '2026-04-22T00:00:00Z',
    analystFrames: frames.map((f, i) => ({
      id: f.id ?? `stub${i}000`,
      name: f.name ?? `frame-${i}`,
      description: f.description ?? 'd',
      whenToApply: f.whenToApply ?? 'w',
      questions: f.questions ?? ['q'],
      sources: f.sources ?? [{ url: `https://example.com/${slug}` }],
      citedSource: f.citedSource ?? null,
      unsourcedClaim: f.unsourcedClaim ?? false,
    })),
    analysisChecks: [],
    vocabulary: [],
    trajectories: [],
    methods: [],
    rawSourceRef: {},
  }
}

describe('normalizeKey', () => {
  it('lowercases and strips punctuation / whitespace', () => {
    expect(normalizeKey('  When the Fed! acts. ')).toBe('when the fed acts')
  })
})

describe('mergeFrames', () => {
  it('groups frames by whenToApply (normalized equal)', () => {
    const a = digest('a', [{ whenToApply: '央行升息', name: 'f1' }])
    const b = digest('b', [{ whenToApply: '央行升息', name: 'f2' }])
    const result = mergeFrames([a, b])
    expect(result).toHaveLength(1)
    const first = result[0]
    if (!first)
      throw new Error('expected first group')
    expect(first.group).toBe('央行升息')
    expect(first.frames).toHaveLength(2)
    expect(first.frames.map(f => f.from)).toEqual(['a', 'b'])
  })

  it('keeps frames with distinct whenToApply separate', () => {
    const a = digest('a', [{ whenToApply: '央行升息' }])
    const b = digest('b', [{ whenToApply: '地緣政治緊張' }])
    const result = mergeFrames([a, b])
    expect(result).toHaveLength(2)
  })

  it('fuzzy-clusters similar whenToApply above threshold 0.7', () => {
    const a = digest('a', [{ whenToApply: '央行升息時' }])
    const b = digest('b', [{ whenToApply: '當央行升息' }])
    const result = mergeFrames([a, b])
    expect(result).toHaveLength(1)
  })

  it('does not cluster dissimilar strings below threshold', () => {
    const a = digest('a', [{ whenToApply: '央行升息' }])
    const b = digest('b', [{ whenToApply: '台股財報季' }])
    const result = mergeFrames([a, b])
    expect(result).toHaveLength(2)
  })

  it('clusters near-identical English variations', () => {
    const a = digest('a', [{ whenToApply: 'when the fed raises rates' }])
    const b = digest('b', [{ whenToApply: 'when the fed raises rate' }])
    const result = mergeFrames([a, b])
    expect(result).toHaveLength(1)
  })

  it('keeps unrelated single-character keys distinct', () => {
    const a = digest('a', [{ whenToApply: 'x' }])
    const b = digest('b', [{ whenToApply: 'y' }])
    const result = mergeFrames([a, b])
    expect(result).toHaveLength(2)
  })
})

describe('mergeVocabulary', () => {
  it('unions avoid lists and concatenates reasons', () => {
    const a = digest('a', [{ whenToApply: 'x' }])
    a.vocabulary = [
      { id: 'aaaa0001', preferred: '配置比重提升', avoid: ['增持'], reason: 'KOL 原話' },
    ]
    const b = digest('b', [{ whenToApply: 'x' }])
    b.vocabulary = [
      { id: 'bbbb0002', preferred: '配置比重提升', avoid: ['加碼'], reason: '投信投顧法' },
    ]
    const merged = mergeVocabulary([a, b])
    expect(merged).toHaveLength(1)
    const first = merged[0]
    if (!first)
      throw new Error('expected first vocab entry')
    expect(first.avoid.sort()).toEqual(['加碼', '增持'])
    expect(first.reason).toContain('KOL')
    expect(first.reason).toContain('投信')
  })
})

describe('mergeCompliance', () => {
  it('unions redFlags and collects disclaimers', () => {
    const a = digest('a', [{ whenToApply: 'x' }])
    a.compliance = { redFlags: [{ id: 'cccc0001', rule: 'r1' }], suggestedDisclaimer: 'd1' }
    const b = digest('b', [{ whenToApply: 'x' }])
    b.compliance = { redFlags: [{ id: 'dddd0002', rule: 'r2' }], suggestedDisclaimer: undefined }
    const merged = mergeCompliance([a, b])
    expect(merged.redFlags.sort()).toEqual(['r1', 'r2'])
    expect(merged.disclaimers).toEqual(['d1'])
  })
})

describe('renderMergedMarkdown', () => {
  it('contains Part A/B/C/D/E section headers', () => {
    const d = digest('a', [{ whenToApply: '央行升息' }])
    const md = renderMergedMarkdown([d], '2026-04-22T00:00:00Z')
    expect(md).toMatch(/Part A: Analyst Frames/)
    expect(md).toMatch(/Part B: Vocabulary/)
    expect(md).toMatch(/Part C: Compliance/)
    expect(md).toMatch(/Part D: Suggested Analyzer System Prompt/)
    expect(md).toMatch(/Part E: Raw Source Refs/)
  })

  it('lists each source slug in Part E', () => {
    const a = digest('a', [{ whenToApply: 'x' }])
    a.rawSourceRef = { url: 'https://a.example/SKILL.md' }
    const md = renderMergedMarkdown([a], '2026-04-22T00:00:00Z')
    expect(md).toContain('a: https://a.example/SKILL.md')
  })

  it('part D stub 指向 production prompt 路徑、不指已廢路徑', () => {
    const d = digest('a', [{ whenToApply: '央行升息' }])
    const md = renderMergedMarkdown([d], '2026-04-22T00:00:00Z')
    // production prompt 集中在 apps/server/src/prompts/
    expect(md).toContain('apps/server/src/prompts/')
    expect(md).not.toContain('apps/server/src/agents/')
    // 舊路徑不應再出現
    expect(md).not.toContain('apps/api/src/lib/brief/prompts.ts')
  })
})

describe('mergeDigests JSON output', () => {
  it('should return MergedDraft alongside markdown', () => {
    const a = digest('source-a', [{ whenToApply: 'x' }])
    a.vocabulary = [{ id: 'aaaa0001', preferred: 'p', avoid: ['av'], reason: 'r' }]
    const b = digest('source-b', [{ whenToApply: 'y' }])
    const result = mergeDigests([a, b])
    expect(typeof result.markdown).toBe('string')
    expect(MergedDraftSchema.safeParse(result.draft).success).toBe(true)
    expect(result.draft.frames.length).toBeGreaterThanOrEqual(1)
    expect(result.draft.vocabulary.some(v => v.sourceSlug === 'source-a')).toBe(true)
  })

  it('should preserve sourceSlug per item', () => {
    const a = digest('source-a', [{ whenToApply: 'p' }])
    const b = digest('source-b', [{ whenToApply: 'q' }])
    const { draft } = mergeDigests([a, b])
    const slugs = draft.frames.flatMap(g => g.items).map(i => i.sourceSlug)
    expect(slugs).toContain('source-a')
    expect(slugs).toContain('source-b')
  })

  it('draft 的每條框架保留 digest 帶來的出處、引述來源與出處不明標記', () => {
    const sources = [
      { url: 'https://www.youtube.com/watch?v=vidA', startSec: 10, endSec: 20 },
      { url: 'https://www.youtube.com/watch?v=vidB', startSec: 30, endSec: 40 },
    ]
    const a = digest('yt', [{ whenToApply: 'p', sources, citedSource: '美國勞工統計局', unsourcedClaim: true }])
    const { draft } = mergeDigests([a])
    expect(draft.frames[0]?.items[0]?.frame).toMatchObject({ sources, citedSource: '美國勞工統計局', unsourcedClaim: true })
  })
})

describe('renderMergedMarkdown：框架出處', () => {
  it('每條框架列出處，出處不明的另外標記', () => {
    const a = digest('yt', [
      { name: 'f1', whenToApply: 'p', sources: [{ url: 'https://www.youtube.com/watch?v=vidA', startSec: 10, endSec: 20 }], unsourcedClaim: true },
      { name: 'f2', whenToApply: 'zzzzzz', citedSource: '美國勞工統計局' },
    ])
    const md = renderMergedMarkdown([a], '2026-04-22T00:00:00Z')
    expect(md).toContain('  sources: https://www.youtube.com/watch?v=vidA&t=10s（0:10–0:20）\n  citedSource: 出處不明')
    expect(md).toContain('  sources: https://example.com/yt\n  citedSource: 美國勞工統計局')
  })
})

describe('mergeDigests：軌跡與方法', () => {
  const trajectory = {
    id: 'E1-T1',
    episodeId: 'epA',
    url: 'https://www.youtube.com/watch?v=epA',
    publishedAt: null,
    topic: '美元與流動性',
    steps: [{ quote: '漲得太快', sec: 65, move: '注意到異常', why: null }, { quote: '是不是缺錢', sec: 130, move: '提出另一種解釋', why: '看好經濟說不通' }],
  }
  const source = { url: 'https://www.youtube.com/watch?v=epA', startSec: 65, endSec: 130, publishedAt: null }
  const method = { id: 'm1', name: '列對立假說', description: '先列另一種解釋。', whenToUse: '走勢與說法對不上時', evidence: [{ trajectoryId: 'E1-T1', steps: [1, 2], source }, { trajectoryId: 'E2-T1', steps: [1], source: { ...source, url: 'https://www.youtube.com/watch?v=epB' } }] }
  const yt: Digest = { sourceSlug: 'yt', sourceKind: 'yt-transcript', generatedAt: '2026-04-22T00:00:00Z', analystFrames: [], analysisChecks: [], vocabulary: [], trajectories: [trajectory], methods: [method], rawSourceRef: {} }

  it('draft 同時帶逐字稿來源的軌跡、方法與 light 來源的框架，各自保留來源', () => {
    const { draft } = mergeDigests([yt, digest('skill', [{ name: 'f1' }])])
    expect(draft.trajectories).toEqual([{ id: 'E1-T1', sourceSlug: 'yt', trajectory }])
    expect(draft.methods).toEqual([{ id: 'm1', sourceSlug: 'yt', method }])
    expect(draft.frames.flatMap(g => g.items.map(i => i.sourceSlug))).toEqual(['skill'])
  })

  it('markdown 列出方法的依據連結與軌跡的每一步', () => {
    const { markdown } = mergeDigests([yt])
    expect(markdown).toContain('## Part F: Methods')
    expect(markdown).toContain('- [from: yt] **列對立假說**')
    expect(markdown).toContain('E1-T1 第 1、2 步：https://www.youtube.com/watch?v=epA&t=65s')
    expect(markdown).toContain('## Part G: Trajectories')
    expect(markdown).toContain('### [from: yt] E1-T1 美元與流動性')
    expect(markdown).toContain('2. [2:10] 提出另一種解釋（看好經濟說不通）「是不是缺錢」')
  })

  it('逐字稿來源一條軌跡都沒有時照樣合併，不丟錯', () => {
    const { draft } = mergeDigests([{ ...yt, trajectories: [], methods: [] }])
    expect([draft.frames, draft.trajectories, draft.methods]).toEqual([[], [], []])
  })

  it('沒有軌跡與方法時兩段寫明沒有', () => {
    const { markdown } = mergeDigests([digest('skill', [{ name: 'f1' }])])
    expect(markdown).toContain('(no methods)')
    expect(markdown).toContain('(no trajectories)')
  })
})
