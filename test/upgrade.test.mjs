import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareVersions } from '../src/upgrade.mjs'
import { renderPicker } from '../src/connect.mjs'
import { TARGETS } from '../src/targets.mjs'

test('compareVersions orders releases', () => {
  assert.equal(compareVersions('0.1.3', '0.1.2'), 1)
  assert.equal(compareVersions('0.1.2', '0.1.3'), -1)
  assert.equal(compareVersions('0.1.3', '0.1.3'), 0)
  assert.equal(compareVersions('v1.0.0', '0.9.9'), 1)
  assert.equal(compareVersions('1.10.0', '1.9.0'), 1)
  // A pre-release sorts before its release.
  assert.equal(compareVersions('1.0.0-beta', '1.0.0'), -1)
  assert.equal(compareVersions('1.0.0', '1.0.0-beta'), 1)
})

test('the picker marks the recommended target and the cursor', () => {
  const lines = renderPicker(TARGETS, 0).split('\n')
  assert.equal(lines.length, TARGETS.length)
  assert.match(lines[0], /❯/)
  assert.match(lines[0], /recommended/)
  assert.equal((lines[0].match(/recommended/g) ?? []).length, 1)
})

test('exactly one target is recommended', () => {
  assert.equal(TARGETS.filter((t) => t.recommended).length, 1)
})

test('every target exposes what the picker and setup need', () => {
  for (const t of TARGETS) {
    assert.ok(t.id && t.label && t.hint, t.id)
    assert.equal(typeof t.configPath, 'function', t.id)
    assert.equal(typeof t.apply, 'function', t.id)
  }
})
