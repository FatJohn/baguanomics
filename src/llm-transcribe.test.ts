import { MockTranscriptionModelV4 } from 'ai/test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callTranscribe, getLlmUsage, resetLlmUsage, TRANSCRIBE_MODEL, transcribeCostUsd } from './llm.js'

const { transcriptionMock, doGenerateMock } = vi.hoisted(() => ({ transcriptionMock: vi.fn(), doGenerateMock: vi.fn() }))

vi.mock('@ai-sdk/google', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ai-sdk/google')>()
  return { ...actual, google: Object.assign((id: string) => actual.google(id), { transcription: transcriptionMock }) }
})

// MPEG-1 Layer III frame header 開頭，讓 AI SDK 自己偵測成 audio/mpeg。
const MP3_BYTES = new Uint8Array([0xFF, 0xFB, 0x90, 0x00, 0, 0, 0, 0])

function generated(text: string): Awaited<ReturnType<MockTranscriptionModelV4['doGenerate']>> {
  return {
    text,
    segments: [{ text: '大家好', startSecond: 0.5, endSecond: 1.2 }],
    language: undefined,
    durationInSeconds: undefined,
    warnings: [],
    response: { timestamp: new Date(0), modelId: TRANSCRIBE_MODEL },
    providerMetadata: { google: { usage: { total_input_tokens: 1200, total_output_tokens: 300 } } },
  }
}

describe('transcribeCostUsd', () => {
  it('按音檔分鐘數乘每分鐘單價', () => {
    expect(transcribeCostUsd(3600)).toBeCloseTo(0.3)
    expect(transcribeCostUsd(90)).toBeCloseTo(0.0075)
  })
})

describe('callTranscribe', () => {
  beforeEach(() => {
    resetLlmUsage()
    doGenerateMock.mockReset().mockResolvedValue(generated('大家好'))
    transcriptionMock.mockReset().mockReturnValue(new MockTranscriptionModelV4({ modelId: TRANSCRIBE_MODEL, doGenerate: doGenerateMock }))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('經 AI SDK 轉寫 MP3、要求逐字時間戳，回文字與逐字時間', async () => {
    const out = await callTranscribe({ stage: 'stt:ep1#1', audio: MP3_BYTES, durationSec: 120 })
    expect(transcriptionMock).toHaveBeenCalledWith(TRANSCRIBE_MODEL)
    const opts = doGenerateMock.mock.calls[0]?.[0] as Parameters<MockTranscriptionModelV4['doGenerate']>[0]
    expect(opts.mediaType).toBe('audio/mpeg')
    expect(opts.providerOptions).toEqual({ google: { wordTimestamp: true } })
    expect(out).toEqual({ text: '大家好', words: [{ text: '大家好', startSecond: 0.5, endSecond: 1.2 }] })
  })

  it('每次呼叫按分鐘單價記進帳本，token 數取 provider 回報值', async () => {
    await callTranscribe({ stage: 'stt:ep1#1', audio: MP3_BYTES, durationSec: 120 })
    expect(getLlmUsage()).toEqual([{ stage: 'stt:ep1#1', model: TRANSCRIBE_MODEL, inputTokens: 1200, outputTokens: 300, costUsd: transcribeCostUsd(120) }])
  })

  it('這次的花費加上已花的會超過 BAGUANOMICS_MAX_USD 時，在打 API 前擋下', async () => {
    vi.stubEnv('BAGUANOMICS_MAX_USD', '0.008')
    await callTranscribe({ stage: 'a', audio: MP3_BYTES, durationSec: 60 })
    await expect(callTranscribe({ stage: 'b', audio: MP3_BYTES, durationSec: 60 })).rejects.toThrow(/BAGUANOMICS_MAX_USD/)
    expect(doGenerateMock).toHaveBeenCalledTimes(1)
    expect(getLlmUsage()).toHaveLength(1)
  })
})
