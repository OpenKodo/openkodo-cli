import test from 'node:test'
import assert from 'node:assert/strict'
import { contextLabel, modelPrice, renderUsage } from '../src/main.mjs'

const now = Date.UTC(2026, 11, 9, 12, 0, 0)

test('renderUsage shows every meter and the rolling-window wording', () => {
  const out = renderUsage(
    {
      email: 'a@b.c',
      plan: 'Pro',
      plan_code: 'pro',
      credits_remaining_micros: 150_000_000,
      credits_included_micros: 250_000_000,
      credits_per_5h_micros: 50_000_000,
      cost_5h_micros: 25_000_000,
      credits_per_week_micros: 100_000_000,
      cost_7d_micros: 40_000_000,
      requests_5h: 1204,
      requests_limit_5h: 9000,
      requests_7d: 3882,
      oldest_5h: new Date(now - 4 * 3_600_000).toISOString(),
      oldest_7d: new Date(now - 6 * 86_400_000).toISOString(),
      period_end: new Date(now + 20 * 86_400_000).toISOString()
    },
    now
  )
  for (const want of ['Pro (pro)', 'a@b.c', 'month', '5 hours', '7 days', '$150.00', 'frees up in 1h', 'frees up in 1d']) {
    assert.ok(out.includes(want), `missing ${want}\n${out}`)
  }
  assert.ok(!out.includes('resets'), 'rolling windows must not claim a fixed reset')
})

test('modelPrice covers chat, image and video', () => {
  assert.equal(modelPrice({ kind: 'chat', input_price_micros_per_mtok: 2_000_000, output_price_micros_per_mtok: 10_000_000 }), '$2.00 / $10.00')
  assert.equal(modelPrice({ kind: 'image', per_image_micros: 26_987 }), '$0.03 / image')
  assert.equal(modelPrice({ kind: 'video', per_second_micros: 33_733 }), '$0.03 / sec')
  assert.equal(modelPrice({ kind: 'chat' }), '—')
})

test('contextLabel', () => {
  assert.equal(contextLabel(1_000_000), '1.0M')
  assert.equal(contextLabel(128_000), '128K')
  assert.equal(contextLabel(0), '—')
})

test('--percent keeps every meter and drops every dollar amount', () => {
  const out = renderUsage(
    {
      email: 'a@b.c',
      plan: 'Pro',
      plan_code: 'pro',
      credits_remaining_micros: 150_000_000,
      credits_included_micros: 250_000_000,
      requests_5h: 1204,
      requests_limit_5h: 9000,
      credits_per_5h_micros: 50_000_000,
      cost_5h_micros: 48_000_000,
      credits_per_week_micros: 100_000_000,
      cost_7d_micros: 28_000_000,
      requests_7d: 3882,
      oldest_5h: new Date(now - 4 * 3_600_000).toISOString(),
      oldest_7d: new Date(now - 5 * 86_400_000).toISOString(),
      period_end: new Date(now + 20 * 86_400_000).toISOString()
    },
    now,
    { percent: true }
  )
  assert.ok(!out.includes('$'), out)
  assert.match(out, /40%/)
  assert.match(out, /96%/)
  assert.match(out, /28%/)
})
