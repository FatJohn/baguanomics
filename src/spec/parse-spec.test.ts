import { describe, expect, it } from 'vitest'
import { parsePromptSpec } from './parse-spec.js'

const FENCE = '`````'

const HINTS = '### 走向暗示詞\n\n- 見頂'

function spec(body: string, hints = HINTS): string {
  return ['# x', '', '- agent: `analyst-tier1`', '- frame-style: `analyst`', '', body, '', hints].join('\n')
}

const PROMPT = `## 現行 prompt\n\n### \`A\`\n${FENCE}text\n甲\n${FENCE}`

describe('parsePromptSpec', () => {
  it('讀出 agent、frame-style、多個 prompt 全文、禁用語與贅詞', () => {
    const md = spec([
      '## 現行 prompt',
      '',
      '### `A_SYSTEM`',
      '',
      `${FENCE}text`,
      '第一行',
      '```json',
      '{}',
      '```',
      FENCE,
      '',
      '### `B_SYSTEM`',
      '',
      `${FENCE}text`,
      '乙',
      FENCE,
      '',
      '## 合規',
      '',
      '### 禁用語',
      '',
      '- 建議買',
      '- 保證獲利',
      '',
      '### 抽象評價贅詞',
      '',
      '- 值得關注',
    ].join('\n'))
    const parsed = parsePromptSpec(md)
    expect(parsed.agent).toBe('analyst-tier1')
    expect(parsed.frameStyle).toBe('analyst')
    expect(parsed.prompts).toEqual([
      { name: 'A_SYSTEM', text: '第一行\n```json\n{}\n```' },
      { name: 'B_SYSTEM', text: '乙' },
    ])
    expect(parsed.forbiddenPhrases).toEqual(['建議買', '保證獲利'])
    expect(parsed.garnishTerms).toEqual(['值得關注'])
  })

  it('prompt 內文裡的 # 與 ## 標題不會被當成段落邊界', () => {
    const md = spec([
      '## 現行 prompt',
      '',
      '### `A`',
      `${FENCE}text`,
      '# 字數預算',
      '## 輸入示例',
      '- 不是禁用語',
      FENCE,
      '',
      '### `B`',
      `${FENCE}text`,
      '乙',
      FENCE,
      '',
      '## 合規',
      '',
      '### 禁用語',
      '',
      '- 建議買',
    ].join('\n'))
    const parsed = parsePromptSpec(md)
    expect(parsed.prompts.map(p => p.name)).toEqual(['A', 'B'])
    expect(parsed.prompts[0]?.text).toBe('# 字數預算\n## 輸入示例\n- 不是禁用語')
    expect(parsed.forbiddenPhrases).toEqual(['建議買'])
  })

  it('fence 內出現與段落標題相同的行時，仍以 fence 外的標題為準', () => {
    const md = spec([
      '## 現行 prompt',
      '',
      '### `A`',
      `${FENCE}text`,
      '### 禁用語',
      '- 假的',
      FENCE,
      '',
      '### 禁用語',
      '',
      '- 真的',
    ].join('\n'))
    expect(parsePromptSpec(md).forbiddenPhrases).toEqual(['真的'])
  })

  it('收尾 fence 帶行尾空白或更長時也算收尾', () => {
    const md = spec(['## 現行 prompt', '', '### `A`', `${FENCE}text`, '甲', `${FENCE}\`  `, '', '### `B`', `${FENCE}text`, '乙', FENCE].join('\n'))
    expect(parsePromptSpec(md).prompts).toEqual([{ name: 'A', text: '甲' }, { name: 'B', text: '乙' }])
  })

  it('換行是 CRLF 時也讀得出', () => {
    const md = spec(['## 現行 prompt', '', '### `A`', `${FENCE}text`, '甲', FENCE].join('\n')).replace(/\n/g, '\r\n')
    expect(parsePromptSpec(md).prompts).toEqual([{ name: 'A', text: '甲' }])
  })

  it('現行 prompt 段沒有 prompt 時回空陣列（例如尚未移植的 agent）', () => {
    expect(parsePromptSpec(spec('## 現行 prompt\n\n尚未移植。')).prompts).toEqual([])
  })

  it('缺 agent 行時丟錯', () => {
    expect(() => parsePromptSpec('- frame-style: `none`\n\n## 現行 prompt', 'f.md')).toThrow('f.md: 找不到 `- agent:')
  })

  it('frame-style 不在清單內時丟錯', () => {
    expect(() => parsePromptSpec('- agent: `a`\n- frame-style: `weird`\n\n## 現行 prompt')).toThrow(/frame-style 要是/)
  })

  it('缺「## 現行 prompt」段時丟錯', () => {
    expect(() => parsePromptSpec(spec('## 別的'))).toThrow(/找不到「## 現行 prompt」段/)
  })

  it('prompt 標題後面不是五個以上反引號的 text fence 時丟錯', () => {
    expect(() => parsePromptSpec(spec('## 現行 prompt\n\n### `A`\n\n```text\n甲\n```'))).toThrow(/至少五個反引號/)
  })

  it('fence 沒收尾時丟錯', () => {
    expect(() => parsePromptSpec(spec(`## 現行 prompt\n\n### \`A\`\n\n${FENCE}text\n甲`))).toThrow(/沒有收尾/)
  })

  it('讀出走向暗示詞條列', () => {
    expect(parsePromptSpec(spec(PROMPT, '### 走向暗示詞\n\n- 見頂\n- 修復')).directionHintTerms).toEqual(['見頂', '修復'])
  })

  it('frame-style 為 none 的規格檔沒有走向暗示詞段時回空陣列', () => {
    expect(parsePromptSpec(`- agent: \`a\`\n- frame-style: \`none\`\n\n${PROMPT}`).directionHintTerms).toEqual([])
  })

  it('frame-style 不是 none 卻缺走向暗示詞段時丟錯並指出檔名', () => {
    expect(() => parsePromptSpec(spec(PROMPT, ''), 'specs/analyst-tier1.md'))
      .toThrow('specs/analyst-tier1.md: 找不到「### 走向暗示詞」段')
  })

  it('走向暗示詞段只出現在 prompt fence 內時不算', () => {
    const md = spec(`## 現行 prompt\n\n### \`A\`\n${FENCE}text\n### 走向暗示詞\n- 假的\n${FENCE}`, '')
    expect(() => parsePromptSpec(md, 'f.md')).toThrow('f.md: 找不到「### 走向暗示詞」段')
  })

  it('走向暗示詞段沒有條列時丟錯', () => {
    expect(() => parsePromptSpec(spec(PROMPT, '### 走向暗示詞\n\n（空）'), 'f.md')).toThrow('f.md: 「### 走向暗示詞」段沒有 `- ` 條列')
  })

  it('走向暗示詞去掉前後空白；有空白條列時丟錯', () => {
    expect(parsePromptSpec(spec(PROMPT, '### 走向暗示詞\n\n- 見頂 ')).directionHintTerms).toEqual(['見頂'])
    expect(() => parsePromptSpec(spec(PROMPT, '### 走向暗示詞\n\n- 見頂\n- '), 'f.md')).toThrow('f.md: 「### 走向暗示詞」段有空白條列')
  })
})
