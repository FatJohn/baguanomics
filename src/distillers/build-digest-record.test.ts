import type { DigestResponse } from './digest-response-schema.js'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callStructured } from '../llm.js'
import { distillToDigest } from './build-digest.js'

vi.mock('../llm.js', async importOriginal => ({ ...(await importOriginal<typeof import('../llm.js')>()), callStructured: vi.fn() }))

type ResponseFrame = DigestResponse['analystFrames'][number]

function frame(name: string, sourceRefs: ResponseFrame['sourceRefs']): ResponseFrame {
  return { name, description: 'd', whenToApply: 'w', questions: ['q'], sourceRefs, citedSource: null, unsourcedClaim: false }
}

function response(frames: ResponseFrame[]): DigestResponse {
  return { analystFrames: frames, analysisChecks: [], vocabulary: [], compliance: { redFlags: [], suggestedDisclaimer: null } }
}

const episodes = [{ episodeId: 'vidA', url: 'https://www.youtube.com/watch?v=vidA', durationSec: 0, publishedAt: null }]

describe('distillToDigest：被丟框架寫進 run 目錄', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dropped-frames-'))
    vi.mocked(callStructured).mockReset()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })

  it('有框架被丟時，每次嘗試的被丟框架、原始出處值與原因都寫進檔案', async () => {
    const path = join(dir, 'yt-dropped-frames.json')
    vi.mocked(callStructured)
      .mockResolvedValueOnce(response([frame('all-bad', [{ episodeId: 'ghost', startSec: 1, endSec: 2 }])]))
      .mockResolvedValueOnce(response([frame('keep', [{ episodeId: 'vidA', startSec: 1, endSec: 2 }]), frame('empty', [])]))
    const d = await distillToDigest('distill', 's', 'u', { sourceSlug: 'yt', sourceKind: 'yt-transcript', rawSourceRef: {}, episodes, droppedFramesPath: path })
    expect(d.analystFrames.map(f => f.name)).toEqual(['keep'])
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([
      { attempt: 1, knownEpisodeIds: ['vidA'], frames: [{ name: 'all-bad', sourceRefs: [{ episodeId: 'ghost', startSec: 1, endSec: 2 }], reasons: ['episodeId「ghost」不在本次集數（vidA）'] }] },
      { attempt: 2, knownEpisodeIds: ['vidA'], frames: [{ name: 'empty', sourceRefs: [], reasons: ['sourceRefs 是空的'] }] },
    ])
  })

  it('紀錄檔寫不進去時只印警告，照樣回傳 digest', async () => {
    const path = join(dir, 'gone', 'yt-dropped-frames.json')
    vi.mocked(callStructured).mockResolvedValueOnce(response([frame('keep', [{ episodeId: 'vidA', startSec: 1, endSec: 2 }]), frame('empty', [])]))
    const d = await distillToDigest('distill', 's', 'u', { sourceSlug: 'yt', sourceKind: 'yt-transcript', rawSourceRef: {}, episodes, droppedFramesPath: path })
    expect(d.analystFrames.map(f => f.name)).toEqual(['keep'])
    expect(vi.mocked(console.warn).mock.calls.map(c => String(c[0])).join('\n')).toMatch(/被丟框架紀錄寫不進.*gone/)
    expect(callStructured).toHaveBeenCalledTimes(1)
  })

  it('沒有框架被丟時不寫檔', async () => {
    const path = join(dir, 'yt-dropped-frames.json')
    vi.mocked(callStructured).mockResolvedValueOnce(response([frame('keep', [{ episodeId: 'vidA', startSec: 1, endSec: 2 }])]))
    await distillToDigest('distill', 's', 'u', { sourceSlug: 'yt', sourceKind: 'yt-transcript', rawSourceRef: {}, episodes, droppedFramesPath: path })
    expect(existsSync(path)).toBe(false)
  })
})
