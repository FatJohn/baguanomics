import { describe, expect, it } from 'vitest'
import { findTickerDirections } from './compliance.js'

describe('findTickerDirections', () => {
  it.each([
    ['range with 秒', 'segmentRef 1140–1220 秒提到央行加碼購債'],
    ['hyphen range with s', 'segmentRef 1651-1710s）。央行加碼購債'],
    ['range without field label', '（1140–1220 秒）央行加碼購債'],
    ['range without label, hyphen and s', '（1651-1710s）央行加碼購債'],
    ['list of seconds', '1140、1220 秒處央行加碼購債'],
    ['single second', '在 1234 秒處講者說央行加碼'],
    ['field label', 'startSec 1234、央行加碼購債'],
    ['field label with colon', '"endSec": 1290 央行加碼購債'],
    ['label range without unit', 'segmentRef 1140–1220）央行加碼購債'],
    ['label with full-width bracket', 'segmentRef（1140–1220）央行加碼購債'],
    ['label with square bracket list', 'segmentRef: [1140, 1220] 央行加碼購債'],
    ['label in other case and snake case', 'SegmentRef 1140、start_sec 1220 央行加碼購債'],
  ])('does not treat seconds as a ticker: %s', (_, text) => {
    expect(findTickerDirections(text)).toEqual([])
  })

  it.each([
    ['ticker before verb', '2330 加碼', '2330'],
    ['ticker followed by a hyphen', '2330-台積電之外，建議加碼', '2330'],
    ['ticker after another number', '1234 秒後提到 2454 加碼', '2454'],
    ['ticker after a seconds field', 'segmentRef 1140–1220 秒：2330 加碼', '2330'],
    ['ticker before 秒拉', '2454秒拉漲停，加碼', '2454'],
    ['ticker before 秒殺', '2330 秒殺漲停，建議加碼', '2330'],
    ['ticker before a short duration', '2330 到 3 秒內拉漲停，加碼', '2330'],
    ['ticker before S&P', '2330 S&P 加碼', '2330'],
    ['ticker before an English word', '2330 sell，加碼', '2330'],
  ])('still reports a real ticker: %s', (_, text, ticker) => {
    expect(findTickerDirections(text).map(m => m.ticker)).toContain(ticker)
  })
})
