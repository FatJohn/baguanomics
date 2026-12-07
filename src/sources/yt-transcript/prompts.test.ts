import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FIXTURE_FORBIDDEN_PHRASES, TEST_YT_VARS } from '../../__fixtures__/forbidden-phrases.js'
import { buildMethodsSystemPrompt, buildTrajectorySystemPrompt } from './prompts.js'

describe('buildTrajectorySystemPrompt', () => {
  const p = buildTrajectorySystemPrompt(TEST_YT_VARS)

  it('asks for steps in the original order and to skip passages without a clear turn', () => {
    expect(p).toContain('按講者原本的順序')
    expect(p).toContain('沒有清楚轉折就不抽')
  })

  it('sets no minimum count or length', () => {
    expect(p).not.toMatch(/至少\s*[\d,]+\s*(條|字)/)
    expect(p).not.toMatch(/最多\s*\d+\s*條/)
    expect(p).toContain('回空陣列')
  })

  it('keeps following a topic past an analogy or interim conclusion until the speaker moves on', () => {
    expect(p).toContain('不在比方或第一個小結收尾')
    expect(p).toContain('質疑自己剛下的結論')
    expect(p).toContain('整集從頭到尾都要讀')
    expect(p).toContain('他沒有接著講就在那裡收尾')
  })

  it('lists every forbidden phrase and exempts the quote', () => {
    for (const phrase of FIXTURE_FORBIDDEN_PHRASES)
      expect(p).toContain(`「${phrase}」`)
    expect(p).toContain('quote 是講者原話，不受禁用詞限制')
  })
})

describe('buildMethodsSystemPrompt', () => {
  const p = buildMethodsSystemPrompt(TEST_YT_VARS)

  it('only accepts habits seen in at least two episodes and rejects what the speaker disowns', () => {
    expect(p).toContain('只收至少兩集的軌跡都出現過的習慣')
    expect(p).toContain('講者自己否定的做法不收')
  })

  it('bans concrete numbers and single names from the method text', () => {
    expect(p).toContain('不得含具體數字與單一標的')
  })

  it('sets no minimum count or length', () => {
    expect(p).not.toMatch(/至少\s*[\d,]+\s*(條|字)/)
    expect(p).not.toMatch(/最多\s*\d+\s*條/)
    expect(p).toContain('回空陣列')
  })

  it('lists every forbidden phrase', () => {
    for (const phrase of FIXTURE_FORBIDDEN_PHRASES)
      expect(p).toContain(`「${phrase}」`)
  })
})

interface Baseline {
  trajectory: string
  methods: string
}

const __dirname = dirname(fileURLToPath(import.meta.url))

const baseline = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../pipeline/__fixtures__/yt-prompts-baseline.json'),
    'utf8',
  ),
) as Baseline

describe('prompt byte-for-byte snapshot', () => {
  it('trajectory prompt with TEST_YT_VARS matches baseline exactly', () => {
    expect(buildTrajectorySystemPrompt(TEST_YT_VARS)).toBe(baseline.trajectory)
  })

  it('methods prompt with TEST_YT_VARS matches baseline exactly', () => {
    expect(buildMethodsSystemPrompt(TEST_YT_VARS)).toBe(baseline.methods)
  })
})
