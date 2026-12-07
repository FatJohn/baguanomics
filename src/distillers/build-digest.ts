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
}

// skill markdown 的出處是檔案網址、文字檔是檔名，整份來源共用一個。
function frameSources(meta: DigestMeta): FrameSource[] {
  const location = meta.rawSourceRef.url ?? meta.rawSourceRef.localPath
  return location ? [{ url: location }] : []
}

// 模型曾把「gov類政策文件」這種來源分組標籤填進引用來源（#56）；
// 只認「類型代碼本身」或「代碼（可夾空白、括號、冒號、斜線）後接中文」，真名裡剛好含 media、corporate 等字（MediaTek、Corporate Finance Institute）不受影響。
const SOURCE_TYPE_CODES = ['gov', 'academic', 'media', 'corporate', 'market[_ ]data', 'other'].join('|')
const SOURCE_TYPE_LABEL = new RegExp(`^[(（]?(?:${SOURCE_TYPE_CODES})[\\s:：/／()（）-]*(?:\\p{Script=Han}.*)?$`, 'isu')

function citedFields(f: Pick<DigestResponse['analystFrames'][number], 'citedSource' | 'unsourcedClaim'>): { citedSource: string | null, unsourcedClaim: boolean } {
  const cited = f.unsourcedClaim ? null : (f.citedSource?.trim() || null)
  if (cited && SOURCE_TYPE_LABEL.test(cited))
    return { citedSource: null, unsourcedClaim: true }
  return { citedSource: cited, unsourcedClaim: f.unsourcedClaim }
}

// id 不讓 LLM 產生（不穩定），parse 後以內容雜湊補上。
export function toDigest(res: DigestResponse, meta: DigestMeta): Digest {
  const sources = frameSources(meta)
  return DigestSchema.parse({
    sourceSlug: meta.sourceSlug,
    sourceKind: meta.sourceKind,
    generatedAt: new Date().toISOString(),
    rawSourceRef: meta.rawSourceRef,
    analystFrames: res.analystFrames.map(({ sourceRefs: _unused, ...f }) => ({ ...f, id: hashFrameId(f.name, f.whenToApply), sources, ...citedFields(f) })),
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
      return toDigest(await callStructured({ stage, system, user, schema: DigestResponseSchema }), meta)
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
