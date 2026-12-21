import assert from 'node:assert/strict'
import { readFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  compareVersions,
  isSelfContained,
  selfContainedInstaller,
  upgradeCommand
} from '../src/upgrade.mjs'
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

test('a standalone install is detected and updates itself with the release installer', () => {
  assert.equal(isSelfContained({ OPENKODO_SELF_CONTAINED: '1' }), true)
  assert.equal(isSelfContained({}), false)
  assert.match(selfContainedInstaller('darwin').url, /install\.sh$/)
  assert.match(selfContainedInstaller('win32').url, /install\.ps1$/)
})

test('a standalone upgrade downloads and runs the release installer', { skip: process.platform === 'win32' }, async () => {
  const marker = join(tmpdir(), `openkodo-upgrade-test-${process.pid}`)
  const oldFetch = globalThis.fetch
  const oldMarker = process.env.OPENKODO_SELF_CONTAINED
  process.env.OPENKODO_SELF_CONTAINED = '1'
  globalThis.fetch = async (url) => {
    if (String(url).includes('registry.npmjs.org')) {
      return new Response(JSON.stringify({ version: '0.1.99' }), { status: 200 })
    }
    return new Response(`printf '%s' "$OPENKODO_VERSION" > ${marker}\n`, { status: 200 })
  }
  try {
    let output = ''
    const code = await upgradeCommand([], {
      write: (text) => {
        output += text
      },
      warn: (text) => {
        output += text
      },
      current: '0.1.15',
      parseArgs: () => ({ flags: {}, positional: [] })
    })
    assert.equal(code, 0, output)
    assert.equal(await readFile(marker, 'utf8'), '0.1.99')
    assert.match(output, /upgraded/)
  } finally {
    globalThis.fetch = oldFetch
    if (oldMarker === undefined) delete process.env.OPENKODO_SELF_CONTAINED
    else process.env.OPENKODO_SELF_CONTAINED = oldMarker
    await unlink(marker).catch(() => {})
  }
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
