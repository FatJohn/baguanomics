import { z } from 'zod'

export const SourceKindSchema = z.enum(['yt-transcript', 'podcast-rss', 'skill-markdown', 'custom-text'])
export type SourceKind = z.infer<typeof SourceKindSchema>

// 搬自 suanomics v0 packages/jobs/src/types.ts（原本是 job queue payload 的一部分）。
export const SourceSpecSchema = z.object({
  kind: SourceKindSchema,
  slug: z.string().min(1),
  displayName: z.string().min(1),
  pipeline: z.enum(['light', 'deep']).default('light'),
  config: z.record(z.string(), z.unknown()),
})
export type SourceSpec = z.infer<typeof SourceSpecSchema>

// knip-ignore -- public API surface for source plugin authors (pipeline config types)
export const PipelineKindSchema = z.enum(['deep', 'light'])
// knip-ignore -- public API type for plugin authors
export type PipelineKind = z.infer<typeof PipelineKindSchema>

// playlistUrl 取頻道直播頁最新 count 集；videoUrls 直接指定影片（任一必填）。
// videoIds 只配 playlistUrl：跳過沒字幕的集數後，釘住開跑前檢查過的那幾集。
export const YtSourceConfigSchema = z.object({
  playlistUrl: z.string().url().optional(),
  videoUrls: z.array(z.string().url()).min(1).optional(),
  count: z.number().int().positive().default(5),
  videoIds: z.array(z.string().min(1)).min(1).optional(),
}).refine(c => (c.playlistUrl === undefined) !== (c.videoUrls === undefined), {
  message: 'yt-transcript 的 config 要恰好提供 playlistUrl 或 videoUrls 其中一個',
})
// knip-ignore -- public API type for source config authors
export type YtSourceConfig = z.infer<typeof YtSourceConfigSchema>

// feedUrl 取 feed 最新 count 集；episodeIds 是開跑前檢查過的集數，釘住免得 dispatch 重抓 feed 時換集。
export const PodcastSourceConfigSchema = z.object({
  feedUrl: z.string().url(),
  count: z.number().int().positive().default(5),
  episodeIds: z.array(z.string().min(1)).min(1).optional(),
})
// knip-ignore -- public API type for source config authors
export type PodcastSourceConfig = z.infer<typeof PodcastSourceConfigSchema>

export const SkillSourceConfigSchema = z.object({
  repoOwner: z.string().min(1),
  repoName: z.string().min(1),
  skillPath: z.string().min(1),
  ref: z.string().default('main'),
})
// knip-ignore -- public API type for source config authors
export type SkillSourceConfig = z.infer<typeof SkillSourceConfigSchema>

export const CustomSourceConfigSchema = z.object({
  filePath: z.string().min(1),
})
// knip-ignore -- public API type for source config authors
export type CustomSourceConfig = z.infer<typeof CustomSourceConfigSchema>

// --- Digest ---

// 逐字稿的出處是影片網址加起訖秒數與發布時間（null＝不明）；skill markdown 是檔案網址、文字檔只有檔名，不帶秒數與發布時間。
export const FrameSourceSchema = z.object({
  url: z.string().min(1),
  startSec: z.number().int().nonnegative().optional(),
  endSec: z.number().int().nonnegative().optional(),
  publishedAt: z.string().datetime().nullable().optional(),
}).refine(s => (s.startSec === undefined) === (s.endSec === undefined), {
  message: '出處的 startSec 與 endSec 要同時提供或同時省略',
}).refine(s => s.startSec === undefined || s.endSec === undefined || s.endSec >= s.startSec, {
  message: '出處的 endSec 不得小於 startSec',
})

const AnalystFrameSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  whenToApply: z.string().min(1),
  questions: z.array(z.string().min(1)).min(1),
  sources: z.array(FrameSourceSchema).min(1),
  // 框架裡的數字或經驗法則講者說是引述誰；unsourcedClaim 是有這類說法但素材沒講來源（出處不明）。
  citedSource: z.string().min(1).nullable(),
  unsourcedClaim: z.boolean(),
})

const AnalysisCheckSchema = z.object({
  name: z.string().min(1),
  purpose: z.string().min(1),
  inputsNeeded: z.array(z.string()),
})

const VocabularyItemSchema = z.object({
  id: z.string().min(1),
  preferred: z.string().min(1),
  avoid: z.array(z.string()),
  reason: z.string(),
})

const RedFlagItemSchema = z.object({
  id: z.string().min(1),
  rule: z.string().min(1),
})

