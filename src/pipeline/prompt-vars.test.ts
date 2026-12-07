import { describe, expect, it } from 'vitest'
import { TEST_YT_VARS } from '../__fixtures__/forbidden-phrases.js'

describe('yT_PROMPT_VARS', () => {
  it('declares sourceKindLabel as "YouTube" (platform-only, episode-type suffix supplied by episodeWord)', () => {
    expect(TEST_YT_VARS.sourceKindLabel).toBe('YouTube')
  })

  it('declares episodeWord as "直播"', () => {
    expect(TEST_YT_VARS.episodeWord).toBe('直播')
  })
})
