import { APIError, createClient } from './api.mjs'
import { clearConfig, DEFAULT_BASE_URL, resolveSettings, saveConfig, saveProfile } from './config.mjs'
import { connectCommand, renderTargetList } from './connect.mjs'
import { findTarget, TARGETS } from './targets.mjs'
import { createRequire } from 'node:module'
import { upgradeCommand } from './upgrade.mjs'
import { homeMenu } from './menu.mjs'
import {
  bar,
  bold,
  colors,
  commas,
  dim,
  duration,
  green,
  maskKey,
  percent,
  red,
  table,
  untilWindowStart,
  usd
} from './format.mjs'

// Read once from package.json so `ok version` can never drift from the release
// that was actually published.
export const VERSION = createRequire(import.meta.url)('../package.json').version

const EXIT_OK = 0
const EXIT_ERROR = 1
const EXIT_AUTH = 2
const EXIT_NETWORK = 3

const HELP = `ok — OpenKodo CLI

Usage:
  ok <command> [flags]

Commands:
  ok <tool>              Point a tool at OpenKodo (claude, codex, opencode, ...)
  connect [tool]         Same, spelled out; with no tool it asks
  ok                     Open the menu: usage, models, setup and settings
  auth login --key KEY   Save an API key for this machine
  auth status            Show the configured key and account
  auth logout            Remove the saved key
  logout                 Same as auth logout
  whoami                 Account, plan and renewal date
  usage                  Plan, 5-hour and 7-day usage
  models                 Model catalogue and official prices
  ping                   Measure API latency
  doctor                 Check config, network, auth and clock
  upgrade                Install the latest release of this CLI
  version                Print the CLI version
  help                   Show this help

Flags:
  --json                 Machine-readable output (automatic when piped)
  --watch                Usage: refresh until interrupted
  --percent              Usage: percentages only, no dollar amounts
  --interval 5s          Usage: refresh interval
  --no-color             Disable ANSI colour
  --base-url URL         API base URL (default ${DEFAULT_BASE_URL})

Environment:
  OPENKODO_API_KEY       API key, overrides the saved config
  OPENKODO_BASE_URL      API base URL
  NO_COLOR               Disable colour

Examples:
  ok claude
  ok
  ok auth login --key ok_live_...
  ok usage
  ok usage --json | jq .credits_remaining_micros
  ok usage --watch --interval 3s
  ok models | head -20
`

// A tiny flag parser: one value flag list, one boolean list, positionals kept
// in order. Node's util.parseArgs is newer than the supported floor, and this
// keeps behaviour identical across versions.
function parseArgs(argv, { bools = [], values = [] } = {}) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const [rawName, inline] = arg.slice(2).split('=', 2)
    if (bools.includes(rawName)) {
      flags[rawName] = inline === undefined ? true : inline !== 'false'
    } else if (values.includes(rawName)) {
      flags[rawName] = inline ?? argv[++i]
    } else {
      throw new Error(`unknown flag --${rawName}`)
    }
  }
  return { flags, positional }
}

function parseInterval(value) {
  if (!value) return 5000
  const match = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(value)
  if (!match) throw new Error(`invalid --interval ${value}`)
  const n = Number(match[1])
  const unit = match[2] ?? 's'
  const ms = unit === 'ms' ? n : unit === 'm' ? n * 60_000 : n * 1000
  return Math.max(1000, Math.round(ms))
}

