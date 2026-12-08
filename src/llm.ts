import type { z } from 'zod'
import process from 'node:process'
import { anthropic } from '@ai-sdk/anthropic'
import { google } from '@ai-sdk/google'
import { openai } from '@ai-sdk/openai'
import { generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output, transcribe } from 'ai'

/**
 * 本工具僅有的兩個 LLM 呼叫入口：callStructured（AI SDK 的 generateText 加 Output.object）與
 * callTranscribe（AI SDK 的 transcribe）。每次呼叫都記進 process 內的同一本帳並對照花費上限；
 * 超過上限就在打 API 之前擋下。
 */

// 抽軌跡要整集逐字稿一次讀完並跟住一段長討論；claude-haiku-5-5 在同一集會漏掉後段的轉折（#66 的真跑紀錄）。
const DEFAULT_MODEL = 'claude-sonnet-5-5'
// 十集逐字稿以預設 model 實跑一次 1.61 美元（2026-12-08，11 次呼叫、沒有重試）；3 美元涵蓋這樣的一次 run，全部集數都重試一次會超過。
const DEFAULT_MAX_USD = 3
// Haiku／Sonnet 5.5 預設開 adaptive thinking，thinking token 也算在 max_tokens 內，上限太低會截斷輸出。
const DEFAULT_MAX_OUTPUT_TOKENS = 16_000
/** 網路錯誤與 429 由 AI SDK 自己重試的次數；預算估算用它算 HTTP 最壞值。 */
export const LLM_SDK_MAX_RETRIES = 2

// 各家 provider 套件自己從環境變數讀 API key，變數名稱列在 .env.example。
const PROVIDERS = { anthropic, openai, google }

interface ModelPrice {
  provider: keyof typeof PROVIDERS
  input: number // USD per 1M tokens
  output: number
  /** cache 命中與寫入的 token 以 input 單價的幾倍計；該家不收寫入費時 cacheWrite 為 0。 */
  cacheRead: number
  cacheWrite: number
  /** 輸入超過這個 token 數時整筆改用 longContextMultiplier 倍的單價。 */
  longContextThreshold?: number
  longContextMultiplier?: number
}

// 每筆單價附官方價目頁與查價日期，換價時一起改。
// 本工具餵整集逐字稿，會碰到長輸入加價的門檻；花費上限寧可高估，所以輸入與輸出都乘上倍率，
// 官方各項加價倍率不同時取其中最大的。
const MODEL_PRICING: Record<string, ModelPrice> = {
  // https://platform.claude.com/docs/en/about-claude/pricing（2026-12-01 查）：Haiku 5.5 prompt 超過 100,000 token 時各項 5 倍；
  // cache 寫入取 5 分鐘那檔 1.25 倍，Sonnet 5.5 cache 讀 0.05 倍。
  'claude-haiku-5-5': { provider: 'anthropic', input: 0.10, output: 0.50, cacheRead: 0.1, cacheWrite: 1.25, longContextThreshold: 100_000, longContextMultiplier: 5 },
  'claude-sonnet-5-5': { provider: 'anthropic', input: 2.00, output: 10.00, cacheRead: 0.05, cacheWrite: 1.25 },
  // https://developers.openai.com/api/docs/pricing（2026-12-01 查）：輸入超過 272K token 時輸入 2 倍、輸出 1.5 倍；
  // cache 寫入取 30 分鐘那檔 $0.125（1.25 倍）。
  'gpt-6-luna': { provider: 'openai', input: 0.10, output: 0.50, cacheRead: 0.1, cacheWrite: 1.25, longContextThreshold: 272_000, longContextMultiplier: 2 },
  // https://aistudio.google.com/docs/pricing（2026-12-01 查）：context caching $0.03；本工具不建立 explicit cache，沒有儲存費。
  'gemini-3.5-flash-lite': { provider: 'google', input: 0.30, output: 2.50, cacheRead: 0.1, cacheWrite: 0 },
}

