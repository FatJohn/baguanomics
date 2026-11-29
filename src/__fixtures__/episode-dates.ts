import type { EpisodeL3 } from '../sources/yt-transcript/schemas.js'

// 固定的 4 集發布時間，讓 prompt baseline 與測試有可重現的集數與期間；刻意亂序以驗證取最早與最晚。
export const FIXTURE_EPISODES: readonly Pick<EpisodeL3, 'publishedAt'>[] = Object.freeze([
  { publishedAt: '2026-11-24T12:00:00Z' },
  { publishedAt: '2026-11-21T12:00:00Z' },
  { publishedAt: '2026-11-27T12:00:00Z' },
  { publishedAt: '2026-11-25T12:00:00Z' },
])
