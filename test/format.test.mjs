import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bar,
  commas,
  duration,
  maskKey,
  percent,
  table,
  untilWindowStart,
  usd
} from '../src/format.mjs'

test('usd formats micro-dollars', () => {
  assert.equal(usd(0), '$0.00')
  assert.equal(usd(1_000_000), '$1.00')
  assert.equal(usd(123_456_789), '$123.46')
  assert.equal(usd(1_234_567_890), '$1,234.57')
  assert.equal(usd(-2_500_000), '-$2.50')
})

test('commas groups thousands', () => {
  assert.equal(commas(0), '0')
  assert.equal(commas(999), '999')
  assert.equal(commas(1000), '1,000')
  assert.equal(commas(1_234_567), '1,234,567')
})

test('percent guards a zero limit', () => {
  assert.equal(percent(50, 0), 0)
  assert.equal(percent(25, 100), 25)
})

test('bar fills proportionally and clamps', () => {
  const count = (pct, width = 20) => [...bar(pct, width)].filter((c) => c === '█').length
  assert.equal(count(0), 0)
  assert.equal(count(50), 10)
  assert.equal(count(100), 20)
  assert.equal(count(150), 20)
  assert.equal(count(-5), 0)
})

test('duration picks a readable unit', () => {
  assert.equal(duration(30_000), '30s')
  assert.equal(duration(5 * 60_000), '5m')
  assert.equal(duration(3_600_000), '1h')
  assert.equal(duration(90 * 60_000), '1h30m')
  assert.equal(duration(72 * 3_600_000), '3d')
})

test('untilWindowStart describes a rolling window', () => {
  const now = Date.UTC(2026, 11, 9, 12, 0, 0)
  assert.equal(untilWindowStart(null, 7 * 86_400_000, now), 'no usage yet')

  const expired = new Date(now - 8 * 86_400_000).toISOString()
  assert.equal(untilWindowStart(expired, 7 * 86_400_000, now), 'frees up now')

  const recent = new Date(now - 6 * 86_400_000).toISOString()
  assert.match(untilWindowStart(recent, 7 * 86_400_000, now), /^frees up in 1d/)
})

test('maskKey never reveals the middle of a key', () => {
  assert.equal(maskKey(''), '(none)')
  const masked = maskKey('ok_live_abcdefghijklmnop')
  assert.ok(masked.endsWith('mnop'))
  assert.ok(!masked.includes('efghij'))
})

test('table aligns numeric columns', () => {
  const out = table(
    [
      ['a', '1'],
      ['bb', '100']
    ],
    [false, true]
  )
  assert.deepEqual(out.split('\n'), ['a     1', 'bb  100'])
})
