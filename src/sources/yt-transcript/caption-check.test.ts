import type { SourceSpec } from '../../types.js'
import type { CaptionCheck, CaptionCheckDeps } from './caption-check.js'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { checkCaptions, failedChecks, formatFailedChecks, formatMissingCaptions, missingCaptions, pinCheckedVideos, splitEmptySources } from './caption-check.js'
import { YoutubeError } from './transcript-fetcher.js'

const lockupHtml = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '__fixtures__/streams-lockup-2026.html'), 'utf8')

const A = 'https://www.youtube.com/watch?v=aaaaaaaaaaa'
const B = 'https://youtu.be/bbbbbbbbbbb'
const C = 'https://www.youtube.com/live/ccccccccccc'
const PLAYLIST = 'https://www.youtube.com/@x/streams'

function urlSpec(videoUrls: string[], slug = 'adhoc-youtube'): SourceSpec {
  return { kind: 'yt-transcript', slug, displayName: slug, pipeline: 'deep', config: { videoUrls } }
}
function playlistSpec(count: number, slug = 'adhoc-youtube-streams'): SourceSpec {
  return { kind: 'yt-transcript', slug, displayName: slug, pipeline: 'deep', config: { playlistUrl: PLAYLIST, count } }
}
const skill: SourceSpec = { kind: 'skill-markdown', slug: 'skill', displayName: 'skill', pipeline: 'light', config: { repoOwner: 'o', repoName: 'r', skillPath: 'p', ref: 'main' } }

/** 沒列在 languages 的影片當成沒有字幕。 */
function fakeDeps(languages: Record<string, string>, html = ''): CaptionCheckDeps & { fetchTranscript: ReturnType<typeof vi.fn> } {
  return {
    fetchTranscript: vi.fn(async (videoId: string) => {
      const language = languages[videoId]
      if (!language)
        throw new YoutubeError('no_transcript', 'fetchTranscript failed: No transcripts are available')
      return { language }
    }),
    fetchStreamsPage: vi.fn(async () => html),
  }
}

describe('checkCaptions', () => {
  it('指定影片：逐支回報有沒有字幕與語系，依輸入順序', async () => {
    const deps = fakeDeps({ aaaaaaaaaaa: 'zh-TW', ccccccccccc: 'en' })
    const checks = await checkCaptions([urlSpec([A, B, C])], deps)
    expect(checks).toEqual([
      { slug: 'adhoc-youtube', videoId: 'aaaaaaaaaaa', url: A, hasCaptions: true, language: 'zh-TW' },
      { slug: 'adhoc-youtube', videoId: 'bbbbbbbbbbb', url: B, hasCaptions: false, reason: 'no_transcript' },
      { slug: 'adhoc-youtube', videoId: 'ccccccccccc', url: C, hasCaptions: true, language: 'en' },
    ])
  })

  it('直播頁：只檢查 count 選中的集數', async () => {
    const deps = fakeDeps({ lockupVid01: 'zh-TW' }, lockupHtml)
    const checks = await checkCaptions([playlistSpec(2)], deps)
    expect(deps.fetchStreamsPage).toHaveBeenCalledWith(PLAYLIST)
    expect(checks.map(c => [c.videoId, c.hasCaptions])).toEqual([['lockupVid01', true], ['lockupVid02', false]])
    expect(checks[0]?.url).toBe('https://www.youtube.com/watch?v=lockupVid01')
  })

  it('非 YouTube 來源不發任何請求', async () => {
    const deps = fakeDeps({})
    expect(await checkCaptions([skill], deps)).toEqual([])
    expect(deps.fetchTranscript).not.toHaveBeenCalled()
    expect(deps.fetchStreamsPage).not.toHaveBeenCalled()
  })

  it('不是 YoutubeError 的失敗記成 fetch_failed，不中斷其他影片的檢查', async () => {
    const deps = fakeDeps({ bbbbbbbbbbb: 'en' })
    deps.fetchTranscript.mockRejectedValueOnce(new Error('socket hang up'))
    const checks = await checkCaptions([urlSpec([A, B])], deps)
    expect(checks).toEqual([
      expect.objectContaining({ videoId: 'aaaaaaaaaaa', hasCaptions: false, reason: 'fetch_failed' }),
      expect.objectContaining({ videoId: 'bbbbbbbbbbb', hasCaptions: true, language: 'en' }),
    ])
  })

  it('認不出的影片網址直接丟錯', async () => {
    await expect(checkCaptions([urlSpec(['https://example.com/watch?v=aaaaaaaaaaa'])], fakeDeps({}))).rejects.toThrow(/不是可辨識的 YouTube 影片網址/)
  })
})

const ok = (slug: string, videoId: string, url: string): CaptionCheck => ({ slug, videoId, url, hasCaptions: true, language: 'zh-TW' })
const missing = (slug: string, videoId: string, url: string): CaptionCheck => ({ slug, videoId, url, hasCaptions: false, reason: 'no_transcript' })

