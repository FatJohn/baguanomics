import { describe, expect, it } from 'vitest'
import { findTickerDirections } from './compliance.js'

describe('findTickerDirections', () => {
  it.each([
    ['range with 秒', 'segmentRef 1140–1220 秒提到央行加碼購債'],
    ['hyphen range with s', 'segmentRef 1651-1710s）。央行加碼購債'],
    ['single second', '在 1234 秒處講者說央行加碼'],
    ['field label', 'startSec 1234、央行加碼購債'],
    ['field label with colon', '"endSec": 1290 央行加碼購債'],
    ['label range without unit', 'segmentRef 1140–1220）央行加碼購債'],
  ])('does not treat seconds as a ticker: %s', (_, text) => {
    expect(findTickerDirections(text)).toEqual([])
  })

  it.each([
    ['ticker before verb', '2330 加碼', '2330'],
    ['ticker followed by a hyphen', '2330-台積電之外，建議加碼', '2330'],
    ['ticker after another number', '1234 秒後提到 2454 加碼', '2454'],
  ])('still reports a real ticker: %s', (_, text, ticker) => {
    expect(findTickerDirections(text).map(m => m.ticker)).toContain(ticker)
  })
})
