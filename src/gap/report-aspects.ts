import type { Report } from './report-page.js'
import { z } from 'zod'
import { callStructured } from '../llm.js'
import { complianceClause, GapOutputError, squash, withOutputRetries } from './stage.js'

export const REPORT_ASPECTS_MAX_ATTEMPTS = 2
const TIMEOUT_MS = 120_000

const Response = z.object({
  aspects: z.array(z.object({ aspect: z.string(), stance: z.string(), quote: z.string() })),
})

export interface ReportAspect {
  id: string
  aspect: string
  stance: string
  quote: string
}

export interface DroppedAspect {
  aspect: string
  quote: string
  reason: string
}

function systemPrompt(forbiddenPhrases: readonly string[]): string {
  return `你是財經報告的面向拆解員。收到一份台股開盤前講義全文，把它講到的每個分析面向列出來。

每個面向給：
- aspect：面向名稱，10 字內，例如「外資期貨部位」「美債殖利率」「OPEC+ 配額」
- stance：報告對這個面向的說法與方向，一句話
- quote：支持這個說法的報告原文片段，逐字照抄，30 字內，不改字、不補字

面向涵蓋講義的重點、各產業、各篇詳解與正反觀點；同一面向只列一次，列 8 到 25 個。

${complianceClause(forbiddenPhrases)}`
}

export async function extractReportAspects(report: Report, forbiddenPhrases: readonly string[]): Promise<{ aspects: ReportAspect[], dropped: DroppedAspect[] }> {
  const haystack = squash(report.text)
  return withOutputRetries(REPORT_ASPECTS_MAX_ATTEMPTS, async () => {
    const raw = await callStructured({
      stage: 'report-aspects',
      system: systemPrompt(forbiddenPhrases),
      user: `報告日：${report.date}\n標題：${report.title}\n\n---\n\n${report.text}`,
      schema: Response,
      timeoutMs: TIMEOUT_MS,
    })
    const dropped: DroppedAspect[] = []
    const kept = raw.aspects.filter((a) => {
      const found = squash(a.quote) !== '' && haystack.includes(squash(a.quote))
      if (!found)
        dropped.push({ aspect: a.aspect, quote: a.quote, reason: '報告原文找不到這段片段' })
      return found
    })
    if (kept.length === 0)
      throw new GapOutputError(`report-aspects：${raw.aspects.length} 個面向的原文片段都對不上報告`)
    return { aspects: kept.map((a, i) => ({ id: `R${i + 1}`, ...a })), dropped }
  })
}
