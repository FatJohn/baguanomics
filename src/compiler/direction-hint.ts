import type { PromptSpec } from '../spec/parse-spec.js'
import type { CollectedFrame } from './collect.js'
import type { DirectionHintDetector } from './research-block.js'

function sentences(f: CollectedFrame): string[] {
  return [f.name, f.whenToApply, f.description, ...f.questions]
    .flatMap(text => text.match(/[^。！？\n]+[。！？]?/g) ?? [])
    .map(s => s.trim())
}

/** 標出暗示價格走向的框架：名稱、適用時機、說明或問題裡出現 terms 的詞，就回傳詞與所在的那一句。 */
export function directionHintDetector(terms: readonly string[]): DirectionHintDetector {
  return (f) => {
    const all = sentences(f)
    return terms.flatMap((term) => {
      const hit = all.find(s => s.includes(term))
      return hit === undefined ? [] : [`「${term}」：${hit}`]
    })
  }
}

/**
 * compile 用的走向暗示詞：各規格檔的詞取聯集。項目不分 agent，同一條框架只標一次，
 * 所以不能逐份規格檔各用各的詞表；suanomics 端非 none 的規格檔都帶同一份清單。
 */
export function unionDirectionHintTerms(specs: readonly PromptSpec[]): string[] {
  return [...new Set(specs.flatMap(s => s.directionHintTerms))]
}
