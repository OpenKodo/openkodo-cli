import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { MENU_ITEMS } from '../src/menu.mjs'
import { renderMenu } from '../src/prompt.mjs'

const BIN = new URL('../bin/ok.mjs', import.meta.url).pathname

test('the menu covers everything a customer needs', () => {
  const ids = MENU_ITEMS.map((i) => i.id)
  for (const required of ['usage', 'models', 'setup', 'account', 'logout', 'quit']) {
    assert.ok(ids.includes(required), `missing ${required}`)
  }
  assert.equal(new Set(ids).size, ids.length, 'ids must be unique')
})

test('the connect row names the tools it supports', () => {
  const setup = MENU_ITEMS.find((item) => item.id === 'setup')
  for (const name of ['Claude', 'Codex', 'OpenCode']) {
    assert.match(setup.label, new RegExp(name), name)
  }
})

test('renderMenu puts the cursor on the selected row', () => {
  const lines = renderMenu(['one', 'two'], 1).split('\n')
  assert.match(lines[1], /❯/)
  assert.doesNotMatch(lines[0], /❯/)
})

test('bare ok without a terminal prints help instead of blocking', () => {
  const home = mkdtempSync()
  const result = spawnSync(process.execPath, [BIN], {
    env: { ...process.env, OPENKODO_TEST_HOME: home, OPENKODO_API_KEY: '' },
    input: '',
    encoding: 'utf8'
  })
  assert.equal(result.status, 0)
  assert.match(result.stdout, /Usage:/)
})

test('ok logout removes the saved key', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ok-logout-'))
  const dir = join(home, '.config', 'openkodo')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'config.json'), JSON.stringify({ base_url: 'https://api.openkodo.ai', api_key: 'ok_live_x' }))

  const result = spawnSync(process.execPath, [BIN, 'logout'], {
    env: { ...process.env, OPENKODO_TEST_HOME: home },
    encoding: 'utf8'
  })
  assert.equal(result.status, 0)
  assert.match(result.stdout, /removed/i)
  await assert.rejects(() => readFile(join(dir, 'config.json'), 'utf8'))
})

function mkdtempSync() {
  return spawnSync(process.execPath, ['-e', 'console.log(require("node:os").tmpdir())'], { encoding: 'utf8' }).stdout.trim()
}
