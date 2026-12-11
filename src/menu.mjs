import { createClient } from './api.mjs'
import { clearConfig, saveConfig } from './config.mjs'
import { askSecret, pickOne } from './prompt.mjs'
import { bold, dim, green } from './format.mjs'

// The bare `ok` command is the product, not a shortcut: sign in once, then do
// everything from one arrow-key menu so nobody has to remember subcommands.

export const MENU_ITEMS = [
  { id: 'usage', label: 'Usage and credits' },
  { id: 'models', label: 'Models and prices' },
  { id: 'setup', label: 'Connect a tool' },
  { id: 'account', label: 'Account' },
  { id: 'doctor', label: 'Run diagnostics' },
  { id: 'upgrade', label: 'Check for CLI updates' },
  { id: 'logout', label: 'Log out' },
  { id: 'quit', label: 'Quit' }
]

export async function loginFlow({ write, warn, settings }) {
  write(`${bold('OpenKodo')} — sign in\n\n`)
  write(`${dim('Create a key in the console: Billing → API keys')}\n`)
  write(`${dim('It starts with ok_live_ and is shown only once.')}\n\n`)
  const key = await askSecret(write, 'Paste your API key: ')
  if (!key) {
    write('cancelled\n')
    return null
  }
  if (!key.startsWith('ok_')) {
    warn('ok: that does not look like an OpenKodo key (expected ok_...)\n')
    return null
  }
  try {
    const usage = await createClient(settings.baseURL, key).usage()
    await saveConfig({ baseURL: settings.baseURL, apiKey: key })
    write(`\n${green('signed in')} ${usage.email} · ${usage.plan}\n\n`)
    return { ...settings, apiKey: key, keyFrom: 'config' }
  } catch (err) {
    warn(`ok: the key was not accepted — ${err.message}\n`)
    return null
  }
}

export async function homeMenu({ write, warn, settings, actions }) {
  let current = settings
  let accountLine = null

  while (true) {
    if (!current.apiKey) {
      const signed = await loginFlow({ write, warn, settings: current })
      if (!signed) return 0
      current = signed
    }

    if (accountLine === null) {
      try {
        const usage = await createClient(current.baseURL, current.apiKey).usage()
        accountLine = `${usage.email} · ${usage.plan}`
      } catch (err) {
        warn(`ok: ${err.message}\n`)
        // Remember the failure: retrying on every redraw would print the same
        // 401 after each action.
        accountLine = ''
      }
    }

    const title = `${bold('OpenKodo')}${accountLine ? `  ${dim(accountLine)}` : ''}`
    const index = await pickOne({
      write,
      title,
      labels: MENU_ITEMS.map((item) => item.label),
      footer: '↑/↓ move · enter select · esc quit'
    })
    if (index === null) return 0

    const item = MENU_ITEMS[index]
    if (item.id === 'quit') return 0

    if (item.id === 'logout') {
      await clearConfig()
      write('Logged out.\n\n')
      current = { ...current, apiKey: '', keyFrom: '' }
      accountLine = null
      continue
    }

    try {
      await actions[item.id]()
    } catch (err) {
      warn(`ok: ${err.message}\n`)
    }
    write('\n')
    // Usage and account can change the numbers shown in the header.
    if (item.id === 'account') accountLine = null
  }
}
