import type { CollectedFrame } from './collect.js'

/**
 * 標出暗示價格走向的框架：名稱、適用時機、說明或問題裡出現下列詞，就回傳詞與所在的那一句。
 * 這是本工具自己的規則，suanomics 規格檔還沒有這一段；規格檔加上後改從 --specs 讀，刪掉這份詞表。
 * 詞表只收預告轉折或後續路徑的詞：反彈、跌幅、轉向、走勢這類單字詞在 suanomics 已上線的框架裡
 * 用來描述機制（例如「技術性假反彈」），收進來會把它們一起標掉。
 */
const DIRECTION_HINT_TERMS = ['見頂', '見底', '觸頂', '觸底', '築底', '落底', '修復', '更大跌幅', '補跌']

function sentences(f: CollectedFrame): string[] {
  return [f.name, f.whenToApply, f.description, ...f.questions]
    .flatMap(text => text.match(/[^。！？\n]+[。！？]?/g) ?? [])
    .map(s => s.trim())
}

export function detectDirectionHints(f: CollectedFrame): string[] {
  const all = sentences(f)
  return DIRECTION_HINT_TERMS.flatMap((term) => {
    const hit = all.find(s => s.includes(term))
    return hit === undefined ? [] : [`「${term}」：${hit}`]
  })
}