export interface LlmUsageEntry {
  stage: string
  model: string
  inputTokens: number
  outputTokens: number
  costUsd: number
}

const ledger: LlmUsageEntry[] = []

export function getLlmUsage(): readonly LlmUsageEntry[] {
  return ledger
}

export function totalCostUsd(): number {
  return ledger.reduce((sum, e) => sum + e.costUsd, 0)
}

/** 測試用：清空帳本。 */
export function resetLlmUsage(): void {
  ledger.length = 0
}

function availableModels(): string {
  return Object.entries(MODEL_PRICING).map(([id, p]) => `${id}（${p.provider}）`).join('、')
}

export function resolveModel(env: Record<string, string | undefined> = process.env): string {
  const model = env.BAGUANOMICS_MODEL || DEFAULT_MODEL
  if (!MODEL_PRICING[model])
    throw new Error(`BAGUANOMICS_MODEL 沒有價格可估：${model}（可用：${availableModels()}）`)
  return model
}

export function maxUsd(env: Record<string, string | undefined> = process.env): number {
  const raw = env.BAGUANOMICS_MAX_USD
  if (raw === undefined || raw === '')
    return DEFAULT_MAX_USD
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0)
    throw new Error(`BAGUANOMICS_MAX_USD 要是正數，收到 ${raw}`)
  return n
}

interface SdkUsage {
  inputTokens: number | undefined
  outputTokens: number | undefined
  inputTokenDetails?: {
    noCacheTokens: number | undefined
    cacheReadTokens: number | undefined
    cacheWriteTokens: number | undefined
  }
}

function priceOf(model: string): ModelPrice {
  const price = MODEL_PRICING[model]
  if (!price)
    throw new Error(`沒有這個 model 的價格：${model}`)
  return price
}

export function computeCostUsd(model: string, usage: SdkUsage): number {
  const price = priceOf(model)
  const cacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0
  const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0
  const noCache = usage.inputTokenDetails?.noCacheTokens ?? (usage.inputTokens ?? 0) - cacheRead - cacheWrite
  const inputUnits = noCache + cacheWrite * price.cacheWrite + cacheRead * price.cacheRead
  const totalInput = usage.inputTokens ?? noCache + cacheRead + cacheWrite
  const multiplier = price.longContextThreshold !== undefined && totalInput > price.longContextThreshold
    ? price.longContextMultiplier ?? 1
    : 1
  return multiplier * (inputUnits * price.input + (usage.outputTokens ?? 0) * price.output) / 1_000_000
}

function record(stage: string, model: string, usage: SdkUsage): void {
  ledger.push({
    stage,
    model,
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    costUsd: computeCostUsd(model, usage),
  })
}

/** 模型回了東西但不符 schema；呼叫端可重試，token 已計費並記進帳本。 */
export class LlmOutputError extends Error {
  constructor(stage: string, cause: unknown) {
    super(`${stage}: LLM 輸出不符 schema`, { cause })
    this.name = 'LlmOutputError'
  }
}

export interface CallStructuredParams<T> {
  stage: string
  system: string
  user: string
  schema: z.ZodType<T>
  timeoutMs?: number
  maxOutputTokens?: number
}

