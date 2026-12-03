export interface DownloadAudioOptions {
  maxBytes: number
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export interface DownloadedAudio {
  data: Uint8Array
  mimeType: string
}

/** 一集財經 podcast 約 1 小時、128 kbps MP3 約 58 MB；上限留足再防住 feed 指到異常大檔。 */
export const DEFAULT_DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024
// 逾時涵蓋讀完整個檔案；150 MB 在 400 KB/s 的 CDN 要 6 分多鐘，留足餘裕。
const DEFAULT_TIMEOUT_MS = 30 * 60_000

function tooLarge(url: string, bytes: number, max: number): Error {
  return new Error(`音檔 ${bytes} bytes 超過下載上限 ${max} bytes：${url}`)
}

export async function downloadAudio(url: string, opts: DownloadAudioOptions): Promise<DownloadedAudio> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS) })
  if (!res.ok)
    throw new Error(`音檔下載 HTTP ${res.status}：${url}`)
  const declared = Number(res.headers.get('content-length'))
  if (declared > opts.maxBytes)
    throw tooLarge(url, declared, opts.maxBytes)

  // 沒給或謊報 content-length 時，邊讀邊算才擋得住。
  const parts: Uint8Array[] = []
  let total = 0
  // for await 提前 throw 時會 cancel 底層 stream，不會把剩下的檔案繼續下載完。
  for await (const value of res.body ?? []) {
    total += value.length
    if (total > opts.maxBytes)
      throw tooLarge(url, total, opts.maxBytes)
    parts.push(value)
  }
  const data = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    data.set(p, at)
    at += p.length
  }
  const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg'
  return { data, mimeType }
}
