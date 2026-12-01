/**
 * 讀 suanomics 的「目標 prompt 規格」檔（docs/prompt-specs/<agent>.md）。
 * 格式由 suanomics 的產生器決定；這裡只認下列結構，認不出就丟錯，不猜：
 * - `- agent: \`<name>\``、`- frame-style: \`<style>\`` 兩行基本資料
 * - `## 現行 prompt` 底下每個 `### \`<EXPORT_NAME>\`` 接一個至少五個反引號的 text fence
 * - `### 禁用語`、`### 抽象評價贅詞` 底下的 `- ` 條列
 * - `### 走向暗示詞` 底下的 `- ` 條列；frame-style 不是 `none` 的規格檔必須有這段且至少一條
 */

export const FRAME_STYLES = ['decomposer', 'analyst', 'synthesizer', 'none'] as const
export type FrameStyle = (typeof FRAME_STYLES)[number]

export interface SpecPrompt {
  name: string
  text: string
}

export interface PromptSpec {
  agent: string
  frameStyle: FrameStyle
  prompts: SpecPrompt[]
  forbiddenPhrases: string[]
  garnishTerms: string[]
  directionHintTerms: string[]
}

function meta(lines: string[], key: string, file: string): string {
  const re = new RegExp(`^- ${key}: \`([^\`]+)\`$`)
  for (const line of lines) {
    const m = line.match(re)
    if (m?.[1])
      return m[1]
  }
  throw new Error(`${file}: 找不到 \`- ${key}: \`...\`\` 這行`)
}

function isFrameStyle(v: string): v is FrameStyle {
  return (FRAME_STYLES as readonly string[]).includes(v)
}

function closesFence(line: string, open: string): boolean {
  const t = line.trim()
  return /^`+$/.test(t) && t.length >= open.length
}

// prompt 全文裡常有 `#` 標題與條列，標記每一行是否落在 fence 內（含開頭與收尾行），找段落時跳過。
function fencedLines(lines: string[]): boolean[] {
  const fenced: boolean[] = []
  let open: string | null = null
  for (const line of lines) {
    const ticks = line.match(/^(`{3,})/)?.[1]
    if (open === null) {
      if (ticks)
        open = ticks
      fenced.push(ticks !== undefined)
    }
    else {
      fenced.push(true)
      if (closesFence(line, open))
        open = null
    }
  }
  return fenced
}

function sectionRange(lines: string[], fenced: boolean[], heading: string): [number, number] | null {
  const start = lines.findIndex((l, i) => l === heading && !fenced[i])
  if (start < 0)
    return null
  const level = heading.match(/^#+/)?.[0].length ?? 2
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i]?.match(/^(#+) /)
    if (!fenced[i] && m?.[1] && m[1].length <= level) {
      end = i
      break
    }
  }
  return [start + 1, end]
}

function bullets(lines: string[], fenced: boolean[], heading: string): string[] {
  const range = sectionRange(lines, fenced, heading)
  if (!range)
    return []
  const out: string[] = []
  for (let i = range[0]; i < range[1]; i++) {
    const line = lines[i] ?? ''
    if (!fenced[i] && line.startsWith('- '))
      out.push(line.slice(2))
  }
  return out
}

const DIRECTION_HINT_HEADING = '### 走向暗示詞'

function parseDirectionHintTerms(lines: string[], fenced: boolean[], frameStyle: FrameStyle, file: string): string[] {
  if (frameStyle === 'none')
    return bullets(lines, fenced, DIRECTION_HINT_HEADING)
  if (!sectionRange(lines, fenced, DIRECTION_HINT_HEADING))
    throw new Error(`${file}: 找不到「${DIRECTION_HINT_HEADING}」段`)
  // 詞表用 includes 比對，空字串會讓每條框架都被標記，所以空白條列丟錯而不是略過。
  const terms = bullets(lines, fenced, DIRECTION_HINT_HEADING).map(t => t.trim())
  if (terms.includes(''))
    throw new Error(`${file}: 「${DIRECTION_HINT_HEADING}」段有空白條列`)
  if (terms.length === 0)
    throw new Error(`${file}: 「${DIRECTION_HINT_HEADING}」段沒有 \`- \` 條列`)
  return terms
}

function parsePrompts(lines: string[], fenced: boolean[], file: string): SpecPrompt[] {
  const range = sectionRange(lines, fenced, '## 現行 prompt')
  if (!range)
    throw new Error(`${file}: 找不到「## 現行 prompt」段`)
  const prompts: SpecPrompt[] = []
  for (let i = range[0]; i < range[1]; i++) {
    const name = lines[i]?.match(/^### `([^`]+)`$/)?.[1]
    if (!name)
      continue
    const fenceLine = lines.slice(i + 1).findIndex(l => l.trim() !== '') + i + 1
    const fence = lines[fenceLine]?.match(/^(`{5,})text$/)?.[1]
    if (!fence)
      throw new Error(`${file}: ${name} 後面要接至少五個反引號的 text fence`)
    const close = lines.findIndex((l, j) => j > fenceLine && closesFence(l, fence))
    if (close < 0)
      throw new Error(`${file}: ${name} 的 fence 沒有收尾`)
    prompts.push({ name, text: lines.slice(fenceLine + 1, close).join('\n') })
    i = close
  }
  return prompts
}

export function parsePromptSpec(markdown: string, file = 'spec'): PromptSpec {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const fenced = fencedLines(lines)
  const frameStyle = meta(lines, 'frame-style', file)
  if (!isFrameStyle(frameStyle))
    throw new Error(`${file}: frame-style 要是 ${FRAME_STYLES.join('／')}，收到 ${frameStyle}`)
  return {
    agent: meta(lines, 'agent', file),
    frameStyle,
    prompts: parsePrompts(lines, fenced, file),
    forbiddenPhrases: bullets(lines, fenced, '### 禁用語'),
    garnishTerms: bullets(lines, fenced, '### 抽象評價贅詞'),
    directionHintTerms: parseDirectionHintTerms(lines, fenced, frameStyle, file),
  }
}
