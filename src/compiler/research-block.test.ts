import type { PromptSpec } from '../spec/parse-spec.js'
import type { MergedDraft } from '../types.js'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MergedDraftSchema } from '../types.js'
import { buildResearchBlock } from './research-block.js'

const here = dirname(fileURLToPath(import.meta.url))
const baseDraft = MergedDraftSchema.parse(JSON.parse(
  readFileSync(resolve(here, '__fixtures__/sample-merged-draft.json'), 'utf-8'),
))

function spec(over: Partial<PromptSpec> = {}): PromptSpec {
  return { agent: 'a', frameStyle: 'analyst', prompts: [], forbiddenPhrases: ['建議買'], garnishTerms: [], ...over }
}

function withFrameDescription(draft: MergedDraft, description: string): MergedDraft {
  const clone = structuredClone(draft)
  const item = clone.frames[0]?.items[0]
  if (item)
    item.frame.description = description
  return clone
}

function withFrame(draft: MergedDraft, index: number, over: Partial<MergedDraft['frames'][number]['items'][number]['frame']>): MergedDraft {
  const clone = structuredClone(draft)
  const item = clone.frames[0]?.items[index]
  if (item)
    Object.assign(item.frame, over)
  return clone
}

function withVocab(draft: MergedDraft, preferred: string[]): MergedDraft {
  const clone = structuredClone(draft)
  clone.vocabulary = preferred.map((p, i) => ({ id: `v${i}`, sourceSlug: 's', entry: { id: `v${i}`, preferred: p, avoid: [], reason: 'r' } }))
  return clone
}

describe('buildResearchBlock：依 frame-style 渲染', () => {
  it('analyst：列 description 與 questions，不列 whenToApply 與 Red Flags', () => {
    const { text } = buildResearchBlock(baseDraft, spec({ frameStyle: 'analyst' }))
    expect(text.startsWith('## 研究素材補充（baguanomics）')).toBe(true)
    expect(text).toContain('### [from: skill-financial-analyst] 5-phase scoping workflow')
    expect(text).toContain('  - 哪些 sector 直接受衝擊？')
    expect(text).not.toContain('**whenToApply**')
    expect(text).not.toContain('### Red Flags')
  })

  it('decomposer：多列 whenToApply', () => {
    const { text } = buildResearchBlock(baseDraft, spec({ frameStyle: 'decomposer' }))
    expect(text).toContain('**whenToApply**: 央行政策改變時')
    expect(text).toContain('questions:')
  })

  it('synthesizer：列 Red Flags，不列 questions', () => {
    const { text } = buildResearchBlock(baseDraft, spec({ frameStyle: 'synthesizer' }))
    expect(text).toContain('### Red Flags\n- [from: skill-financial-analyst] 個股 ticker + 方向性動詞 — 禁')
    expect(text).not.toContain('questions:')
  })
})

describe('buildResearchBlock：合規過濾', () => {
  it('frame 含規格檔禁用語時整條丟掉並計數', () => {
    const draft = withFrameDescription(baseDraft, '遇到升息就建議買')
    const block = buildResearchBlock(draft, spec())
    expect(block.droppedFrames).toBe(1)
    expect(block.text).not.toContain('5-phase scoping workflow')
    expect(block.text).toContain('ratio-check')
  })

  it('frame 含個股加方向性動詞時整條丟掉', () => {
    const block = buildResearchBlock(withFrameDescription(baseDraft, '台積電看多'), spec())
    expect(block.droppedFrames).toBe(1)
  })

  it('引述來源含禁用語時整條丟掉', () => {
    const block = buildResearchBlock(withFrame(baseDraft, 0, { citedSource: '某券商建議買' }), spec())
    expect(block.droppedFrames).toBe(1)
  })

  it('禁用語清單來自規格檔：同一段文字換一份清單就不丟', () => {
    const draft = withFrameDescription(baseDraft, '遇到升息就建議買')
    expect(buildResearchBlock(draft, spec({ forbiddenPhrases: ['別的詞'] })).droppedFrames).toBe(0)
  })

  it('術語含禁用語時丟掉並計數，其餘列出', () => {
    const block = buildResearchBlock(withVocab(baseDraft, ['殖利率曲線', '建議買進']), spec())
    expect(block.droppedTerms).toBe(1)
    expect(block.text).toContain('下列精準術語在真正貼切時可用（不強迫、不灌水）：殖利率曲線。')
  })

  it('規格檔有抽象評價贅詞時加禁止贅尾那行，且贅詞不當術語列出', () => {
    const block = buildResearchBlock(withVocab(baseDraft, ['值得關注', '殖利率曲線']), spec({ garnishTerms: ['值得關注'] }))
    expect(block.text).toContain('嚴禁固定贅尾：不要把抽象評價詞（值得關注）')
    expect(block.text).toContain('：殖利率曲線。')
    expect(block.droppedTerms).toBe(0)
  })
})

