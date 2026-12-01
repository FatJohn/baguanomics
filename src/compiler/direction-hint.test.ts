import type { CollectedFrame } from './collect.js'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parsePromptSpec } from '../spec/parse-spec.js'
import { directionHintDetector, unionDirectionHintTerms } from './direction-hint.js'

const here = dirname(fileURLToPath(import.meta.url))
const specPath = resolve(here, '../__fixtures__/specs/synthesizer.md')
const detectDirectionHints = directionHintDetector(parsePromptSpec(readFileSync(specPath, 'utf-8'), specPath).directionHintTerms)

type SampleFrame = Pick<CollectedFrame, 'id' | 'name' | 'whenToApply' | 'description' | 'questions'>
const samples = JSON.parse(readFileSync(resolve(here, '__fixtures__/direction-hint-samples.json'), 'utf-8')) as {
  reject: SampleFrame[]
  accept: SampleFrame[]
}

function frame(over: Partial<CollectedFrame>): CollectedFrame {
  return {
    id: 'f',
    sourceSlug: 's',
    name: '名稱',
    description: '說明',
    whenToApply: '時機',
    questions: [],
    sources: [],
    citedSource: null,
    unsourcedClaim: false,
    ...over,
  }
}

describe('detectDirectionHints：2026-11-28 實跑樣本', () => {
  it.each(samples.reject.map(s => [s.name, s] as const))('不該併入的「%s」被標記', (_name, s) => {
    expect(detectDirectionHints(frame(s)).length).toBeGreaterThan(0)
  })

  it.each(samples.accept.map(s => [s.name, s] as const))('可併入的「%s」不被標記', (_name, s) => {
    expect(detectDirectionHints(frame(s))).toEqual([])
  })

  it('樣本是三條不該併入、五條可併入', () => {
    expect([samples.reject.length, samples.accept.length]).toEqual([3, 5])
  })
})

describe('detectDirectionHints：理由', () => {
  it('理由寫出命中的詞與所在的那一句', () => {
    const f = frame({ description: '缺口先收斂。因此價格仍在上漲時也可能已有見頂風險。其他說明。' })
    expect(detectDirectionHints(f)).toEqual(['「見頂」：因此價格仍在上漲時也可能已有見頂風險。'])
  })

  it('whenToApply 與 questions 裡的詞也算，問句保留問號', () => {
    expect(detectDirectionHints(frame({ whenToApply: '判斷歷史築底條件時' }))).toEqual(['「築底」：判斷歷史築底條件時'])
    expect(detectDirectionHints(frame({ questions: ['價格見頂的時點估計範圍是多少？'] }))).toEqual(['「見頂」：價格見頂的時點估計範圍是多少？'])
  })

  it('同一個詞出現多次只列第一句；不同的詞各列一次', () => {
    const f = frame({ description: '事後修復。再次修復。導出更大跌幅的路徑。', questions: ['修復多快？'] })
    expect(detectDirectionHints(f)).toEqual(['「修復」：事後修復。', '「更大跌幅」：導出更大跌幅的路徑。'])
  })

  it('單看會在已上線框架出現的詞（反彈、跌幅、轉向、走勢）不標記', () => {
    const f = frame({ description: '反彈並非基本面轉好。股價跌幅導致本益比下降。物流邏輯轉向。價格走勢一致。' })
    expect(detectDirectionHints(f)).toEqual([])
  })
})

describe('directionHintDetector：詞表來自參數', () => {
  it('只標參數給的詞', () => {
    const f = frame({ description: '價格在缺口收斂前達到高點。也可能已有見頂風險。' })
    expect(directionHintDetector(['高點'])(f)).toEqual(['「高點」：價格在缺口收斂前達到高點。'])
    expect(directionHintDetector([])(f)).toEqual([])
  })
})

describe('unionDirectionHintTerms', () => {
  const base = { agent: 'a', frameStyle: 'analyst' as const, prompts: [], forbiddenPhrases: [], garnishTerms: [] }

  it('取各規格檔走向暗示詞的聯集，保留首次出現的順序', () => {
    expect(unionDirectionHintTerms([
      { ...base, directionHintTerms: ['見頂', '修復'] },
      { ...base, frameStyle: 'none', directionHintTerms: [] },
      { ...base, directionHintTerms: ['修復', '補跌'] },
    ])).toEqual(['見頂', '修復', '補跌'])
  })
})
