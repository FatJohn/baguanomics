import { ZodError } from 'zod'
import { LlmOutputError } from '../llm.js'

/** 模型輸出通過 schema 但內容不能用（例如全部片段對不上原文）；跟 schema 不符一樣可重試。 */
export class GapOutputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GapOutputError'
  }
}

/** 只重試模型輸出的問題；網路錯誤由 AI SDK 自己重試，花費上限要立刻停。 */
export async function withOutputRetries<T>(attempts: number, run: () => Promise<T>): Promise<T> {
  let lastErr: unknown = new Error('no attempts')
  for (let i = 0; i < attempts; i++) {
    try {
      return await run()
    }
    catch (err) {
      if (!(err instanceof ZodError || err instanceof LlmOutputError || err instanceof GapOutputError))
        throw err
      lastErr = err
    }
  }
  throw lastErr
}

export function complianceClause(forbiddenPhrases: readonly string[]): string {
  return `【台灣投信投顧法合規紅線】
1. 不得輸出個股 ticker（4-6 碼數字）或公司名加方向性觀點的組合，只寫到產業與總經層級
2. 禁用詞（任何情境均不得出現在你自己寫的文字裡）：${forbiddenPhrases.map(p => `「${p}」`).join('、')}`
}

/** 比對原文時忽略所有空白：報告與字幕的斷行、全半形空白都不是內容差異。 */
export function squash(s: string): string {
  return s.replace(/\s+/g, '')
}
