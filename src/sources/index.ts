import type { TranscriptInput } from '../pipeline/deep-pipeline.js'
import type { Digest, SourceSpec } from '../types.js'
import type { VideoRef } from './yt-transcript/index.js'
import { DEFAULT_DOWNLOAD_MAX_BYTES, downloadAudio } from '../audio/download-audio.js'
import { transcribeMp3 } from '../audio/transcribe-mp3.js'
import { distillCustomToDigest } from '../distillers/custom-to-digest.js'
import { distillSkillToDigest } from '../distillers/skill-to-digest.js'
import { runDeepPipeline } from '../pipeline/deep-pipeline.js'
import { PODCAST_PROMPT_VARS, YT_PROMPT_VARS } from '../pipeline/prompt-vars.js'
import {
  CustomSourceConfigSchema,
  PodcastSourceConfigSchema,
  SkillSourceConfigSchema,
  YtSourceConfigSchema,
} from '../types.js'
import { readCustomText } from './custom-text.js'
import { pMap } from './dispatch-helpers.js'
import { fetchPodcastFeed, selectEpisodes } from './podcast-rss/index.js'
import { fetchSkillMarkdown } from './skill-markdown.js'
import {
  applySelectionFlags,
  extractVideoId,
  fetchStreamsPage,
  fetchTranscript,
  fetchVideoRef,
  parseStreamsHtml,
} from './yt-transcript/index.js'

/** 每次 distill 都要的領域約束；禁用語來自 suanomics 目標 prompt 規格檔。 */
export interface DistillContext {
  forbiddenPhrases: readonly string[]
}

async function dispatchSkill(spec: SourceSpec, ctx: DistillContext): Promise<Digest> {
  const cfg = SkillSourceConfigSchema.parse(spec.config)
  const fetched = await fetchSkillMarkdown(cfg)
  return distillSkillToDigest({
    sourceSlug: spec.slug,
    sourceKind: 'skill-markdown',
    rawContent: fetched.content,
    rawSourceRef: { url: fetched.url },
    forbiddenPhrases: ctx.forbiddenPhrases,
  })
}

async function dispatchCustom(spec: SourceSpec, ctx: DistillContext): Promise<Digest> {
  const cfg = CustomSourceConfigSchema.parse(spec.config)
  const r = readCustomText(cfg)
  return distillCustomToDigest({
    sourceSlug: spec.slug,
    rawContent: r.content,
    localPath: r.localPath,
    forbiddenPhrases: ctx.forbiddenPhrases,
  })
}

// 直播頁的「3 個月前」只夠排序，出處要的發布日讀影片頁；讀不到就標不明，不拿相對時間估的日期充數。
async function toTranscriptInput(v: VideoRef): Promise<TranscriptInput> {
  const [t, ref] = await Promise.all([fetchTranscript(v.videoId), fetchVideoRef(v.videoId, v.durationSec, null)])
  return {
    episodeId: v.videoId,
    title: v.title,
    url: v.url,
    publishedAt: ref.publishedAt,
    durationSec: v.durationSec,
    transcriptText: t.text,
  }
}

// 指定影片時沒有直播頁的 metadata：片長取最後一段字幕的時間，標題與發布時間讀 watch 頁。
export async function videoInputFromUrl(url: string): Promise<TranscriptInput> {
  const videoId = extractVideoId(url)
  if (!videoId)
    throw new Error(`不是可辨識的 YouTube 影片網址：${url}`)
  const t = await fetchTranscript(videoId)
  const durationSec = t.segments.at(-1)?.offsetSec ?? 0
  const ref = await fetchVideoRef(videoId, durationSec, null)
  return {
    episodeId: videoId,
    title: ref.title,
    url: ref.url,
    publishedAt: ref.publishedAt,
    durationSec,
    transcriptText: t.text,
  }
}

async function dispatchYt(spec: SourceSpec, runDir: string, ctx: DistillContext): Promise<Digest> {
  const cfg = YtSourceConfigSchema.parse(spec.config)
  // fetchTranscript 限 concurrency 3 避免 rate limit；LLM stage 的 concurrency 由 runDeepPipeline 處理。
  let inputs: TranscriptInput[]
  if (cfg.videoUrls) {
    inputs = await pMap(cfg.videoUrls, 3, videoInputFromUrl)
  }
  else {
    const html = await fetchStreamsPage(cfg.playlistUrl ?? '')
    const videos = applySelectionFlags(parseStreamsHtml(html), { count: cfg.count, ...(cfg.videoIds ? { videoIds: cfg.videoIds } : {}) })
    const gone = (cfg.videoIds ?? []).filter(id => !videos.some(v => v.videoId === id))
    if (gone.length > 0)
      throw new Error(`直播頁上找不到開跑前檢查過的影片：${gone.join(', ')}`)
    inputs = await pMap(videos, 3, toTranscriptInput)
  }
  return runDeepPipeline(inputs, spec, runDir, { ...YT_PROMPT_VARS, forbiddenPhrases: ctx.forbiddenPhrases })
}

// 逐集序列下載與轉寫：一集音檔可達上百 MB，並行會把記憶體吃滿；轉寫花費也照順序累計，超過上限時停在當集。
async function dispatchPodcast(spec: SourceSpec, runDir: string, ctx: DistillContext): Promise<Digest> {
  const cfg = PodcastSourceConfigSchema.parse(spec.config)
  const episodes = selectEpisodes(await fetchPodcastFeed(cfg.feedUrl), cfg)
  const inputs: TranscriptInput[] = []
  for (const ep of episodes) {
    const audio = await downloadAudio(ep.enclosureUrl, { maxBytes: DEFAULT_DOWNLOAD_MAX_BYTES })
    const t = await transcribeMp3(audio.data, ep.episodeId)
    inputs.push({
      episodeId: ep.episodeId,
      title: ep.title,
      url: ep.pageUrl ?? ep.enclosureUrl,
      publishedAt: ep.publishedAt,
      durationSec: Math.floor(t.durationSec),
      transcriptText: t.text,
    })
  }
  return runDeepPipeline(inputs, spec, runDir, { ...PODCAST_PROMPT_VARS, forbiddenPhrases: ctx.forbiddenPhrases })
}

export async function dispatchSource(spec: SourceSpec, runDir: string, ctx: DistillContext): Promise<Digest> {
  if (spec.kind === 'yt-transcript' && spec.pipeline !== 'deep')
    throw new Error('deep pipeline required for yt-transcript')
  if (spec.kind === 'skill-markdown')
    return dispatchSkill(spec, ctx)
  if (spec.kind === 'custom-text')
    return dispatchCustom(spec, ctx)
  if (spec.kind === 'yt-transcript')
    return dispatchYt(spec, runDir, ctx)
  if (spec.kind === 'podcast-rss')
    return dispatchPodcast(spec, runDir, ctx)
  throw new Error(`unknown source kind: ${String(spec.kind)}`)
}