export async function callStructured<T>(p: CallStructuredParams<T>): Promise<T> {
  const model = resolveModel()
  const provider = PROVIDERS[priceOf(model).provider]
  const cap = maxUsd()
  const spent = totalCostUsd()
  if (spent >= cap)
    throw new Error(`已花 US$${spent.toFixed(4)}，達到 BAGUANOMICS_MAX_USD 上限 US$${cap}，停止呼叫（stage ${p.stage}）`)

  try {
    const result = await generateText({
      model: provider(model),
      system: p.system,
      prompt: p.user,
      output: Output.object({ schema: p.schema }),
      maxOutputTokens: p.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      maxRetries: LLM_SDK_MAX_RETRIES,
      // OpenAI Responses API 預設在它那邊保存請求，本工具用不到對話狀態，不讓它留一份素材；其他 provider 不讀 openai 這個 key。
      providerOptions: { openai: { store: false } },
      ...(p.timeoutMs !== undefined ? { timeout: p.timeoutMs } : {}),
    })
    record(p.stage, model, result.usage)
    return result.output
  }
  catch (err) {
    // 模型沒回文字且 finishReason 不是 stop（例如 thinking 用光 maxOutputTokens）時 generateText 照常回傳、usage 完整，
    // 只有讀 result.output 才丟這個；錯誤物件不帶 usage，所以 try 裡要先 record 再讀 output。
    if (NoOutputGeneratedError.isInstance(err))
      throw new LlmOutputError(p.stage, err)
    if (NoObjectGeneratedError.isInstance(err)) {
      // SDK 型別允許 usage 缺席：仍記一筆 0 token，讓帳本看得到這次呼叫，代價是這筆花費低估成 0。
      record(p.stage, model, err.usage ?? { inputTokens: undefined, outputTokens: undefined })
      throw new LlmOutputError(p.stage, err)
    }
    throw err
  }
}

/** 語音轉文字固定用這個 model，不跟 BAGUANOMICS_MODEL 切換；要 GOOGLE_GENERATIVE_AI_API_KEY。 */
export const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe'
// https://aistudio.google.com/docs/pricing（2026-12-03 查）：付費層按 token 計，官方換算輸入 $0.003／分鐘、
// 輸出 $0.002／分鐘，合計約 $0.005／分鐘。帳本按音檔分鐘數記，dry-run 才能在下載前用 feed 的片長估算。
const TRANSCRIBE_USD_PER_MINUTE = 0.005

export function transcribeCostUsd(durationSec: number): number {
  return durationSec / 60 * TRANSCRIBE_USD_PER_MINUTE
}

export interface CallTranscribeParams {
  stage: string
  audio: Uint8Array
  /** 這段音檔的長度，記帳與花費上限都按它算。 */
  durationSec: number
}

export interface TranscribedWord {
  text: string
  startSecond: number
  endSecond: number
}

function usageTokens(meta: unknown): { inputTokens: number, outputTokens: number } {
  const usage = (meta as { google?: { usage?: { total_input_tokens?: unknown, total_output_tokens?: unknown } } } | undefined)?.google?.usage
  const num = (v: unknown): number => (typeof v === 'number' ? v : 0)
  return { inputTokens: num(usage?.total_input_tokens), outputTokens: num(usage?.total_output_tokens) }
}

export async function callTranscribe(p: CallTranscribeParams): Promise<{ text: string, words: TranscribedWord[] }> {
  const cap = maxUsd()
  const spent = totalCostUsd()
  const cost = transcribeCostUsd(p.durationSec)
  // 轉寫花費打 API 前就知道，所以連這次一起算，不像 callStructured 只看已花的。
  if (spent + cost > cap)
    throw new Error(`已花 US$${spent.toFixed(4)}，加上這段轉寫 US$${cost.toFixed(4)} 會超過 BAGUANOMICS_MAX_USD 上限 US$${cap}，停止呼叫（stage ${p.stage}）`)

  const result = await transcribe({
    model: google.transcription(TRANSCRIBE_MODEL),
    audio: p.audio,
    // @ai-sdk/google 不讀頂層的 timestampGranularities，只認自己的 wordTimestamp。
    providerOptions: { google: { wordTimestamp: true } },
    maxRetries: LLM_SDK_MAX_RETRIES,
  })
  ledger.push({ stage: p.stage, model: TRANSCRIBE_MODEL, ...usageTokens(result.providerMetadata), costUsd: cost })
  const words = result.segments.map(s => ({ text: s.text, startSecond: s.startSecond, endSecond: s.endSecond }))
  return { text: result.text, words }
}
