// yt-transcript 來源對外的入口：抓直播頁、字幕與影片資訊。蒸餾階段（trajectory、methods）由 deep pipeline 直接 import。
export { createLogger, type Logger, type RunStats } from './logger.js'
export {
  applySelectionFlags,
  fetchStreamsPage,
  parseStreamsHtml,
  type SelectionFlags,
  type VideoRef,
} from './playlist-resolver.js'
export { extractVideoId, type FetchedTranscript, fetchTranscript, YoutubeError } from './transcript-fetcher.js'
export { fetchVideoRef } from './video-meta.js'
