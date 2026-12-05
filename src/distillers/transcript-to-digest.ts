import type { DeepPipelinePromptVars } from '../pipeline/prompt-vars.js'
import type { EpisodeL3 } from '../sources/yt-transcript/schemas.js'
import type { Digest, SourceKind } from '../types.js'
import { join } from 'node:path'
import { distillToDigest } from './build-digest.js'

/**
 * Builds the system prompt that asks the LLM to extract a Digest JSON from the
 * consolidated md. source-specific 字眼透過 `vars` 注入，集數依實際輸入的 episodes。
 *
 * 來源標籤從 `digestTitlePrefix` 第一個 token 取出（yt='YT' / podcast='Podcast'）、
 * 與 consolidator 輸出的 markdown title 同步、保持 LLM 看到的字眼一致。
 */
export function buildTranscriptToDigestPrompt(vars: DeepPipelinePromptVars, episodeCount: number): string {
  const sourceLabel = vars.digestTitlePrefix.split(' ')[0] ?? vars.sourceKindLabel
  return `你收到一份來自 ${sourceLabel} KOL ${vars.episodeWord} ${episodeCount} 集的「萬言 Digest」markdown、由 consolidator 產出。
你的任務：把這份 markdown 萃取成嚴格符合 DigestSchema 的 JSON。

抽取原則：
1. analystFrames：把 digest Section 2 的 10-15 條「Frame N」mapping 成 DigestSchema.analystFrames
   - 每個 frame 的 name 取自 Section 2 的「Frame N：<招式一句話命名>」
   - description 從「邏輯敘事」段落節錄（≤ 200 字）
   - whenToApply 從「適用情境」節錄
   - questions：從 frame 的內容改寫成 3-5 條具體可執行 questions（針對單則新聞事件）
   - sourceRefs：從 user 訊息末尾的「招式出處索引」挑出這條 frame 依據的招式，逐筆抄 { episodeId, startSec, endSec }；多集合併的 frame 每一集都要列；索引裡沒有對應招式的 frame，改挑它依據的事件，不要留空
   - citedSource：「**數字來源：**」寫的引述對象；寫「出處不明」或「無」時填 null
   - unsourcedClaim：「**數字來源：**」寫「出處不明」時填 true，否則 false
2. vocabulary：從 digest 全文抽出中性分析詞 vs KOL 口語對照、最多 10 組
3. compliance.redFlags：digest Section 6 的合規重點
4. 回應嚴格 DigestSchema JSON。

【禁止】輸出含「建議買/賣/持有」等指令式；不得含個股 ticker + 方向性動詞組合。`
}

export function extractVideoIdsFromEpisodes(episodes: readonly EpisodeL3[]): string[] {
  return episodes.map(ep => ep.episodeId)
}

// sourceRefs 的唯一來源：模型只能從這份索引抄 episodeId 與秒數，不從彙整稿推測。
// 招式 lens 單集最多 8 條，彙整稿卻要寫 10–15 條框架，多出來的取材自其他 lens；
// 實跑時這些框架在只有招式的索引裡挑不到對應，sourceRefs 全空而整條被丟，所以也列出帶秒數的事件。
export function buildFrameSourceIndex(episodes: readonly EpisodeL3[]): string {
  const frameLines = episodes.flatMap(ep => ep.analystFrames.map(f =>
    `- episodeId: ${ep.episodeId} | startSec: ${f.segmentRef.startSec} | endSec: ${f.segmentRef.endSec} | 招式：${f.framePattern} | 引述：${f.citedSource ?? '無'}`,
  ))
  const eventLines = episodes.flatMap(ep => ep.events.map(e =>
    `- episodeId: ${ep.episodeId} | startSec: ${e.segmentRef.startSec} | endSec: ${e.segmentRef.endSec} | 事件：${e.title}`,
  ))
  return `## 招式出處索引\n${[...frameLines, ...eventLines].join('\n')}`
}

export interface TranscriptToDigestParams {
  sourceSlug: string
  sourceKind: SourceKind
  consolidatedMarkdown: string
  episodes: readonly EpisodeL3[]
  promptVars: DeepPipelinePromptVars
  /** 被丟框架的紀錄寫在這裡；沒給就不寫。 */
  runDir?: string
}

export async function distillTranscriptToDigest(params: TranscriptToDigestParams): Promise<Digest> {
  const systemPrompt = buildTranscriptToDigestPrompt(params.promptVars, params.episodes.length)
  const userContent = `sourceSlug: ${params.sourceSlug}\n\n---\n\n${params.consolidatedMarkdown}\n\n---\n\n${buildFrameSourceIndex(params.episodes)}`
  return distillToDigest('distill', systemPrompt, userContent, {
    sourceSlug: params.sourceSlug,
    sourceKind: params.sourceKind,
    rawSourceRef: { url: params.episodes[0]?.url },
    episodes: params.episodes.map(ep => ({ episodeId: ep.episodeId, url: ep.url, durationSec: ep.durationSec, publishedAt: ep.publishedAt })),
    ...(params.runDir ? { droppedFramesPath: join(params.runDir, `${params.sourceSlug}-dropped-frames.json`) } : {}),
  })
}
