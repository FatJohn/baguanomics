import type { z } from 'zod'
import type { CaptionLine } from '../../pipeline/caption-quote.js'
import type { TranscriptInput } from '../../pipeline/deep-pipeline.js'
import type { DeepPipelinePromptVars } from '../../pipeline/prompt-vars.js'
import type { Trajectory } from '../../types.js'
import type { Logger } from './logger.js'
import { callStructured, LlmOutputError } from '../../llm.js'
import { captionLines, quoteWindow } from '../../pipeline/caption-quote.js'
import { containsForbiddenPhrase, containsTickerDirection } from '../../vendor/compliance.js'
import { buildTrajectorySystemPrompt } from './prompts.js'
import { TrajectoryResponse } from './response-schemas.js'
import { formatTimestamp } from './transcript-fetcher.js'

/**
 * 抽思路軌跡：整集逐字稿進、軌跡出。不變量：留下的軌跡每一步的引句都在逐字稿該秒數附近找得到；
 * 對不上的整條丟掉並留紀錄，不修補、不為此重試，否則模型編的步驟會混進方法的依據。
 */

const TIMEOUT_MS = 300_000
/** 只算模型輸出不符 schema 的重試；網路與 429 由 SDK 的 maxRetries 處理。 */
export const TRAJECTORY_MAX_ATTEMPTS = 2
const QUOTE_MAX_CHARS = 30

type RawTrajectory = z.infer<typeof TrajectoryResponse>['trajectories'][number]

export interface DroppedTrajectory {
  episodeId: string
  topic: string
  /** 模型回的原始步驟，不經轉換，事後才查得出是編的還是秒數偏了。 */
  steps: RawTrajectory['steps']
  reasons: string[]
}

// 字幕沒有標點、斷行也不固定，模型照抄時常自己補標點；這些不算改字。
function bare(s: string): string {
  return s.replace(/[\s\p{P}\p{S}]+/gu, '')
}

function stepProblems(step: RawTrajectory['steps'][number], index: number, input: TranscriptInput, lines: readonly CaptionLine[], forbidden: readonly string[]): string[] {
  const at = `第 ${index + 1} 步`
  const out: string[] = []
  const quote = bare(step.quote)
  // durationSec 為 0 表示片長未知。指定影片時它是最後一段字幕的起點，引句所在那一行的秒數不會超過它。
  const secOk = step.sec >= 0 && (input.durationSec === 0 || step.sec <= input.durationSec)
  if (!secOk)
    out.push(`${at}：秒數 ${step.sec} 為負或超過片長 ${input.durationSec}`)
  if (quote === '')
    out.push(`${at}：引句是空的`)
  else if (quote.length > QUOTE_MAX_CHARS)
    out.push(`${at}：引句 ${quote.length} 字，超過 ${QUOTE_MAX_CHARS} 字`)
  if (secOk && quote !== '') {
    const w = quoteWindow(lines, step.sec)
    if (!bare(w.text).includes(quote))
      out.push(`${at}：引句不在 ${formatTimestamp(w.from)}–${formatTimestamp(w.to)} 的逐字稿裡`)
  }
  if (step.move.trim() === '')
    out.push(`${at}：沒寫這一步在做什麼`)
  if (index > 0 && (step.why === null || step.why.trim() === ''))
    out.push(`${at}：沒寫為什麼從上一步跳過來`)
  const own = `${step.move}\n${step.why ?? ''}`
  const phrase = containsForbiddenPhrase(own, forbidden)
  if (phrase.hit)
    out.push(`${at}：move 或 why 含禁用語「${phrase.phrase ?? ''}」`)
  if (containsTickerDirection(own).hit)
    out.push(`${at}：move 或 why 含個股加方向的組合`)
  return out
}

function problems(t: RawTrajectory, input: TranscriptInput, lines: readonly CaptionLine[], forbidden: readonly string[]): string[] {
  const out: string[] = []
  if (t.steps.length < 2)
    out.push(`只有 ${t.steps.length} 步，一條軌跡至少要兩步`)
  if (t.topic.trim() === '')
    out.push('沒有題目')
  else if (containsForbiddenPhrase(t.topic, forbidden).hit || containsTickerDirection(t.topic).hit)
    out.push('題目含禁用語或個股加方向的組合')
  return [...out, ...t.steps.flatMap((s, i) => stepProblems(s, i, input, lines, forbidden))]
}

// 軌跡編號 E<集>-T<條> 用 episodeNo（這一集在本次 run 的序號，從 1 起）：歸納方法時模型照抄短編號比抄影片 id 可靠。
export async function runTrajectories(
  input: TranscriptInput,
  episodeNo: number,
  logger: Logger,
  vars: DeepPipelinePromptVars,
): Promise<{ trajectories: Trajectory[], dropped: DroppedTrajectory[] }> {
  let lastErr: unknown = new Error('trajectory failed after retries')
  for (let attempt = 0; attempt < TRAJECTORY_MAX_ATTEMPTS; attempt++) {
    try {
      const raw = await callStructured({
        stage: 'trajectory',
        system: buildTrajectorySystemPrompt(vars),
        user: `episodeId: ${input.episodeId}\n\n---\n\n${input.transcriptText}`,
        schema: TrajectoryResponse,
        timeoutMs: TIMEOUT_MS,
      })
      const lines = captionLines(input.transcriptText)
      const trajectories: Trajectory[] = []
      const dropped: DroppedTrajectory[] = []
      for (const t of raw.trajectories) {
        const reasons = problems(t, input, lines, vars.forbiddenPhrases)
        if (reasons.length > 0) {
          dropped.push({ episodeId: input.episodeId, topic: t.topic, steps: t.steps, reasons })
          continue
        }
        trajectories.push({
          id: `E${episodeNo}-T${trajectories.length + 1}`,
          episodeId: input.episodeId,
          url: input.url,
          publishedAt: input.publishedAt,
          topic: t.topic,
          // 第一步沒有上一步，模型偶爾回空字串而不是 null；留著會讓 digest 的 schema 在全部集數付費跑完後才擋下。
          steps: t.steps.map((s, i) => (i === 0 && (s.why ?? '').trim() === '' ? { ...s, why: null } : s)),
        })
      }
      logger.emit('trajectory.done', { episode: input.episodeId, kept: trajectories.length, dropped: dropped.length }, dropped.length > 0 ? 'warn' : 'info')
      return { trajectories, dropped }
    }
    catch (err) {
      lastErr = err
      if (!(err instanceof LlmOutputError))
        throw err
      logger.emit('retry', { episode: input.episodeId, stage: 'trajectory', attempt: attempt + 1, reason: 'llm_output' }, 'warn')
    }
  }
  throw lastErr
}
