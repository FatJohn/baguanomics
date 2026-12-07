import type { z } from 'zod'
import type { DeepPipelinePromptVars } from '../../pipeline/prompt-vars.js'
import type { Method, Trajectory } from '../../types.js'
import type { Logger } from './logger.js'
import { hashMethodId } from '../../distillers/id-utils.js'
import { callStructured, LlmOutputError } from '../../llm.js'
import { containsForbiddenPhrase, containsTickerDirection } from '../../vendor/compliance.js'
import { buildMethodsSystemPrompt } from './prompts.js'
import { MethodsResponse } from './response-schemas.js'

/**
 * 歸納方法：一個來源全部集數的軌跡進、方法出。不變量：留下的方法每筆依據都指到存在的軌跡與步驟，
 * 且依據涵蓋至少兩集；不符的丟掉並留紀錄，不修補，否則分不出是講者的習慣還是模型補的。
 */

const TIMEOUT_MS = 300_000
/** 只算模型輸出不符 schema 的重試；網路與 429 由 SDK 的 maxRetries 處理。 */
export const METHODS_MAX_ATTEMPTS = 2
/** 方法至少要有幾集的軌跡當依據。 */
export const METHOD_MIN_EPISODES = 2

type RawMethod = z.infer<typeof MethodsResponse>['methods'][number]

export interface DroppedMethod {
  name: string
  /** 模型回的原始依據，不經轉換。 */
  evidence: RawMethod['evidence']
  reasons: string[]
}

function episodeNumbers(trajectories: readonly Trajectory[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const t of trajectories) {
    if (!out.has(t.episodeId))
      out.set(t.episodeId, out.size + 1)
  }
  return out
}

export function buildMethodsUserPrompt(trajectories: readonly Trajectory[]): string {
  const episodeNo = episodeNumbers(trajectories)
  return trajectories.map((t) => {
    const steps = t.steps.map((s, i) => [
      `${i + 1}. ${s.move}`,
      ...(s.why === null ? [] : [`為什麼跳過來：${s.why}`]),
      `原話：「${s.quote}」`,
    ].join('｜'))
    return [`## ${t.id}｜第 ${episodeNo.get(t.episodeId) ?? 0} 集｜${t.topic}`, ...steps].join('\n')
  }).join('\n\n')
}

function textProblems(m: RawMethod, forbidden: readonly string[]): string[] {
  const out: string[] = []
  const fields = { name: m.name, description: m.description, whenToUse: m.whenToUse }
  for (const [key, value] of Object.entries(fields)) {
    if (value.trim() === '')
      out.push(`${key} 是空的`)
  }
  const text = Object.values(fields).join('\n')
  // \p{Nd} 連全形數字一併擋：模型寫中文時常用全形。
  if (/\p{Nd}/u.test(text))
    out.push('文字含阿拉伯數字')
  const phrase = containsForbiddenPhrase(text, forbidden)
  if (phrase.hit)
    out.push(`文字含禁用語「${phrase.phrase ?? ''}」`)
  if (containsTickerDirection(text).hit)
    out.push('文字含個股加方向的組合')
  return out
}

function resolve(m: RawMethod, byId: ReadonlyMap<string, Trajectory>): { evidence: Method['evidence'], reasons: string[] } {
  const evidence: Method['evidence'] = []
  const reasons: string[] = []
  const episodes = new Set<string>()
  for (const e of m.evidence) {
    const t = byId.get(e.trajectoryId)
    if (!t) {
      reasons.push(`依據的軌跡 ${e.trajectoryId} 不存在`)
      continue
    }
    if (e.steps.length === 0) {
      reasons.push(`依據的軌跡 ${e.trajectoryId} 沒有指到步驟`)
      continue
    }
    const secs: number[] = []
    for (const no of e.steps) {
      const step = t.steps[no - 1]
      if (no < 1 || !step)
        reasons.push(`依據的軌跡 ${e.trajectoryId} 沒有第 ${no} 步（共 ${t.steps.length} 步）`)
      else
        secs.push(step.sec)
    }
    if (secs.length !== e.steps.length)
      continue
    episodes.add(t.episodeId)
    evidence.push({
      trajectoryId: t.id,
      steps: e.steps,
      source: { url: t.url, startSec: Math.min(...secs), endSec: Math.max(...secs), publishedAt: t.publishedAt },
    })
  }
  if (episodes.size < METHOD_MIN_EPISODES)
    reasons.push(`依據只涵蓋 ${episodes.size} 集，至少要 ${METHOD_MIN_EPISODES} 集`)
  return { evidence, reasons }
}

export async function runMethods(
  trajectories: readonly Trajectory[],
  logger: Logger,
  vars: DeepPipelinePromptVars,
): Promise<{ methods: Method[], dropped: DroppedMethod[] }> {
  const episodeCount = episodeNumbers(trajectories).size
  if (episodeCount < METHOD_MIN_EPISODES) {
    logger.emit('methods.skipped', { episodes_with_trajectories: episodeCount, reason: `軌跡只來自 ${episodeCount} 集，不到 ${METHOD_MIN_EPISODES} 集，沒有呼叫 LLM` }, 'warn')
    return { methods: [], dropped: [] }
  }
  const byId = new Map(trajectories.map(t => [t.id, t]))
  let lastErr: unknown = new Error('methods failed after retries')
  for (let attempt = 0; attempt < METHODS_MAX_ATTEMPTS; attempt++) {
    try {
      const raw = await callStructured({
        stage: 'methods',
        system: buildMethodsSystemPrompt(vars),
        user: buildMethodsUserPrompt(trajectories),
        schema: MethodsResponse,
        timeoutMs: TIMEOUT_MS,
      })
      const methods: Method[] = []
      const dropped: DroppedMethod[] = []
      for (const m of raw.methods) {
        const resolved = resolve(m, byId)
        const reasons = [...textProblems(m, vars.forbiddenPhrases), ...resolved.reasons]
        if (reasons.length > 0)
          dropped.push({ name: m.name, evidence: m.evidence, reasons })
        else
          methods.push({ id: hashMethodId(m.name, m.whenToUse), name: m.name, description: m.description, whenToUse: m.whenToUse, evidence: resolved.evidence })
      }
      logger.emit('methods.done', { kept: methods.length, dropped: dropped.length }, dropped.length > 0 ? 'warn' : 'info')
      return { methods, dropped }
    }
    catch (err) {
      lastErr = err
      if (!(err instanceof LlmOutputError))
        throw err
      logger.emit('retry', { stage: 'methods', attempt: attempt + 1, reason: 'llm_output' }, 'warn')
    }
  }
  throw lastErr
}