const failed = (slug: string, videoId: string, url: string): CaptionCheck => ({ slug, videoId, url, hasCaptions: false, reason: 'fetch_failed' })

describe('missingCaptions／failedChecks', () => {
  it('請求失敗（fetch_failed）不算沒字幕，另外歸一類', () => {
    const checks = [ok('s', 'aaaaaaaaaaa', A), missing('s', 'bbbbbbbbbbb', B), failed('s', 'ccccccccccc', C)]
    expect(missingCaptions(checks).map(c => c.videoId)).toEqual(['bbbbbbbbbbb'])
    expect(failedChecks(checks).map(c => c.videoId)).toEqual(['ccccccccccc'])
  })

  it('formatFailedChecks 列出全部請求失敗的影片', () => {
    const msg = formatFailedChecks([failed('s', 'aaaaaaaaaaa', A), ok('s', 'bbbbbbbbbbb', B), failed('s', 'ccccccccccc', C)])
    expect(msg).toContain('2 支')
    expect(msg).toContain(A)
    expect(msg).toContain(C)
    expect(msg).not.toContain(B)
  })
})

describe('formatMissingCaptions', () => {
  it('列出全部沒字幕的影片，不只第一支', () => {
    const msg = formatMissingCaptions([ok('s', 'aaaaaaaaaaa', A), missing('s', 'bbbbbbbbbbb', B), missing('s', 'ccccccccccc', C)])
    expect(msg).toContain('2 支')
    expect(msg).toContain(B)
    expect(msg).toContain(C)
    expect(msg).not.toContain(A)
    expect(msg).toContain('--skip-no-captions')
  })
})

describe('pinCheckedVideos', () => {
  it('指定影片：拿掉沒字幕的網址', () => {
    const specs = pinCheckedVideos([urlSpec([A, B, C])], [ok('adhoc-youtube', 'aaaaaaaaaaa', A), missing('adhoc-youtube', 'bbbbbbbbbbb', B), ok('adhoc-youtube', 'ccccccccccc', C)])
    expect(specs).toEqual([urlSpec([A, C])])
  })

  it('直播頁：釘住檢查過且有字幕的集數', () => {
    const checks = [ok('adhoc-youtube-streams', 'lockupVid01', 'u1'), missing('adhoc-youtube-streams', 'lockupVid02', 'u2'), ok('adhoc-youtube-streams', 'lockupVid03', 'u3')]
    const [spec] = pinCheckedVideos([playlistSpec(3)], checks)
    expect(spec?.config).toEqual({ playlistUrl: PLAYLIST, count: 3, videoIds: ['lockupVid01', 'lockupVid03'] })
  })

  it('全部沒字幕的來源整個拿掉，其他來源原樣保留', () => {
    expect(pinCheckedVideos([urlSpec([B]), skill], [missing('adhoc-youtube', 'bbbbbbbbbbb', B)])).toEqual([skill])
  })

  it('沒有缺字幕時指定影片原樣回傳，直播頁仍釘住檢查過的集數', () => {
    const checks = [ok('adhoc-youtube', 'aaaaaaaaaaa', A), ok('adhoc-youtube-streams', 'lockupVid01', 'u1'), ok('adhoc-youtube-streams', 'lockupVid02', 'u2')]
    const specs = pinCheckedVideos([urlSpec([A]), playlistSpec(2), skill], checks)
    expect(specs).toEqual([urlSpec([A]), { ...playlistSpec(2), config: { playlistUrl: PLAYLIST, count: 2, videoIds: ['lockupVid01', 'lockupVid02'] } }, skill])
  })

  it('請求失敗的影片不當成沒字幕拿掉', () => {
    expect(pinCheckedVideos([urlSpec([A, C])], [ok('adhoc-youtube', 'aaaaaaaaaaa', A), failed('adhoc-youtube', 'ccccccccccc', C)])).toEqual([urlSpec([A, C])])
  })
})

describe('splitEmptySources', () => {
  it('直播頁選集後 0 集的來源拿掉，回報 slug 與原因；有集數的與非 YouTube 來源原樣保留', () => {
    const checks = [ok('adhoc-youtube', 'aaaaaaaaaaa', A)]
    const { kept, empty } = splitEmptySources([urlSpec([A]), playlistSpec(3), skill], checks)
    expect(kept).toEqual([urlSpec([A]), skill])
    expect(empty).toEqual([{ slug: 'adhoc-youtube-streams', reason: expect.stringContaining('沒有可蒸餾的集數') }])
  })

  it('集數全部沒字幕的來源不算空來源（交給字幕檢查處理）', () => {
    const { kept, empty } = splitEmptySources([urlSpec([B])], [missing('adhoc-youtube', 'bbbbbbbbbbb', B)])
    expect(kept).toEqual([urlSpec([B])])
    expect(empty).toEqual([])
  })
})
