import { afterEach, describe, expect, it, vi } from 'vitest'
import { callTranscribe, resetLlmUsage } from './llm.js'

// 斷言實際送出的 HTTP 本體，不是 SDK 參數：@ai-sdk/google 會靜默丟掉它不讀的選項。
describe('callTranscribe 送出的請求', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    resetLlmUsage()
  })

  it('向 Google 要求逐字時間戳，並把 word_info 轉成逐字時間', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test-key')
    let body: Record<string, unknown> = {}
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
      body = JSON.parse(String(init.body)) as Record<string, unknown>
      const content = [{ type: 'text', text: '大家好', annotations: [{ type: 'word_info', text: '大家好', start_offset: '0.5s', end_offset: '1.2s' }] }]
      return new Response(JSON.stringify({ steps: [{ content }], usage: { total_input_tokens: 10, total_output_tokens: 3 } }), { headers: { 'content-type': 'application/json' } })
    }))

    const out = await callTranscribe({ stage: 's', audio: new Uint8Array([0xFF, 0xFB, 0x90, 0x00]), durationSec: 60 })

    expect(body.generation_config).toEqual({ transcription_config: { mode: { type: 'verbatim', timestamp_granularities: ['word'] } } })
    expect(out.words).toEqual([{ text: '大家好', startSecond: 0.5, endSecond: 1.2 }])
  })
})
