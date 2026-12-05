/**
 * 把 MP3 在 frame 邊界切成符合單次轉寫上限的幾段，長度由 frame 數精確算出（不依賴 ffmpeg）。
 * 只認 MPEG Layer III；其他格式丟錯，不猜。
 */

export interface Mp3Chunk {
  data: Uint8Array
  startSec: number
  durationSec: number
}

export interface Mp3SplitLimits {
  maxSec: number
  maxBytes: number
}

interface Frame { start: number, length: number, sec: number }

const MPEG1_L3_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const MPEG2_L3_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
const MPEG1_RATES = [44100, 48000, 32000]

function readFrame(buf: Uint8Array, at: number): Frame | null {
  const b1 = buf[at + 1] ?? 0
  const b2 = buf[at + 2] ?? 0
  if (buf[at] !== 0xFF || (b1 & 0xE0) !== 0xE0 || ((b1 >> 1) & 3) !== 1)
    return null
  const version = (b1 >> 3) & 3 // 3＝MPEG-1、2＝MPEG-2、0＝MPEG-2.5、1 保留
  const kbps = (version === 3 ? MPEG1_L3_KBPS : MPEG2_L3_KBPS)[b2 >> 4]
  const baseRate = MPEG1_RATES[(b2 >> 2) & 3]
  if (version === 1 || !kbps || !baseRate)
    return null
  const rate = version === 3 ? baseRate : version === 2 ? baseRate / 2 : baseRate / 4
  const samples = version === 3 ? 1152 : 576
  const length = Math.floor((samples / 8) * kbps * 1000 / rate) + ((b2 >> 1) & 1)
  return at + length <= buf.length ? { start: at, length, sec: samples / rate } : null
}

function id3v2Length(buf: Uint8Array): number {
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33)
    return 0
  const size = ((buf[6] ?? 0) << 21) | ((buf[7] ?? 0) << 14) | ((buf[8] ?? 0) << 7) | (buf[9] ?? 0)
  const footer = ((buf[5] ?? 0) & 0x10) ? 10 : 0
  return 10 + size + footer
}

// Xing／Info frame 記的是整檔的 frame 數，留在切出的第一段會讓解碼端誤判長度。
function isInfoFrame(buf: Uint8Array, f: Frame): boolean {
  const head = new TextDecoder('latin1').decode(buf.subarray(f.start, f.start + Math.min(f.length, 64)))
  return head.includes('Xing') || head.includes('Info')
}

const TRAILING_TAGS = ['TAG', 'APETAGEX', 'ID3']

// 封面圖這類雜訊會碰巧出現像 frame header 的位元組；重新對齊後找到的 frame，後面接得上下一個 frame、檔尾或結尾 tag 才算數。
function followedByFrameOrEnd(buf: Uint8Array, f: Frame): boolean {
  const next = f.start + f.length
  if (next >= buf.length || readFrame(buf, next))
    return true
  const head = new TextDecoder('latin1').decode(buf.subarray(next, next + 8))
  return TRAILING_TAGS.some(tag => head.startsWith(tag))
}

function scanFrames(buf: Uint8Array): Frame[] {
  const frames: Frame[] = []
  let at = id3v2Length(buf)
  while (at < buf.length - 3) {
    const f = readFrame(buf, at)
    const prev = frames.at(-1)
    const inSync = prev !== undefined && at === prev.start + prev.length
    if (!f || (!inSync && !followedByFrameOrEnd(buf, f))) {
      at++
      continue
    }
    if (frames.length > 0 || !isInfoFrame(buf, f))
      frames.push(f)
    at += f.length
  }
  return frames
}

function copyFrames(buf: Uint8Array, frames: readonly Frame[]): Uint8Array {
  const out = new Uint8Array(frames.reduce((n, f) => n + f.length, 0))
  let at = 0
  for (const f of frames) {
    out.set(buf.subarray(f.start, f.start + f.length), at)
    at += f.length
  }
  return out
}

export function splitMp3(buf: Uint8Array, limits: Mp3SplitLimits): Mp3Chunk[] {
  const frames = scanFrames(buf)
  if (frames.length === 0)
    throw new Error('找不到 MPEG Layer III frame，不是可辨識的 MP3')
  const chunks: Mp3Chunk[] = []
  let group: Frame[] = []
  let sec = 0
  let bytes = 0
  let startSec = 0
  const flush = (): void => {
    chunks.push({ data: copyFrames(buf, group), startSec, durationSec: sec })
    startSec += sec
    group = []
    sec = 0
    bytes = 0
  }
  for (const f of frames) {
    if (group.length > 0 && (sec + f.sec > limits.maxSec || bytes + f.length > limits.maxBytes))
      flush()
    group.push(f)
    sec += f.sec
    bytes += f.length
  }
  flush()
  return chunks
}
