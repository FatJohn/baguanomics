import { describe, expect, it, vi } from 'vitest'
import { downloadAudio } from './download-audio.js'

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      for (const ch of chunks)
        c.enqueue(ch)
      c.close()
    },
  })
}

function fetchReturning(res: Response): typeof fetch {
  return vi.fn(async () => res) as unknown as typeof fetch
}

describe('downloadAudio', () => {
  it('回傳音檔 bytes 與去掉參數的 content-type', async () => {
    const res = new Response(streamOf([new Uint8Array([1, 2]), new Uint8Array([3])]), { headers: { 'content-type': 'audio/mpeg; charset=binary' } })
    const out = await downloadAudio('https://x/a.mp3', { maxBytes: 10, fetchImpl: fetchReturning(res) })
    expect([...out.data]).toEqual([1, 2, 3])
    expect(out.mimeType).toBe('audio/mpeg')
  })

  it('content-length 超過上限時不讀內容就丟錯', async () => {
    const res = new Response(streamOf([new Uint8Array(1)]), { headers: { 'content-length': '11' } })
    await expect(downloadAudio('https://x/a.mp3', { maxBytes: 10, fetchImpl: fetchReturning(res) })).rejects.toThrow(/超過下載上限/)
  })

  it('沒給 content-length 時邊讀邊算，超過上限就停', async () => {
    const res = new Response(streamOf([new Uint8Array(6), new Uint8Array(6)]))
    await expect(downloadAudio('https://x/a.mp3', { maxBytes: 10, fetchImpl: fetchReturning(res) })).rejects.toThrow(/超過下載上限/)
  })

  it('回應非 2xx 時丟錯並附網址', async () => {
    const res = new Response('nope', { status: 404 })
    await expect(downloadAudio('https://x/a.mp3', { maxBytes: 10, fetchImpl: fetchReturning(res) })).rejects.toThrow(/404.*https:\/\/x\/a\.mp3/)
  })
})
