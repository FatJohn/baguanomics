import type { Digest, FrameSource, SourceKind } from '../types.js'
import type { DigestResponse } from './digest-response-schema.js'
import { ZodError } from 'zod'
import { callStructured, LlmOutputError } from '../llm.js'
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
}

type SourceRef = DigestResponse['analystFrames'][number]['sourceRefs'][number]
type Episode = NonNullable<DigestMeta['episodes']>[number]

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

// 一條框架對不上出處就整份重試會白花前面幾段的費用，所以只丟那一條；全部丟光時 DigestSchema 擋下並觸發重試。
function framesWithSources(res: DigestResponse, meta: DigestMeta): Digest['analystFrames'] {
  const frames = res.analystFrames.map(({ sourceRefs, ...f }) => ({
    ...f,
    id: hashFrameId(f.name, f.whenToApply),
    sources: frameSources(sourceRefs, meta),
    citedSource: f.unsourcedClaim ? null : (f.citedSource?.trim() || null),
  }))
  const kept = frames.filter(f => f.sources.length > 0)
  if (kept.length < frames.length)
    console.warn(`[distill] ${meta.sourceSlug}：${frames.length - kept.length} 條框架沒有有效出處，已丟掉`)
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

export async function distillToDigest(stage: string, system: string, user: string, meta: DigestMeta): Promise<Digest> {
  let lastErr: unknown = new Error(`${stage} failed after retries`)
  for (let attempt = 0; attempt < DISTILL_MAX_ATTEMPTS; attempt++) {
    try {
      const res = await callStructured({ stage, system, user, schema: DigestResponseSchema })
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