// 思路軌跡：講者談一個題目時實際走過的步驟，按原順序。quote 是逐字稿原話，sec 是它所在的秒數；
// why 是從上一步跳到這一步的理由，第一步沒有上一步所以是 null。
const TrajectoryStepSchema = z.object({
  quote: z.string().min(1),
  sec: z.number().int().nonnegative(),
  move: z.string().min(1),
  why: z.string().min(1).nullable(),
})

export const TrajectorySchema = z.object({
  id: z.string().min(1),
  episodeId: z.string().min(1),
  url: z.string().min(1),
  publishedAt: z.string().datetime().nullable(),
  topic: z.string().min(1),
  steps: z.array(TrajectoryStepSchema).min(2),
})
export type Trajectory = z.infer<typeof TrajectorySchema>

// 方法：從多集軌跡歸納出的轉折習慣。evidence 指回軌跡的哪幾步（steps 從 1 起），source 是那幾步的影片位置。
export const MethodSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  whenToUse: z.string().min(1),
  evidence: z.array(z.object({
    trajectoryId: z.string().min(1),
    steps: z.array(z.number().int().positive()).min(1),
    source: FrameSourceSchema,
  })).min(2),
})
export type Method = z.infer<typeof MethodSchema>

const ComplianceSchema = z.object({
  redFlags: z.array(RedFlagItemSchema).default([]),
  suggestedDisclaimer: z.string().nullish().transform(v => v ?? undefined),
})

const RawSourceRefSchema = z.object({
  url: z.string().url().nullish().transform(v => v ?? undefined).optional(),
  localPath: z.string().nullish().transform(v => v ?? undefined).optional(),
  commitSha: z.string().nullish().transform(v => v ?? undefined).optional(),
})

// 逐字稿來源產軌跡與方法、不產框架；skill markdown 與文字檔來源只產框架，一條都沒有就是蒸餾失敗。
const TRANSCRIPT_KINDS: readonly SourceKind[] = ['yt-transcript', 'podcast-rss']

export const DigestSchema = z.object({
  sourceSlug: z.string().min(1),
  sourceKind: SourceKindSchema,
  generatedAt: z.string().datetime(),
  analystFrames: z.array(AnalystFrameSchema),
  analysisChecks: z.array(AnalysisCheckSchema).default([]),
  vocabulary: z.array(VocabularyItemSchema).default([]),
  compliance: ComplianceSchema.optional(),
  trajectories: z.array(TrajectorySchema).default([]),
  methods: z.array(MethodSchema).default([]),
  rawSourceRef: RawSourceRefSchema,
}).refine(d => d.analystFrames.length > 0 || TRANSCRIPT_KINDS.includes(d.sourceKind), {
  message: 'skill-markdown 與 custom-text 來源至少要有一條框架',
  path: ['analystFrames'],
})
export type Digest = z.infer<typeof DigestSchema>
export type AnalystFrame = z.infer<typeof AnalystFrameSchema>
export type FrameSource = z.infer<typeof FrameSourceSchema>
// knip-ignore -- public API type used by merger and compiler consumers
export type VocabularyItem = z.infer<typeof VocabularyItemSchema>
// knip-ignore -- public API type used by compiler compliance consumers
export type RedFlagItem = z.infer<typeof RedFlagItemSchema>

// --- MergedDraft ---

const FrameItemSchema = z.object({
  id: z.string().min(1),
  sourceSlug: z.string(),
  frame: AnalystFrameSchema,
})

const VocabItemSchema = z.object({
  id: z.string().min(1),
  sourceSlug: z.string(),
  entry: VocabularyItemSchema,
})

const RedFlagDraftItemSchema = z.object({
  id: z.string().min(1),
  sourceSlug: z.string(),
  entry: z.object({
    id: z.string().min(1),
    rule: z.string(),
  }),
})

export const MergedDraftSchema = z.object({
  generatedAt: z.string().datetime(),
  sources: z.array(SourceSpecSchema),
  frames: z.array(z.object({
    groupKey: z.string(),
    items: z.array(FrameItemSchema).min(1),
  })),
  vocabulary: z.array(VocabItemSchema),
  redFlags: z.array(RedFlagDraftItemSchema),
  // 舊 run 的 draft 沒有這兩欄，補空陣列才能照樣 compile。
  trajectories: z.array(z.object({ id: z.string().min(1), sourceSlug: z.string(), trajectory: TrajectorySchema })).default([]),
  methods: z.array(z.object({ id: z.string().min(1), sourceSlug: z.string(), method: MethodSchema })).default([]),
  rawSourceRefs: z.array(z.object({
    sourceSlug: z.string(),
    ref: z.object({
      url: z.string().optional(),
      localPath: z.string().optional(),
      commitSha: z.string().optional(),
    }),
  })),
})
export type MergedDraft = z.infer<typeof MergedDraftSchema>