export async function run(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout
  const stderr = io.stderr ?? process.stderr
  colors.enabled = Boolean(stdout.isTTY) && !process.env.NO_COLOR

  const write = (s) => stdout.write(s)
  const warn = (s) => stderr.write(s)

  const command = argv[0]
  const rest = argv.slice(1)

  const fail = (err) => {
    warn(`ok: ${err.message}\n`)
    if (err instanceof APIError && (err.status === 401 || err.status === 403)) return EXIT_AUTH
    if (/cannot reach/i.test(err.message)) return EXIT_NETWORK
    return EXIT_ERROR
  }

  // The menu reuses the same command implementations, so a menu action and a
  // typed command can never drift apart.
  const actions = {
    usage: () => usage([], write, warn, fail),
    models: () => models([], write, fail),
    setup: () => connect([], write, warn),
    account: () => whoami([], write, fail),
    doctor: () => doctor([], write, fail),
    upgrade: () => upgradeCommand(['--check'], { write, warn, current: VERSION, parseArgs })
  }

  // A bare `ok` opens the menu. Pipes and CI get help so a non-interactive
  // run never blocks on a prompt.
  if (command === undefined) {
    if (!process.stdin.isTTY) {
      write(HELP)
      return EXIT_OK
    }
    const settings = await resolveSettings('')
    return await homeMenu({ write, warn, settings, actions })
  }

  try {
    switch (command) {
      case 'help':
      case '-h':
      case '--help':
        write(HELP)
        return EXIT_OK
      case 'version':
      case '--version':
      case '-v':
        write(`ok ${VERSION}\n`)
        return EXIT_OK
      case 'logout': {
        await clearConfig()
        write('Saved credentials removed.\n')
        if (process.env.OPENKODO_API_KEY) {
          write('OPENKODO_API_KEY is still set in this shell; unset it to fully sign out.\n')
        }
        return EXIT_OK
      }
      case 'connect':
        return await connect(rest, write, warn)
      case 'auth':
        return await auth(rest, write, warn, fail)
      case 'whoami':
        return await whoami(rest, write, fail)
      case 'usage':
        return await usage(rest, write, warn, fail)
      case 'models':
        return await models(rest, write, fail)
      case 'ping':
        return await ping(rest, write, fail)
      case 'doctor':
        return await doctor(rest, write, fail)
      case 'upgrade':
        return await upgradeCommand(rest, { write, warn, current: VERSION, parseArgs })
      default:
        if (findTarget(command)) {
          return await connect(argv, write, warn)
        }
        warn(`ok: unknown command "${command}"\n\n${HELP}`)
        return EXIT_ERROR
    }
  } catch (err) {
    return fail(err)
  }
}

// ---- auth ----------------------------------------------------------------

async function connect(rest, write, warn) {
  const { flags, positional } = parseArgs(rest, {
    values: ['base-url', 'model'],
    bools: ['json', 'yes', 'dry-run']
  })
  if (positional[0] && !findTarget(positional[0])) {
    warn(`ok: unknown tool "${positional[0]}"\n\n${renderTargetList()}\n`)
    return EXIT_ERROR
  }
  const settings = await resolveSettings(flags['base-url'] ?? '')
  return await connectCommand(rest, { write, warn, settings, parseArgs })
}

