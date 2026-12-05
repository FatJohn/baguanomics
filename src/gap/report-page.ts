/**
 * 從 suanomics 公開網站讀一天的開盤前講義全文。只做不帶憑證的 HTTP GET，
 * 認不出頁面結構就丟錯，不猜也不拿別天的報告充數。
 */

const SITE = 'https://suanomics.everbegin.net'
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
/** 講義正文的段落，依頁面順序；出處、線索與語音段不是講義內容。有的報告日沒有正反觀點段，所以 views 可缺。 */
const BODY_SECTIONS = [
  { pattern: 'key', required: true },
  { pattern: 'intro', required: true },
  { pattern: 'sec-\\d+', required: true },
  { pattern: 'views', required: false },
]

export interface Report {
  date: string
  title: string
  url: string
  text: string
}

export function reportUrl(date: string): string {
  return `${SITE}/d/${date}/`
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code.startsWith('#')) {
      const n = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
      return n <= 0x10FFFF ? String.fromCodePoint(n) : m
    }
    return ENTITIES[code.toLowerCase()] ?? m
  })
}

function sectionText(id: string, html: string): string {
  // 詞條是正文裡的 <button class="term">（保留字）加上 <span class="gloss"> 解釋（包 <strong> 與關閉鈕，整段去掉）；
  // gloss 裡再有 span 時非貪婪比對會切錯位置。
  if (/<span class="gloss"[^>]*>(?:(?!<\/span>)[\s\S])*<span/.test(html))
    throw new Error(`報告頁 ${id} 段的詞條裡有巢狀 span，解析器認不出這個結構`)
  const stripped = html
    .replace(/<(script|style|audio)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<span class="gloss"[\s\S]*?<\/span>/g, '')
    .replace(/<p class="(?:src|back)"[\s\S]*?<\/p>/g, '')
    .replace(/<a href="#key"[^>]*>[\s\S]*?<\/a>/g, '')
    .replace(/<\/(?:p|li|h2|h3|div)>/g, '\n')
    .replace(/<[^>]+>/g, '')
  return decodeEntities(stripped)
    .split('\n')
    .map(l => l.replace(/\s+/g, ' ').trim())
    .filter(l => l !== '')
    .join('\n')
}

export function parseReportHtml(html: string, date: string): Report {
  const url = reportUrl(date)
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1]
  if (canonical !== url)
    throw new Error(`網站沒有 ${date} 的報告頁（canonical 是 ${canonical ?? '缺'}，非交易日或尚未發布時網站會回首頁）`)
  const title = decodeEntities(html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '').split('｜')[0]?.trim() ?? ''
  const sections = [...html.matchAll(/<section[^>]* id="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)]
  const parts: string[] = []
  for (const { pattern, required } of BODY_SECTIONS) {
    const re = new RegExp(`^${pattern}$`)
    const found = sections.filter(([, id]) => re.test(id ?? ''))
    if (found.length === 0 && required)
      throw new Error(`報告頁 ${date} 找不到 ${pattern === 'sec-\\d+' ? '詳解（sec-N）' : pattern} 段，解析器認不出頁面結構`)
    for (const [, id, body] of found) {
      const text = sectionText(id ?? '', body ?? '')
      if (text === '')
        throw new Error(`報告頁 ${date} 的 ${id} 段是空的`)
      parts.push(text)
    }
  }
  if (title === '')
    throw new Error(`報告頁 ${date} 找不到標題`)
  return { date, title, url, text: parts.join('\n\n') }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export async function fetchReport(date: string, fetchImpl: FetchLike = fetch): Promise<Report> {
  if (!DATE_PATTERN.test(date))
    throw new Error(`報告日要是 YYYY-MM-DD，收到 ${date}`)
  const url = reportUrl(date)
  const res = await fetchImpl(url, { credentials: 'omit', redirect: 'follow' })
  if (!res.ok)
    throw new Error(`取報告頁失敗：${url} 回 HTTP ${res.status}`)
  return parseReportHtml(await res.text(), date)
}