describe('buildResearchBlock：框架出處', () => {
  it('影片出處顯示帶時間參數的網址與起訖時間', () => {
    const draft = withFrame(baseDraft, 0, { sources: [{ url: 'https://www.youtube.com/watch?v=vidA', startSec: 75, endSec: 3725 }] })
    const { text } = buildResearchBlock(draft, spec())
    expect(text).toContain('出處：https://www.youtube.com/watch?v=vidA&t=75s（1:15–1:02:05）')
  })

  it('多集合併的框架列出每一集的出處', () => {
    const draft = withFrame(baseDraft, 0, { sources: [
      { url: 'https://www.youtube.com/watch?v=vidA', startSec: 10, endSec: 20 },
      { url: 'https://www.youtube.com/watch?v=vidB', startSec: 30, endSec: 40 },
    ] })
    const { text } = buildResearchBlock(draft, spec())
    expect(text).toContain('出處：https://www.youtube.com/watch?v=vidA&t=10s（0:10–0:20）、https://www.youtube.com/watch?v=vidB&t=30s（0:30–0:40）')
  })

  it('檔案來源的出處是檔案網址，不加時間參數', () => {
    const { text } = buildResearchBlock(baseDraft, spec())
    expect(text).toContain('出處：https://raw.githubusercontent.com/o/r/main/SKILL.md\n')
  })

  it('有引述來源時列出講者引述誰', () => {
    const { text } = buildResearchBlock(withFrame(baseDraft, 0, { citedSource: '美國勞工統計局' }), spec())
    expect(text).toContain('數字來源：美國勞工統計局')
  })

  it('出處不明的框架標記並計數，被合規丟掉的不算', () => {
    let draft = withFrame(baseDraft, 0, { unsourcedClaim: true, description: '遇到升息就建議買' })
    draft = withFrame(draft, 1, { unsourcedClaim: true })
    const block = buildResearchBlock(draft, spec())
    expect(block.text).toContain('數字來源：出處不明')
    expect(block.unsourcedFrames).toBe(1)
  })

  it('沒有引述來源也沒有出處不明時不列數字來源', () => {
    const block = buildResearchBlock(baseDraft, spec())
    expect(block.text).not.toContain('數字來源')
    expect(block.unsourcedFrames).toBe(0)
  })
})

describe('buildResearchBlock：沒有素材可排', () => {
  const none = { ...structuredClone(baseDraft), frames: [], vocabulary: [], redFlags: [] }

  it('draft 沒有框架、用詞、紅線時標為 empty，規格檔有贅詞清單也一樣', () => {
    expect(buildResearchBlock(none, spec()).empty).toBe(true)
    expect(buildResearchBlock(none, spec({ garnishTerms: ['韌性', '動能'] })).empty).toBe(true)
    expect(buildResearchBlock(none, spec({ frameStyle: 'synthesizer', garnishTerms: ['韌性'] })).empty).toBe(true)
  })

  it('有任何一類素材留下時不是 empty', () => {
    expect(buildResearchBlock(baseDraft, spec({ garnishTerms: ['韌性'] })).empty).toBe(false)
    expect(buildResearchBlock({ ...none, redFlags: baseDraft.redFlags }, spec({ frameStyle: 'synthesizer' })).empty).toBe(false)
    expect(buildResearchBlock({ ...none, vocabulary: baseDraft.vocabulary }, spec()).empty).toBe(false)
  })

  it('紅線只給 synthesizer 樣式：其他樣式只有紅線時仍是 empty', () => {
    expect(buildResearchBlock({ ...none, redFlags: baseDraft.redFlags }, spec()).empty).toBe(true)
  })
})
