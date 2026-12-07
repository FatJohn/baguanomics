/**
 * Source-aware prompt template variables for the shared deep pipeline.
 *
 * 抽軌跡與歸納方法 prompt 的 source-specific 字眼參數化。
 */
export interface DeepPipelinePromptVars {
  /** 平台名，prompt 開頭定位用，例：「財經 ___ 直播」 */
  sourceKindLabel: string
  /** 一集叫什麼，例：「直播」「節目」 */
  episodeWord: string
  /** 投信投顧法禁用語，來自 suanomics 目標 prompt 規格檔（ADR 0008），由 CLI 讀檔後注入 */
  forbiddenPhrases: readonly string[]
}

export type SourcePromptVars = Omit<DeepPipelinePromptVars, 'forbiddenPhrases'>

export const YT_PROMPT_VARS: SourcePromptVars = {
  sourceKindLabel: 'YouTube',
  episodeWord: '直播',
}

export const PODCAST_PROMPT_VARS: SourcePromptVars = {
  sourceKindLabel: 'Podcast',
  episodeWord: '節目',
}
