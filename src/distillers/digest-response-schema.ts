import { z } from 'zod'

// 傳給 Output.object 的 Digest 回應形狀；id、sourceSlug、generatedAt 等由程式補上，不讓模型產生。
export const DigestResponseSchema = z.object({
  analystFrames: z.array(z.object({
    name: z.string(),
    description: z.string(),
    whenToApply: z.string(),
    questions: z.array(z.string()),
    // skill-to-digest 的 prompt 要模型一律回空陣列；程式不讀，出處由 rawSourceRef 補。留著是不改送給模型的回應形狀。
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
