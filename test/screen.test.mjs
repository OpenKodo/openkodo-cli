import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clip, frame, panel, rule, visibleLength } from '../src/screen.mjs'

test('frame composes title, body and footer with rules', () => {
  const out = frame({ title: 'OpenKodo', subtitle: 'me · pro', body: ['❯ Usage'], footer: 'esc quit' })
  const lines = out.split('\n')
  assert.equal(lines[0], 'OpenKodo')
  assert.equal(lines[1], 'me · pro')
  assert.ok(lines[2].startsWith('─'))
  assert.equal(lines[3], '❯ Usage')
  assert.equal(lines.at(-1), 'esc quit')
})

test('rule never exceeds the readable width', () => {
  assert.ok(rule(200).replace(/\x1b\[[0-9;]*m/g, '').length <= 72)
})

test('clip shortens plain text and leaves escape-coded text alone', () => {
  assert.ok(clip('x'.repeat(200), 20).length <= 20)
  const coloured = '\x1b[2mhello\x1b[0m'
  assert.equal(clip(coloured, 10), coloured)
})

test('panel draws a closed box of one width', () => {
  const lines = panel({ title: 'OpenKodo', subtitle: 'me · pro', body: ['❯ Usage', '  Models'] })
  assert.ok(lines[0].startsWith('╭'))
  assert.ok(lines.at(-1).startsWith('╰'))
  const widths = new Set(lines.map((line) => visibleLength(line)))
  assert.equal(widths.size, 1, `ragged panel: ${[...widths]}`)
})
