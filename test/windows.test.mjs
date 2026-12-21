import assert from 'node:assert/strict'
import { test } from 'node:test'

// Load the modules as if the process were running on Windows. ESM caches by
// URL, so the query string gives each simulated platform its own instance.
async function windowsTargets() {
  process.env.OPENKODO_FORCE_PLATFORM = 'win32'
  try {
    return await import(`../src/targets.mjs?win=${Date.now()}`)
  } finally {
    delete process.env.OPENKODO_FORCE_PLATFORM
  }
}

test('on Windows the editor and Antigravity restart through cmd', async () => {
  const { findTarget } = await windowsTargets()
  const vscode = findTarget('vscode')
  assert.equal(vscode.restart.command, 'cmd')
  assert.match(vscode.restart.args.join(' '), /Code\.exe/)
  assert.match(vscode.restart.args.join(' '), /start "" code/)

  const antigravity = findTarget('antigravity')
  assert.equal(antigravity.restart.command, 'cmd')
  assert.match(antigravity.restart.args.join(' '), /LOCALAPPDATA/)
})

test('on Windows the POSIX-only installers are not offered', async () => {
  const { findTarget } = await windowsTargets()
  assert.equal(findTarget('grok').install, null)
  assert.match(findTarget('grok').installHint, /https:\/\/x\.ai\/cli/)
  assert.equal(findTarget('antigravity').install, null)
  assert.match(findTarget('antigravity').installHint, /antigravity\.google/)
})

test('on Windows the major harnesses use their vendor installers', async () => {
  const { findTarget } = await windowsTargets()
  for (const id of ['claude', 'codex', 'opencode']) {
    assert.equal(findTarget(id).install.command, 'powershell', id)
    assert.match(findTarget(id).install.display, /install|OpenCode/i, id)
  }
  assert.equal(findTarget('vscode').install.command, 'code')
})

test('the config directory follows APPDATA on Windows', async () => {
  process.env.OPENKODO_FORCE_PLATFORM = 'win32'
  process.env.APPDATA = 'C:\\Users\\me\\AppData\\Roaming'
  try {
    const { configDir } = await import(`../src/config.mjs?win=${Date.now()}`)
    assert.match(configDir(), /AppData[\\/]Roaming[\\/]openkodo$/)
  } finally {
    delete process.env.OPENKODO_FORCE_PLATFORM
    delete process.env.APPDATA
  }
})
