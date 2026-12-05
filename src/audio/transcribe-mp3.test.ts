import type { CallTranscribeParams, TranscribedWord } from '../llm.js'
import { describe, expect, it, vi } from 'vitest'
import { stitchTranscript, transcribeMp3 } from './transcribe-mp3.js'

const FRAME_BYTES = 417
const FRAME_SEC = 1152 / 44100

function frames(n: number): Uint8Array {
  const out = new Uint8Array(n * FRAME_BYTES)
  for (let i = 0; i < n; i++)
    out.set([0xFF, 0xFB, 0x90, 0x00], i * FRAME_BYTES)
  return out
}

const w = (text: string, startSecond: number): TranscribedWord => ({ text, startSecond, endSecond: startSecond + 0.5 })

describe('stitchTranscript', () => {
  it('各段的逐字時間加上該段起點，每 15 秒或句末換行並加時間戳', () => {
    const text = stitchTranscript([
      { startSec: 0, text: '', words: [w('大家', 1), w('好。', 2), w('今天', 3), w('聊', 16), w('ETF', 17), w('and', 18), w('AI', 19)] },
      { startSec: 1800, text: '', words: [w('第二段', 5)] },
    ])
    expect(text).toBe([
      '[0:01] 大家好。',
      '[0:03] 今天',
      '[0:16] 聊ETF and AI',
      '[30:05] 第二段',
    ].join('\n'))
  })

  it('某段沒有逐字時間時，整段文字標該段起點', () => {
    expect(stitchTranscript([{ startSec: 3725, text: '整段文字', words: [] }])).toBe('[1:02:05] 整段文字')
  })
})

describe('transcribeMp3', () => {
  it('依上限切段後逐段依序轉寫，stage 帶集數與段號，記帳長度用該段長度', async () => {
    const calls: CallTranscribeParams[] = []
    const call = vi.fn(async (p: CallTranscribeParams) => {
      calls.push(p)
      return { text: `段${calls.length}`, words: [] }
    })
    const out = await transcribeMp3(frames(10), 'ep1', { callTranscribe: call, limits: { maxSec: 1e9, maxBytes: 4 * FRAME_BYTES } })
    expect(calls.map(c => c.stage)).toEqual(['stt:ep1#1', 'stt:ep1#2', 'stt:ep1#3'])
    expect(calls.map(c => c.durationSec)).toEqual([4, 4, 2].map(n => expect.closeTo(n * FRAME_SEC)))
    expect(calls.map(c => c.audio.length)).toEqual([4, 4, 2].map(n => n * FRAME_BYTES))
    expect(out.durationSec).toBeCloseTo(10 * FRAME_SEC)
    expect(out.text).toBe('[0:00] 段1\n[0:00] 段2\n[0:00] 段3')
  })

  it('某段轉寫失敗時整集丟錯，不拼出缺段的逐字稿', async () => {
    const call = vi.fn().mockResolvedValueOnce({ text: 'a', words: [] }).mockRejectedValueOnce(new Error('boom'))
    await expect(transcribeMp3(frames(10), 'ep1', { callTranscribe: call, limits: { maxSec: 1e9, maxBytes: 4 * FRAME_BYTES } })).rejects.toThrow('boom')
    expect(call).toHaveBeenCalledTimes(2)
  })
})
