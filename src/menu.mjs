import { createClient } from './api.mjs'
import { clearConfig, saveConfig, saveProfile } from './config.mjs'
import { askSecret, pickOne, waitForEnter } from './prompt.mjs'
import { bold, dim, green } from './format.mjs'
import { clearScreen, enterScreen, rule } from './screen.mjs'
import { setBusy } from './busy.mjs'
import { createSpinner } from './spinner.mjs'

// The bare `ok` command is the product, not a shortcut: sign in once, then do
// everything from one screen at a time so nobody has to remember subcommands
// and no menu is ever stacked on top of the one before it.

export const MENU_ITEMS = [
  { id: 'usage', label: 'Usage and credits' },
  { id: 'models', label: 'Models and prices' },
  { id: 'setup', label: 'Connect a tool  (Claude, Codex, OpenCode…)' },
  { id: 'account', label: 'Account' },
  { id: 'doctor', label: 'Run diagnostics' },
  { id: 'upgrade', label: 'Check for CLI updates' },
  { id: 'logout', label: 'Log out' },
  { id: 'quit', label: 'Quit' }
]

export async function loginFlow({ write, warn, settings }) {
  write(`${bold('OpenKodo')} — sign in\n`)
  write(`${rule()}\n\n`)
  write(`Create a key in the console: ${bold('Billing → API keys')}\n`)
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
    await saveConfig({ baseURL: settings.baseURL, apiKey: key, email: usage.email, plan: usage.plan })
    write(`\n${green('signed in')} ${usage.email} · ${usage.plan}\n`)
    return { ...settings, apiKey: key, keyFrom: 'config', email: usage.email, plan: usage.plan }
  } catch (err) {
    warn(`ok: the key was not accepted — ${err.message}\n`)
    return null
  }
}

function actionHeader(write, label) {
  write(`${bold('OpenKodo')}  ${dim(`· ${label}`)}\n`)
  write(`${rule()}\n\n`)
}

export async function homeMenu({ write, warn, settings, actions }) {
  let current = settings
  // Paint from the cached profile: the menu must appear instantly, not after a
  // round trip. A missing cache is refreshed in the background for next time.
  let accountLine = current.email && current.plan ? `${current.email} · ${current.plan}` : ''
  const spinner = createSpinner(write)
  setBusy((label) => spinner.start(label), () => spinner.stop())

  const refreshProfile = (target) => {
    if (!target.apiKey) return
    createClient(target.baseURL, target.apiKey)
      .usage()
      .then((usage) => {
        accountLine = `${usage.email} · ${usage.plan}`
        return saveProfile(usage.email, usage.plan)
      })
      .catch(() => {})
  }
  if (!accountLine) refreshProfile(current)

  const restore = enterScreen(write)

  try {
    while (true) {
      if (!current.apiKey) {
        clearScreen(write)
        const signed = await loginFlow({ write, warn, settings: current })
        if (!signed) return 0
        current = signed
        accountLine = signed.email && signed.plan ? `${signed.email} · ${signed.plan}` : ''
      }

      const index = await pickOne({
        write,
        title: 'OpenKodo',
        subtitle: accountLine || undefined,
        labels: MENU_ITEMS.map((item) => item.label),
        footer: '↑/↓ move · enter select · esc quit'
      })
      if (index === null) return 0

      const item = MENU_ITEMS[index]
      if (item.id === 'quit') return 0

      if (item.id === 'logout') {
        await clearConfig()
        clearScreen(write)
        write(`${bold('OpenKodo')}\n${rule()}\n\nLogged out.\n`)
        await waitForEnter(write)
        current = { ...current, apiKey: '', keyFrom: '', email: '', plan: '' }
        accountLine = ''
        continue
      }

      // Each action gets its own blank screen: the menu that launched it is
      // gone, and comes back only after the result is dismissed.
      clearScreen(write)
      actionHeader(write, item.label)
      try {
        await actions[item.id]()
      } catch (err) {
        warn(`ok: ${err.message}\n`)
      }
      await waitForEnter(write)
      if (item.id === 'account') refreshProfile(current)
    }
  } finally {
    spinner.stop()
    setBusy(null, null)
    restore()
  }
}
