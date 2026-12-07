import { describe, expect, it } from 'vitest'
import { CustomSourceConfigSchema, DigestSchema, MergedDraftSchema, SkillSourceConfigSchema, SourceKindSchema, SourceSpecSchema, YtSourceConfigSchema } from './types.js'

describe('digestSchema', () => {
  it('accepts minimal valid digest with required fields', () => {
    const input = {
      sourceSlug: 'skill-foo',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-22T10:00:00Z',
      analystFrames: [{
        id: 'a1b2c3d4',
        name: '5-phase scoping',
        description: 'Walks through 5 phases of scoping.',
        whenToApply: '新聞提到央行政策改變時',
        questions: ['Q1', 'Q2', 'Q3'],
        sources: [{ url: 'https://example.com' }],
        citedSource: null,
        unsourcedClaim: false,
      }],
      rawSourceRef: { url: 'https://example.com' },
    }
    const parsed = DigestSchema.parse(input)
    expect(parsed.analysisChecks).toEqual([])
    expect(parsed.vocabulary).toEqual([])
  })

  it.each(['yt-transcript', 'podcast-rss'])('accepts a %s digest with no frames: transcript sources produce trajectories and methods instead', (sourceKind) => {
    const parsed = DigestSchema.parse({ sourceSlug: 's', sourceKind, generatedAt: '2026-04-22T10:00:00Z', analystFrames: [], rawSourceRef: {} })
    expect(parsed.trajectories).toEqual([])
    expect(parsed.methods).toEqual([])
  })

  it('rejects a trajectory with a single step and a method backed by one evidence entry', () => {
    const base = { sourceSlug: 's', sourceKind: 'yt-transcript', generatedAt: '2026-04-22T10:00:00Z', analystFrames: [], rawSourceRef: {} }
    const step = { quote: 'q', sec: 1, move: 'm', why: null }
    expect(DigestSchema.safeParse({ ...base, trajectories: [{ id: 'E1-T1', episodeId: 'e', url: 'https://x.test', publishedAt: null, topic: 't', steps: [step] }] }).success).toBe(false)
    const evidence = { trajectoryId: 'E1-T1', steps: [1], source: { url: 'https://x.test', startSec: 1, endSec: 1 } }
    expect(DigestSchema.safeParse({ ...base, methods: [{ id: 'a', name: 'n', description: 'd', whenToUse: 'w', evidence: [evidence] }] }).success).toBe(false)
    expect(DigestSchema.safeParse({ ...base, methods: [{ id: 'a', name: 'n', description: 'd', whenToUse: 'w', evidence: [evidence, evidence] }] }).success).toBe(true)
  })

  it.each(['skill-markdown', 'custom-text'])('rejects a %s digest with zero analystFrames', (sourceKind) => {
    expect(() => DigestSchema.parse({ sourceSlug: 's', sourceKind, generatedAt: '2026-04-22T10:00:00Z', analystFrames: [], rawSourceRef: {} })).toThrow()
  })

  it('rejects digest with zero analystFrames (min 1)', () => {
    const input = {
      sourceSlug: 'skill-foo',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-22T10:00:00Z',
      analystFrames: [],
      rawSourceRef: { url: 'https://example.com' },
    }
    expect(() => DigestSchema.parse(input)).toThrow()
  })

  it('rejects digest with invalid generatedAt (not ISO)', () => {
    const input = {
      sourceSlug: 'x',
      sourceKind: 'skill-markdown',
      generatedAt: 'not-iso',
      analystFrames: [{ id: 'a1b2c3d4', name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://example.com' }], citedSource: null, unsourcedClaim: false }],
      rawSourceRef: { url: 'https://x.com' },
    }
    expect(() => DigestSchema.parse(input)).toThrow()
  })

  it('accepts full digest including analysisChecks / vocabulary / compliance', () => {
    const input = {
      sourceSlug: 'yt-kol',
      sourceKind: 'yt-transcript',
      generatedAt: '2026-04-22T10:00:00Z',
      analystFrames: [{ id: 'a1b2c3d4', name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://example.com' }], citedSource: null, unsourcedClaim: false }],
      analysisChecks: [{ name: 'ratio-check', purpose: 'sanity', inputsNeeded: ['P/E'] }],
      vocabulary: [{ id: 'e5f6a7b8', preferred: '配置比重提升', avoid: ['增持'], reason: '投信投顧法' }],
      compliance: { redFlags: [{ id: 'c9d0e1f2', rule: 'no tickers' }], suggestedDisclaimer: 'not advice' },
      rawSourceRef: { url: 'https://example.com', commitSha: 'abc123' },
    }
    const parsed = DigestSchema.parse(input)
    expect(parsed.analysisChecks).toHaveLength(1)
    expect(parsed.vocabulary).toHaveLength(1)
    expect(parsed.compliance?.redFlags[0]?.rule).toBe('no tickers')
  })

  it('rejects digest with malformed rawSourceRef.url', () => {
    const input = {
      sourceSlug: 'x',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-22T10:00:00Z',
      analystFrames: [{ id: 'a1b2c3d4', name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://example.com' }], citedSource: null, unsourcedClaim: false }],
      rawSourceRef: { url: 'not-a-url' },
    }
    expect(() => DigestSchema.parse(input)).toThrow()
  })

  it('accepts null rawSourceRef.url / localPath / commitSha (normalizes to undefined)', () => {
    const input = {
      sourceSlug: 'x',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-22T10:00:00Z',
      analystFrames: [{ id: 'a1b2c3d4', name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://example.com' }], citedSource: null, unsourcedClaim: false }],
      rawSourceRef: { url: null, localPath: null, commitSha: null },
    }
    const parsed = DigestSchema.parse(input)
    expect(parsed.rawSourceRef.url).toBeUndefined()
    expect(parsed.rawSourceRef.localPath).toBeUndefined()
    expect(parsed.rawSourceRef.commitSha).toBeUndefined()
  })

  it('accepts null compliance.suggestedDisclaimer (normalizes to undefined)', () => {
    const input = {
      sourceSlug: 'x',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-22T10:00:00Z',
      analystFrames: [{ id: 'a1b2c3d4', name: 'n', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://example.com' }], citedSource: null, unsourcedClaim: false }],
      compliance: { redFlags: [], suggestedDisclaimer: null },
      rawSourceRef: { url: 'https://x.com' },
    }
    const parsed = DigestSchema.parse(input)
    expect(parsed.compliance?.suggestedDisclaimer).toBeUndefined()
  })
})

describe('sourceKindSchema', () => {
  it.each(['yt-transcript', 'skill-markdown', 'custom-text'])('accepts %s', (kind) => {
    expect(SourceKindSchema.parse(kind)).toBe(kind)
  })

  it('rejects unknown kind', () => {
    expect(() => SourceKindSchema.parse('pdf')).toThrow()
  })

  it('accepts podcast-rss', () => {
    expect(SourceKindSchema.parse('podcast-rss')).toBe('podcast-rss')
  })
})

describe('sourceSpecSchema', () => {
  it('accepts a skill-markdown spec', () => {
    const spec = {
      kind: 'skill-markdown',
      slug: 'skill-x',
      displayName: 'X',
      pipeline: 'light',
      config: { repoOwner: 'a', repoName: 'b', skillPath: 'c/d.md' },
    }
    expect(SourceSpecSchema.parse(spec).slug).toBe('skill-x')
  })

  it('rejects spec with empty slug', () => {
    const spec = { kind: 'skill-markdown', slug: '', displayName: 'X', pipeline: 'light', config: {} }
    expect(() => SourceSpecSchema.parse(spec)).toThrow()
  })
})

describe('ytSourceConfigSchema', () => {
  it('defaults count to 5 when omitted', () => {
    const parsed = YtSourceConfigSchema.parse({ playlistUrl: 'https://youtube.com/a' })
    expect(parsed.count).toBe(5)
  })

  it('rejects non-URL playlistUrl', () => {
    expect(() => YtSourceConfigSchema.parse({ playlistUrl: 'not-a-url' })).toThrow()
  })

  it('keeps videoIds pinned on a playlist source', () => {
    const parsed = YtSourceConfigSchema.parse({ playlistUrl: 'https://youtube.com/a', count: 3, videoIds: ['v1', 'v3'] })
    expect(parsed.videoIds).toEqual(['v1', 'v3'])
  })
})

describe('skillSourceConfigSchema', () => {
  it('defaults ref to main', () => {
    const parsed = SkillSourceConfigSchema.parse({ repoOwner: 'a', repoName: 'b', skillPath: 'c.md' })
    expect(parsed.ref).toBe('main')
  })
})

describe('customSourceConfigSchema', () => {
  it('requires filePath', () => {
    expect(() => CustomSourceConfigSchema.parse({})).toThrow()
  })
})

describe('mergedDraftSchema', () => {
  it('should accept valid merged draft', () => {
    const valid = {
      generatedAt: '2026-04-25T00:00:00Z',
      sources: [{ slug: 's1', kind: 'skill-markdown', displayName: 'S1', pipeline: 'light', config: {} }],
      frames: [{
        groupKey: '央行政策改變時',
        items: [{ id: 'abcd1234', sourceSlug: 's1', frame: { id: 'abcd1234', name: 'f', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://example.com' }], citedSource: null, unsourcedClaim: false } }],
      }],
      vocabulary: [{ id: 'beef0001', sourceSlug: 's1', entry: { id: 'beef0001', preferred: 'p', avoid: ['a'], reason: 'r' } }],
      redFlags: [{ id: 'face0001', sourceSlug: 's1', entry: { id: 'face0001', rule: 'r' } }],
      rawSourceRefs: [{ sourceSlug: 's1', ref: { url: 'http://example.com' } }],
    }
    expect(MergedDraftSchema.safeParse(valid).success).toBe(true)
  })

  it('舊 run 的 draft 沒有軌跡與方法欄位時補成空陣列', () => {
    const parsed = MergedDraftSchema.parse({ generatedAt: '2026-04-25T00:00:00Z', sources: [], frames: [], vocabulary: [], redFlags: [], rawSourceRefs: [] })
    expect(parsed.trajectories).toEqual([])
    expect(parsed.methods).toEqual([])
  })

  it('框架沒有出處時不收', () => {
    const frame = { id: 'abcd1234', name: 'f', description: 'd', whenToApply: 'w', questions: ['q'], sources: [], citedSource: null, unsourcedClaim: false }
    const draft = { generatedAt: '2026-04-25T00:00:00Z', sources: [], frames: [{ groupKey: 'k', items: [{ id: 'abcd1234', sourceSlug: 's', frame }] }], vocabulary: [], redFlags: [], rawSourceRefs: [] }
    expect(MergedDraftSchema.safeParse(draft).success).toBe(false)
  })

  it('出處的 endSec 小於 startSec 時不收', () => {
    const frame = { id: 'abcd1234', name: 'f', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://x.test', startSec: 300, endSec: 60 }], citedSource: null, unsourcedClaim: false }
    const draft = { generatedAt: '2026-04-25T00:00:00Z', sources: [], frames: [{ groupKey: 'k', items: [{ id: 'abcd1234', sourceSlug: 's', frame }] }], vocabulary: [], redFlags: [], rawSourceRefs: [] }
    expect(MergedDraftSchema.safeParse(draft).success).toBe(false)
  })

  it('出處只給 startSec 沒給 endSec 時不收', () => {
    const frame = { id: 'abcd1234', name: 'f', description: 'd', whenToApply: 'w', questions: ['q'], sources: [{ url: 'https://x.test', startSec: 1 }], citedSource: null, unsourcedClaim: false }
    const draft = { generatedAt: '2026-04-25T00:00:00Z', sources: [], frames: [{ groupKey: 'k', items: [{ id: 'abcd1234', sourceSlug: 's', frame }] }], vocabulary: [], redFlags: [], rawSourceRefs: [] }
    expect(MergedDraftSchema.safeParse(draft).success).toBe(false)
  })

  it('should reject when frames items missing id', () => {
    const invalid = {
      generatedAt: '2026-04-25T00:00:00Z',
      sources: [],
      frames: [{ groupKey: 'k', items: [{ sourceSlug: 's', frame: { name: 'f' } }] }], // missing id
      vocabulary: [],
      redFlags: [],
      rawSourceRefs: [],
    }
    expect(MergedDraftSchema.safeParse(invalid).success).toBe(false)
  })
})

describe('digestSchema (id fields)', () => {
  const baseFrame = {
    name: 'foo',
    description: 'd',
    whenToApply: 'w',
    questions: ['q1'],
    sources: [{ url: 'https://example.com' }],
    citedSource: null,
    unsourcedClaim: false,
  }

  it('should require id on each frame', () => {
    const result = DigestSchema.safeParse({
      sourceSlug: 's',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-25T00:00:00Z',
      analystFrames: [baseFrame], // missing id
      vocabulary: [],
      rawSourceRef: {},
    })
    expect(result.success).toBe(false)
  })

  it('should accept frame with id', () => {
    const result = DigestSchema.safeParse({
      sourceSlug: 's',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-25T00:00:00Z',
      analystFrames: [{ id: 'abcd1234', ...baseFrame }],
      vocabulary: [],
      rawSourceRef: {},
    })
    expect(result.success).toBe(true)
  })

  it('should require id on each vocab entry', () => {
    const result = DigestSchema.safeParse({
      sourceSlug: 's',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-25T00:00:00Z',
      analystFrames: [{ id: 'abcd1234', ...baseFrame }],
      vocabulary: [{ preferred: 'p', avoid: ['a'], reason: 'r' }], // missing id
      rawSourceRef: {},
    })
    expect(result.success).toBe(false)
  })

  it('should require id on each redFlag', () => {
    const result = DigestSchema.safeParse({
      sourceSlug: 's',
      sourceKind: 'skill-markdown',
      generatedAt: '2026-04-25T00:00:00Z',
      analystFrames: [{ id: 'abcd1234', ...baseFrame }],
      vocabulary: [],
      compliance: { redFlags: [{ rule: 'x' }] }, // missing id
      rawSourceRef: {},
    })
    expect(result.success).toBe(false)
  })
})
