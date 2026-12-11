import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveSettings } from '../src/config.mjs'

test('a saved .dev endpoint is migrated to .ai and persisted', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ok-config-'))
  const dir = join(home, '.config', 'openkodo')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'config.json'),
    JSON.stringify({
      base_url: 'https://api.openkodo.dev',
      api_key: 'ok_live_x',
      email: 'me@example.com',
      plan: 'Pro'
    })
  )

  const previous = process.env.OPENKODO_TEST_HOME
  process.env.OPENKODO_TEST_HOME = home
  try {
    const settings = await resolveSettings('')
    assert.equal(settings.baseURL, 'https://api.openkodo.ai')
    assert.equal(settings.email, 'me@example.com')

    const saved = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'))
    assert.equal(saved.base_url, 'https://api.openkodo.ai')
    assert.equal(saved.api_key, 'ok_live_x')
  } finally {
    if (previous === undefined) delete process.env.OPENKODO_TEST_HOME
    else process.env.OPENKODO_TEST_HOME = previous
  }
})
