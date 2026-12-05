import type { CallTranscribeParams, TranscribedWord } from '../llm.js'
import type { Mp3SplitLimits } from './mp3-split.js'
import { callTranscribe } from '../llm.js'
import { formatTimestamp } from '../sources/yt-transcript/transcript-fetcher.js'
import { splitMp3 } from './mp3-split.js'

// 開逐字時間戳時單次上限 30 分鐘（https://aistudio.google.com/docs/models/gemini-3.5-transcribe）；
// @ai-sdk/google 把音檔 base64 inline 送出，請求上限 20 MB，base64 膨脹 4/3 倍後原始檔要低於 15 MB，再留一點給 JSON。
export const TRANSCRIBE_CHUNK_LIMITS: Mp3SplitLimits = { maxSec: 30 * 60, maxBytes: 14_000_000 }

// 逐字稿每行一個時間戳，格式與 YouTube 字幕相同，segmenter 與 filterTranscript 才讀得懂。
const LINE_BUCKET_SEC = 15
const SENTENCE_END = /[。！？.!?]$/
const ASCII_WORD = /[A-Z0-9]/i

interface TranscribedChunk {
  startSec: number
  text: string
  words: readonly TranscribedWord[]
}

function joinWords(words: readonly string[]): string {
  return words.reduce((line, word) => {
    const needsSpace = ASCII_WORD.test(line.at(-1) ?? '') && ASCII_WORD.test(word[0] ?? '')
    return line + (needsSpace ? ' ' : '') + word
  }, '')
}

export function stitchTranscript(chunks: readonly TranscribedChunk[]): string {
  const lines: { sec: number, words: string[] }[] = []
  for (const chunk of chunks) {
    if (chunk.words.length === 0) {
      lines.push({ sec: chunk.startSec, words: [chunk.text.trim()] })
      continue
    }
    for (const word of chunk.words) {
      const sec = chunk.startSec + word.startSecond
      const last = lines.at(-1)
      const sameLine = last
        && Math.floor(last.sec / LINE_BUCKET_SEC) === Math.floor(sec / LINE_BUCKET_SEC)
        && !SENTENCE_END.test(last.words.at(-1) ?? '')
      if (sameLine)
        last.words.push(word.text)
      else
        lines.push({ sec, words: [word.text] })
    }
  }
  return lines.map(l => `[${formatTimestamp(Math.floor(l.sec))}] ${joinWords(l.words)}`).join('\n')
}

export interface TranscribeMp3Deps {
  callTranscribe: (p: CallTranscribeParams) => Promise<{ text: string, words: TranscribedWord[] }>
  limits: Mp3SplitLimits
}

/** 切段後逐段依序轉寫再拼接；任一段失敗整集丟錯，不交出缺段的逐字稿。 */
export async function transcribeMp3(
  audio: Uint8Array,
  episodeId: string,
  deps: TranscribeMp3Deps = { callTranscribe, limits: TRANSCRIBE_CHUNK_LIMITS },
): Promise<{ text: string, durationSec: number }> {
  const chunks = splitMp3(audio, deps.limits)
  const done: TranscribedChunk[] = []
  for (const [i, chunk] of chunks.entries()) {
    const r = await deps.callTranscribe({ stage: `stt:${episodeId}#${i + 1}`, audio: chunk.data, durationSec: chunk.durationSec })
    done.push({ startSec: chunk.startSec, text: r.text, words: r.words })
  }
  return { text: stitchTranscript(done), durationSec: chunks.reduce((s, c) => s + c.durationSec, 0) }
}
