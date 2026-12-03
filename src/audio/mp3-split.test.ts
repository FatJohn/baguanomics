import { describe, expect, it } from 'vitest'
import { splitMp3 } from './mp3-split.js'

// MPEG-1 Layer III、128 kbps、44.1 kHz、無 padding：每個 frame 417 bytes、1152 個 sample。
const FRAME_BYTES = 417
const FRAME_SEC = 1152 / 44100

function frame(fill = 0): Uint8Array {
  const f = new Uint8Array(FRAME_BYTES).fill(fill)
  f.set([0xFF, 0xFB, 0x90, 0x00])
  return f
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

function frames(n: number): Uint8Array {
  return concat(...Array.from({ length: n }, (_, i) => frame(i % 200 + 1)))
}

const NO_LIMIT = { maxSec: 1e9, maxBytes: 1e12 }

describe('splitMp3', () => {
  it('沒超過上限時回一段，長度由 frame 數算出', () => {
    const chunks = splitMp3(frames(100), NO_LIMIT)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]?.startSec).toBe(0)
    expect(chunks[0]?.durationSec).toBeCloseTo(100 * FRAME_SEC)
    expect(chunks[0]?.data.length).toBe(100 * FRAME_BYTES)
  })

  it('依秒數上限在 frame 邊界切段，各段起點累加、拼回來等於原始 frame 資料', () => {
    const buf = frames(100)
    const chunks = splitMp3(buf, { maxSec: 30 * FRAME_SEC + 1e-9, maxBytes: 1e12 })
    expect(chunks.map(c => c.data.length / FRAME_BYTES)).toEqual([30, 30, 30, 10])
    expect(chunks.map(c => c.startSec)).toEqual([0, 30, 60, 90].map(n => expect.closeTo(n * FRAME_SEC)))
    expect(concat(...chunks.map(c => c.data))).toEqual(buf)
  })

  it('依 byte 上限切段', () => {
    const chunks = splitMp3(frames(10), { maxSec: 1e9, maxBytes: 4 * FRAME_BYTES })
    expect(chunks.map(c => c.data.length / FRAME_BYTES)).toEqual([4, 4, 2])
  })

  it('略過開頭的 ID3v2 tag、結尾的 ID3v1 tag 與 Xing 資訊 frame', () => {
    const id3v2 = concat(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 10]), new Uint8Array(10))
    const xing = frame()
    xing.set([0x58, 0x69, 0x6E, 0x67], 36)
    const id3v1 = concat(new Uint8Array([0x54, 0x41, 0x47]), new Uint8Array(125))
    const body = frames(5)
    const chunks = splitMp3(concat(id3v2, xing, body, id3v1), NO_LIMIT)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]?.data).toEqual(body)
  })

  it('frame 之間夾雜訊時往後找下一個 frame header', () => {
    const chunks = splitMp3(concat(frames(3), new Uint8Array([1, 2, 3]), frames(2)), NO_LIMIT)
    expect(chunks[0]?.durationSec).toBeCloseTo(5 * FRAME_SEC)
  })

  it('雜訊裡碰巧像 frame header 的位元組，後面接不上下一個 frame 就不算', () => {
    const junk = new Uint8Array(FRAME_BYTES * 2).fill(0x11)
    junk.set([0xFF, 0xFB, 0x90, 0x00])
    const chunks = splitMp3(concat(frames(3), new Uint8Array([0x41, 0x50, 0x45]), junk), NO_LIMIT)
    expect(chunks[0]?.durationSec).toBeCloseTo(3 * FRAME_SEC)
  })

  it('找不到任何 MPEG Layer III frame 時丟錯', () => {
    expect(() => splitMp3(new TextEncoder().encode('<html>not audio</html>'), NO_LIMIT)).toThrow(/MP3/)
  })
})
