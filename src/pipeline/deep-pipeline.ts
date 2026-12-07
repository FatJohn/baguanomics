import type { DroppedMethod } from '../sources/yt-transcript/methods.js'
import type { DroppedTrajectory } from '../sources/yt-transcript/trajectory.js'
import type { Digest, SourceSpec } from '../types.js'
import type { DeepPipelinePromptVars } from './prompt-vars.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pMap } from '../sources/dispatch-helpers.js'
import { createLogger } from '../sources/yt-transcript/logger.js'
import { runMethods } from '../sources/yt-transcript/methods.js'
import { runTrajectories } from '../sources/yt-transcript/trajectory.js'
import { DigestSchema } from '../types.js'

export interface TranscriptInput {
  episodeId: string
  title: string
  url: string
  /** null＝發布時間不明。 */
  publishedAt: string | null
  durationSec: number
  transcriptText: string
}

/** 同時處理幾集；每集一次抽軌跡呼叫，這個數就是對 LLM 的尖峰並行。 */
export const EPISODE_CONCURRENCY = 3

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

/**
 * 逐字稿來源的蒸餾：每集整份逐字稿抽思路軌跡，再從全部集數的軌跡歸納方法。
 * 不切段、不濾閒聊：一條軌跡常橫跨好幾段，聯想的那幾步也常落在看似閒聊的地方。
 * 送進模型的逐字稿與兩個階段的輸出都留在 runDir/per-source/<slug>/，事後才對得回原話。
 */
export async function runDeepPipeline(
  inputs: readonly TranscriptInput[],
  spec: SourceSpec,
  runDir: string,
  promptVars: DeepPipelinePromptVars,
): Promise<Digest> {
  // 開跑前檢查已略過空來源，這裡是最後一道。
  if (inputs.length === 0)
    throw new Error(`${spec.slug}：沒有可蒸餾的集數，沒有呼叫 LLM`)
  const logger = createLogger({ runId: spec.slug, runDir })
  const dir = join(runDir, 'per-source', spec.slug)
  mkdirSync(join(dir, 'transcripts'), { recursive: true })
  mkdirSync(join(dir, 'trajectories'), { recursive: true })

  // 逐集累計、每集抽完就寫：後面的集數失敗時，前面集數為什麼被丟還查得到。
  const droppedByEpisode: DroppedTrajectory[][] = inputs.map(() => [])
  let droppedMethods: DroppedMethod[] = []
  const writeDropped = (): void => writeJson(join(dir, 'dropped.json'), { trajectories: droppedByEpisode.flat(), methods: droppedMethods })

  try {
    const perEpisode = await pMap(inputs.map((input, i) => ({ input, no: i + 1 })), EPISODE_CONCURRENCY, async ({ input, no }) => {
      writeFileSync(join(dir, 'transcripts', `E${no}.txt`), input.transcriptText, 'utf8')
      const out = await runTrajectories(input, no, logger, promptVars)
      // 每集抽完就寫：後面的集數或歸納方法失敗時，已付費的結果還在。
      writeJson(join(dir, 'trajectories', `E${no}.json`), { episodeId: input.episodeId, title: input.title, url: input.url, publishedAt: input.publishedAt, trajectories: out.trajectories })
      droppedByEpisode[no - 1] = out.dropped
      writeDropped()
      return out
    })
    const trajectories = perEpisode.flatMap(e => e.trajectories)
    const droppedTrajectories = droppedByEpisode.flat()
    if (trajectories.length === 0)
      console.warn(`[distill] ${spec.slug}：${inputs.length} 集都沒有抽出任何思路軌跡，這個來源沒有產出`)

    const result = await runMethods(trajectories, logger, promptVars)
    droppedMethods = result.dropped
    writeDropped()
    writeJson(join(dir, 'methods.json'), result.methods)
    const dropped = droppedTrajectories.length + droppedMethods.length
    if (dropped > 0)
      console.warn(`[distill] ${spec.slug}：丟掉 ${droppedTrajectories.length} 條軌跡、${droppedMethods.length} 條方法，紀錄在 ${join(dir, 'dropped.json')}`)

    return DigestSchema.parse({
      sourceSlug: spec.slug,
      sourceKind: spec.kind,
      generatedAt: new Date().toISOString(),
      analystFrames: [],
      trajectories,
      methods: result.methods,
      rawSourceRef: { url: inputs[0]?.url },
    })
  }
  finally {
    logger.close()
  }
}
