import { z } from 'zod'

// 傳給 Output.object 的回應形狀。刻意不放長度、數量與數值範圍：SDK 端用這份嚴格驗證，
// 超限就整筆丟失；限制由 trajectory.ts 與 methods.ts 逐條核對，不合的那條丟掉並留紀錄。

export const TrajectoryResponse = z.object({
  trajectories: z.array(z.object({
    topic: z.string(),
    steps: z.array(z.object({ quote: z.string(), sec: z.number().int(), move: z.string(), why: z.string().nullable() })),
  })),
})

export const MethodsResponse = z.object({
  methods: z.array(z.object({
    name: z.string(),
    description: z.string(),
    whenToUse: z.string(),
    evidence: z.array(z.object({ trajectoryId: z.string(), steps: z.array(z.number().int()) })),
  })),
})