async function auth(rest, write, warn, fail) {
  const [sub, ...args] = rest
  if (!sub) {
    warn('usage: ok auth login|status|logout\n')
    return EXIT_ERROR
  }
  const { flags } = parseArgs(args, { values: ['key', 'base-url'], bools: ['json'] })
  const settings = await resolveSettings(flags['base-url'] ?? '')

  if (sub === 'login') {
    let key = flags.key ?? ''
    if (key === '-') key = (await readStdin()).trim()
    if (!key) {
      warn('ok: --key is required (or set OPENKODO_API_KEY)\n')
      return EXIT_ERROR
    }
    if (!key.startsWith('ok_')) {
      warn('ok: that does not look like an OpenKodo API key (expected ok_...)\n')
      return EXIT_ERROR
    }
    const client = createClient(settings.baseURL, key)
    let usage
    try {
      usage = await client.usage()
    } catch (err) {
      warn('ok: the key was not accepted, nothing was saved\n')
      return fail(err)
    }
    await saveConfig({ baseURL: settings.baseURL, apiKey: key })
    write(`Saved credentials for ${usage.email}\n`)
    write(`  plan     ${usage.plan}\n`)
    write(`  endpoint ${settings.baseURL}\n`)
    write(`  key      ${maskKey(key)}\n`)
    return EXIT_OK
  }

  if (sub === 'status') {
    if (!settings.apiKey) {
      write('Not signed in. Run: ok auth login --key ok_live_...\n')
      return EXIT_AUTH
    }
    const source = settings.keyFrom === 'env' ? 'OPENKODO_API_KEY' : 'config file'
    write(`endpoint  ${settings.baseURL}\n`)
    write(`key       ${maskKey(settings.apiKey)}  (${source})\n`)
    const client = createClient(settings.baseURL, settings.apiKey)
    try {
      const usage = await client.usage()
      write(`account   ${usage.email}\n`)
      write(`plan      ${usage.plan}\n`)
      write('status    valid\n')
      return EXIT_OK
    } catch (err) {
      write('status    key rejected\n')
      return fail(err)
    }
  }

  if (sub === 'logout') {
    await clearConfig()
    write('Saved credentials removed.\n')
    if (process.env.OPENKODO_API_KEY) {
      write('OPENKODO_API_KEY is still set in this shell; unset it to fully sign out.\n')
    }
    return EXIT_OK
  }

  warn(`ok: unknown auth command "${sub}"\n`)
  return EXIT_ERROR
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

// ---- account -------------------------------------------------------------

async function whoami(rest, write, fail) {
  const { flags } = parseArgs(rest, { values: ['base-url'], bools: ['json'] })
  const settings = await resolveSettings(flags['base-url'] ?? '')
  const usage = await createClient(settings.baseURL, settings.apiKey).usage()
  await saveProfile(usage.email, usage.plan).catch(() => {})
  if (flags.json) {
    write(`${JSON.stringify(usage, null, 2)}\n`)
    return EXIT_OK
  }
  write(`${bold(usage.email)}\n`)
  write(`  plan      ${usage.plan} (${usage.plan_code})\n`)
  if (usage.period_end) {
    const left = duration(new Date(usage.period_end).getTime() - Date.now())
    write(`  renews    ${formatDate(usage.period_end)} (${left})\n`)
  }
  if (usage.credits_included_micros > 0) {
    write(`  credits   ${usd(usage.credits_remaining_micros)} of ${usd(usage.credits_included_micros)} left\n`)
  } else {
    write(`  credits   ${usd(usage.credits_remaining_micros)} remaining\n`)
  }
  write(`  endpoint  ${settings.baseURL}\n`)
  return EXIT_OK
}

function formatDate(iso) {
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

// ---- usage ---------------------------------------------------------------

async function usage(rest, write, warn, fail) {
  const { flags } = parseArgs(rest, {
    values: ['base-url', 'interval'],
    bools: ['json', 'watch', 'no-color', 'percent']
  })
  if (flags['no-color']) colors.enabled = false
  const settings = await resolveSettings(flags['base-url'] ?? '')
  const client = createClient(settings.baseURL, settings.apiKey)

  if (!flags.watch) {
    const data = await client.usage()
    await saveProfile(data.email, data.plan).catch(() => {})
    if (flags.json) {
      write(`${JSON.stringify(data, null, 2)}\n`)
      return EXIT_OK
    }
    write(`${renderUsage(data, Date.now(), { percent: flags.percent })}\n`)
    return EXIT_OK
  }

  const interval = parseInterval(flags.interval)
  let stopped = false
  const stop = () => {
    stopped = true
    if (colors.enabled) write('\x1b[?25h')
    process.exitCode = EXIT_OK
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  if (colors.enabled) write('\x1b[?25l')

  while (!stopped) {
    try {
      const data = await client.usage()
      if (colors.enabled) write('\x1b[H\x1b[2J')
      if (flags.json) {
        write(`${JSON.stringify(data)}\n`)
      } else {
        write(`${renderUsage(data, Date.now(), { percent: flags.percent })}\n`)
        write(`\n${dim(`refreshing every ${duration(interval)} · ctrl-c to stop`)}\n`)
      }
    } catch (err) {
      warn(`ok: ${err.message}\n`)
    }
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
  return EXIT_OK
}

export function renderUsage(u, now = Date.now(), { percent: onlyPercent = false } = {}) {
  const lines = []
  lines.push(`${bold('OpenKodo')}  ·  ${u.plan} (${u.plan_code})  ·  ${u.email}`, '')

  if (u.credits_included_micros > 0) {
    const used = u.credits_included_micros - u.credits_remaining_micros
    const row = [
      'month  ',
      bar(percent(used, u.credits_included_micros)),
      `${percent(used, u.credits_included_micros).toFixed(0).padStart(3)}%`
    ]
    if (!onlyPercent) row.push(`${usd(used)} / ${usd(u.credits_included_micros)}`)
    if (u.period_end) row.push(`renews in ${duration(new Date(u.period_end).getTime() - now)}`)
    lines.push(row.join('   '))
  }

  if (u.credits_per_5h_micros > 0) {
    const pct = percent(u.cost_5h_micros, u.credits_per_5h_micros)
    lines.push(
      [
        '5 hours',
        bar(pct),
        `${pct.toFixed(0).padStart(3)}%`,
        ...(onlyPercent ? [] : [`${usd(u.cost_5h_micros)} / ${usd(u.credits_per_5h_micros)}`]),
        untilWindowStart(u.oldest_5h, 5 * 3_600_000, now)
      ].join('   ')
    )
  }

  if (u.credits_per_week_micros > 0) {
    const pct = percent(u.cost_7d_micros, u.credits_per_week_micros)
    lines.push(
      [
        '7 days ',
        bar(pct),
        `${pct.toFixed(0).padStart(3)}%`,
        ...(onlyPercent ? [] : [`${usd(u.cost_7d_micros)} / ${usd(u.credits_per_week_micros)}`]),
        untilWindowStart(u.oldest_7d, 7 * 86_400_000, now)
      ].join('   ')
    )
  }

  if (onlyPercent) {
    // Percent mode is for screenshots, status bars and support replies: the
    // meters and when they come back, nothing that looks like a separate
    // quota or a dollar balance.
    return lines.join('\n')
  }

  let tail = `${dim('credits')} ${bold(usd(u.credits_remaining_micros))} remaining`
  if (u.requests_limit_5h > 0) {
    tail += `   ·   ${commas(u.requests_5h)} / ${commas(u.requests_limit_5h)} requests (5h)`
  }
  tail += `   ·   ${commas(u.requests_7d)} requests (7d)`
  lines.push('', tail)
  return lines.join('\n')
}

// ---- models --------------------------------------------------------------

async function models(rest, write, fail) {
  const { flags } = parseArgs(rest, { values: ['base-url'], bools: ['json'] })
  const settings = await resolveSettings(flags['base-url'] ?? '')
  const list = await createClient(settings.baseURL, '').models()
  if (flags.json) {
    write(`${JSON.stringify(list, null, 2)}\n`)
    return EXIT_OK
  }
  // Which plan a model belongs to is internal: the catalogue used to expose
  // plan_codes, which told anyone reading `ok models` how the tiers are gated.
  const rows = [['CODE', 'NAME', 'CONTEXT', 'PRICE']]
  for (const m of list) {
    const name = m.coming_soon ? `${m.name} (soon)` : m.name
    const price = m.wallet_only ? `${modelPrice(m)} · wallet` : modelPrice(m)
    rows.push([m.code, name, contextLabel(m.context_window), price])
  }
  write(`${table(rows, [false, false, true, true])}\n`)
  write(`\n${dim('Prices are the official per-million-token rates for chat models.')}\n`)
  write(`${dim('“wallet” means plan credit does not cover it; top up credit balance to use it.')}\n`)
  return EXIT_OK
}

export function modelPrice(m) {
  if (m.kind === 'image' && m.per_image_micros > 0) return `${usd(m.per_image_micros)} / image`
  if (m.kind === 'video' && m.per_second_micros > 0) return `${usd(m.per_second_micros)} / sec`
  if (!m.input_price_micros_per_mtok && !m.output_price_micros_per_mtok) return '—'
  return `${usd(m.input_price_micros_per_mtok)} / ${usd(m.output_price_micros_per_mtok)}`
}

export function contextLabel(tokens) {
  if (!tokens) return '—'
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`
  return String(tokens)
}

// ---- diagnostics ---------------------------------------------------------

async function ping(rest, write, fail) {
  const { flags } = parseArgs(rest, { values: ['base-url'], bools: [] })
  const settings = await resolveSettings(flags['base-url'] ?? '')
  const client = createClient(settings.baseURL, '')
  write(`ping ${settings.baseURL}\n`)
  let total = 0
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now()
    const { status, body } = await client.health()
    const ms = Math.round(performance.now() - started)
    total += ms
    write(`  HTTP ${status}  ${(body.status ?? 'ok').padEnd(8)} ${ms}ms\n`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  write(`avg ${Math.round(total / 3)}ms\n`)
  return EXIT_OK
}

async function doctor(rest, write, fail) {
  const { flags } = parseArgs(rest, { values: ['base-url'], bools: [] })
  const settings = await resolveSettings(flags['base-url'] ?? '')
  let problems = 0
  const report = (ok, label, detail) => {
    if (!ok) problems += 1
    write(`  ${ok ? green('✓') : red('✗')} ${label.padEnd(22)} ${detail}\n`)
  }

  write(`ok doctor · ${settings.baseURL}\n\n`)
  report(
    Boolean(settings.apiKey),
    'credentials',
    settings.apiKey ? `${maskKey(settings.apiKey)} (${settings.keyFrom})` : 'missing; run `ok auth login --key ok_live_...`'
  )

  const client = createClient(settings.baseURL, '')
  const started = performance.now()
  const health = await client.health()
  const elapsed = Math.round(performance.now() - started)
  report(true, 'reachability', `${health.status} in ${elapsed}ms`)

  const serverDate = health.headers.get('date')
  if (serverDate) {
    const skew = Math.abs(Date.now() - new Date(serverDate).getTime())
    report(skew < 120_000, 'clock skew', `${Math.round(skew / 1000)}s`)
  }

  if (settings.apiKey) {
    try {
      const usage = await createClient(settings.baseURL, settings.apiKey).usage()
      report(true, 'authentication', `${usage.email} · ${usage.plan}`)
    } catch (err) {
      report(false, 'authentication', err.message)
    }
  }

  write('\n')
  if (problems === 0) {
    write(`${green('Everything looks healthy.')}\n`)
    return EXIT_OK
  }
  write(`${problems} check(s) need attention.\n`)
  return EXIT_ERROR
}
