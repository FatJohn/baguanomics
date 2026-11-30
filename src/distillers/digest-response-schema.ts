import { z } from 'zod'

// 傳給 Output.object 的 Digest 回應形狀；id、sourceSlug、generatedAt 等由程式補上，不讓模型產生。
export const DigestResponseSchema = z.object({
  analystFrames: z.array(z.object({
    name: z.string(),
    description: z.string(),
    whenToApply: z.string(),
    questions: z.array(z.string()),
    // 只有逐字稿來源會填；episodeId 由程式換成影片網址，light 路徑的出處由程式從 rawSourceRef 補。
    sourceRefs: z.array(z.object({ episodeId: z.string(), startSec: z.number().int(), endSec: z.number().int() })),
    citedSource: z.string().nullable(),
    unsourcedClaim: z.boolean(),
  })),
  analysisChecks: z.array(z.object({
    name: z.string(),
    purpose: z.string(),
    inputsNeeded: z.array(z.string()),
  })),
  vocabulary: z.array(z.object({
    preferred: z.string(),
    avoid: z.array(z.string()),
    reason: z.string(),
  })),
  compliance: z.object({
    redFlags: z.array(z.string()),
    suggestedDisclaimer: z.string().nullable(),
  }),
})
export type DigestResponse = z.infer<typeof DigestResponseSchema>
