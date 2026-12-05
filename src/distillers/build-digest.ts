import type { Digest, FrameSource, SourceKind } from '../types.js'
import type { DigestResponse } from './digest-response-schema.js'
import { writeFileSync } from 'node:fs'
import { ZodError } from 'zod'
import { callStructured, LlmOutputError } from '../llm.js'
import { CitedSourceSchema } from '../sources/yt-transcript/schemas.js'
import { DigestSchema } from '../types.js'
import { DigestResponseSchema } from './digest-response-schema.js'
import { hashFrameId, hashRedFlagId, hashVocabId } from './id-utils.js'

/** 模型輸出不符 schema 時的總嘗試次數；網路與 429 由 SDK 的 maxRetries 處理，不在這層重試。 */
export const DISTILL_MAX_ATTEMPTS = 3

export interface DigestMeta {
  sourceSlug: string
  sourceKind: SourceKind
  rawSourceRef: Digest['rawSourceRef']
  /** 逐字稿來源才有：模型回的 episodeId 只認這些集數，換成各集的影片網址；durationSec 為 0 表示片長未知，publishedAt 為 null 表示發布時間不明。 */
  episodes?: ReadonlyArray<{ episodeId: string, url: string, durationSec: number, publishedAt: string | null }>
  /** 有框架因出處對不上被丟時，把每次嘗試的紀錄寫到這個檔；沒給就只印警告。 */
  droppedFramesPath?: string
}

type SourceRef = DigestResponse['analystFrames'][number]['sourceRefs'][number]
type Episode = NonNullable<DigestMeta['episodes']>[number]

export interface DroppedFrame {
  name: string
  /** 模型回的原始值，不經任何轉換，事後才查得出是抄錯集數還是秒數。 */
  sourceRefs: SourceRef[]
  reasons: string[]
}

function findEpisode(episodes: readonly Episode[], r: SourceRef): Episode | undefined {
  return episodes.find(e => e.episodeId === r.episodeId) ?? episodes.find(e => r.episodeId.includes(e.episodeId))
}

// 模型給的 episodeId 不在本次集數、起訖不合理或超過已知片長就丟掉；模型偶爾把 episodeId 寫成網址，含已知 id 就認。
function refProblem(r: SourceRef, episodes: readonly Episode[]): string | null {
  const ep = findEpisode(episodes, r)
  if (!ep)
    return `episodeId「${r.episodeId}」不在本次集數（${episodes.map(e => e.episodeId).join('、')}）`
  if (r.startSec < 0 || r.endSec < r.startSec)
    return `startSec ${r.startSec} 到 endSec ${r.endSec} 起訖顛倒`
  if (ep.durationSec !== 0 && r.startSec > ep.durationSec)
    return `startSec ${r.startSec} 超過片長 ${ep.durationSec} 秒`
  return null
}

function frameSources(refs: readonly SourceRef[], meta: DigestMeta): FrameSource[] {
  const episodes = meta.episodes
  if (!episodes) {
    const location = meta.rawSourceRef.url ?? meta.rawSourceRef.localPath
    return location ? [{ url: location }] : []
  }
  return refs.flatMap((r) => {
    const ep = findEpisode(episodes, r)
    return ep && refProblem(r, episodes) === null ? [{ url: ep.url, startSec: r.startSec, endSec: r.endSec, publishedAt: ep.publishedAt }] : []
  })
}

function dropReasons(refs: readonly SourceRef[], meta: DigestMeta): string[] {
  if (!meta.episodes)
    return ['rawSourceRef 沒有網址也沒有檔名']
  if (refs.length === 0)
    return ['sourceRefs 是空的']
  const episodes = meta.episodes
  return refs.map(r => refProblem(r, episodes)).filter((p): p is string => p !== null)
}

/** 會被 toDigest 丟掉的框架與原因。 */
export function droppedFrames(res: DigestResponse, meta: DigestMeta): DroppedFrame[] {
  return res.analystFrames
    .filter(f => frameSources(f.sourceRefs, meta).length === 0)
    .map(f => ({ name: f.name, sourceRefs: f.sourceRefs, reasons: dropReasons(f.sourceRefs, meta) }))
}

