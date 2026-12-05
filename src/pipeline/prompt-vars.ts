/**
 * Source-aware prompt template variables for the shared deep pipeline.
 *
 * segmenter / lens / consolidator prompts 的 source-specific 字眼參數化。
 */
export interface DeepPipelinePromptVars {
  /** 用於 segmenter / consolidator 開頭定位、例：「財經 ___ 的段落分類員」 */
  sourceKindLabel: string
  /** 用於 lens prompt 內「這集 ___」字眼 */
  episodeWord: string
  /** consolidator 輸出 digest 的 markdown title prefix */
  digestTitlePrefix: string
  /** 投信投顧法禁用語，來自 suanomics 目標 prompt 規格檔（ADR 0008），由 CLI 讀檔後注入 */
  forbiddenPhrases: readonly string[]
}

export type SourcePromptVars = Omit<DeepPipelinePromptVars, 'forbiddenPhrases'>

export const YT_PROMPT_VARS: SourcePromptVars = {
  // 平台名（不含 episode-type 後綴）— segmenter 寫「財經 YouTube 直播」、consolidator
  // 寫「財經 YouTube KOL」、兩處共用詞是 `YouTube`、`直播` 由 `episodeWord` 補上。
  sourceKindLabel: 'YouTube',
  episodeWord: '直播',
  digestTitlePrefix: 'YT Analyst Digest',
}

export const PODCAST_PROMPT_VARS: SourcePromptVars = {
  // 與 YT_PROMPT_VARS 同紀律：sourceKindLabel 只放平台名，產出「財經 Podcast 節目」「這集節目」。
  sourceKindLabel: 'Podcast',
  episodeWord: '節目',
  digestTitlePrefix: 'Podcast Analyst Digest',
}
