import { describe, expect, it } from 'vitest'

describe('ci demo', () => {
  it('fails on purpose to show CI blocks the PR', () => {
    expect(1).toBe(2)
  })
})