// 彙整稿的〈Cited Sources〉依 cited_sources lens 的 type 分組，模型曾把「gov類政策文件」這種分組標籤填進引用來源（#56）；
// 只認「類型代碼本身」或「代碼（可夾空白、括號、冒號、斜線）後接中文」，真名裡剛好含 media、corporate 等字（MediaTek、Corporate Finance Institute）不受影響。
const SOURCE_TYPE_CODES = CitedSourceSchema.shape.type.options.map(t => t.replace('_', '[_ ]')).join('|')
const SOURCE_TYPE_LABEL = new RegExp(`^[(（]?(?:${SOURCE_TYPE_CODES})[\\s:：/／()（）-]*(?:\\p{Script=Han}.*)?$`, 'isu')

function citedFields(f: Pick<DigestResponse['analystFrames'][number], 'citedSource' | 'unsourcedClaim'>): { citedSource: string | null, unsourcedClaim: boolean } {
  const cited = f.unsourcedClaim ? null : (f.citedSource?.trim() || null)
  if (cited && SOURCE_TYPE_LABEL.test(cited))
    return { citedSource: null, unsourcedClaim: true }
  return { citedSource: cited, unsourcedClaim: f.unsourcedClaim }
}

// 一條框架對不上出處就整份重試會白花前面幾段的費用，所以只丟那一條；全部丟光時 DigestSchema 擋下並觸發重試。
function framesWithSources(res: DigestResponse, meta: DigestMeta): Digest['analystFrames'] {
  const frames = res.analystFrames.map(({ sourceRefs, ...f }) => ({
    ...f,
    id: hashFrameId(f.name, f.whenToApply),
    sources: frameSources(sourceRefs, meta),
    ...citedFields(f),
  }))
  const kept = frames.filter(f => f.sources.length > 0)
  if (kept.length < frames.length) {
    const where = meta.droppedFramesPath ? `，紀錄在 ${meta.droppedFramesPath}` : ''
    console.warn(`[distill] ${meta.sourceSlug}：${frames.length - kept.length} 條框架沒有有效出處，已丟掉${where}`)
  }
  return kept
}

// id 不讓 LLM 產生（不穩定），parse 後以內容雜湊補上。
export function toDigest(res: DigestResponse, meta: DigestMeta): Digest {
  return DigestSchema.parse({
    sourceSlug: meta.sourceSlug,
    sourceKind: meta.sourceKind,
    generatedAt: new Date().toISOString(),
    rawSourceRef: meta.rawSourceRef,
    analystFrames: framesWithSources(res, meta),
    analysisChecks: res.analysisChecks,
    vocabulary: res.vocabulary.map(v => ({ ...v, id: hashVocabId(v.preferred) })),
    compliance: {
      redFlags: res.compliance.redFlags.map(rule => ({ id: hashRedFlagId(rule), rule })),
      suggestedDisclaimer: res.compliance.suggestedDisclaimer,
    },
  })
}

// 紀錄只供事後查原因；寫不進去不該讓已付費的 LLM 回應跟著作廢。
function writeRecord(path: string, record: unknown): void {
  try {
    writeFileSync(path, JSON.stringify(record, null, 2), 'utf8')
  }
  catch (err) {
    console.warn(`[distill] 被丟框架紀錄寫不進 ${path}：${err instanceof Error ? err.message : String(err)}`)
  }
}

export async function distillToDigest(stage: string, system: string, user: string, meta: DigestMeta): Promise<Digest> {
  let lastErr: unknown = new Error(`${stage} failed after retries`)
  const record: Array<{ attempt: number, knownEpisodeIds: string[], frames: DroppedFrame[] }> = []
  for (let attempt = 0; attempt < DISTILL_MAX_ATTEMPTS; attempt++) {
    try {
      const res = await callStructured({ stage, system, user, schema: DigestResponseSchema })
      const dropped = droppedFrames(res, meta)
      // 全部丟光的那次會丟錯重試，所以在 toDigest 之前寫，三次都失敗時也留得下紀錄。
      if (dropped.length > 0 && meta.droppedFramesPath) {
        record.push({ attempt: attempt + 1, knownEpisodeIds: (meta.episodes ?? []).map(e => e.episodeId), frames: dropped })
        writeRecord(meta.droppedFramesPath, record)
      }
      return toDigest(res, meta)
    }
    catch (err) {
      lastErr = err
      if (err instanceof LlmOutputError || err instanceof ZodError)
        continue
      throw err
    }
  }
  throw lastErr
}
