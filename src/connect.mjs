import { runTool } from './exec.mjs'
import { dim, green, red, bold } from './format.mjs'
import { TARGETS, detectTarget, findTarget } from './targets.mjs'
import { fetchCatalogue, pickModel } from './catalogue.mjs'
import { askYesNo, pickOne, renderMenu } from './prompt.mjs'

// `ok <harness>` is the whole point of this command: pick the tool, install it
// the way its vendor documents, then write only the keys that redirect it at
// OpenKodo. Nothing here rewrites a file wholesale.

function runInstall(target, write, warn, { dryRun }) {
  const spec = target.install
  if (!spec) {
    warn(`ok: ${target.label} has no automatic installer; ${target.installHint ?? 'install it first.'}\n`)
    return false
  }
  const shown = spec.display ?? [spec.command, ...spec.args].join(' ')
  if (dryRun) {
    write(`${dim('would run')} ${shown}\n`)
    return true
  }
  write(`${dim('installing')} ${shown}\n`)
  const result = runTool(spec.command, spec.args, { stdio: 'inherit' })
  if (result.error) {
    warn(`ok: could not start the installer: ${result.error.message}\n`)
    return false
  }
  if (result.status !== 0) {
    warn(`ok: installer exited ${result.status}; fix it and re-run.\n`)
    return false
  }
  return true
}

export function renderTargetList() {
  const rows = TARGETS.map((t) => `  ${t.id.padEnd(12)} ${t.label.padEnd(26)} ${dim(t.hint)}`)
  return rows.join('\n')
}

// The picker is shared with the home menu so both behave identically.
export function renderPicker(list, selected) {
  return renderMenu(
    list.map((t) => `${t.label.padEnd(28)}${t.recommended ? `  ${dim('recommended')}` : ''}`),
    selected
  )
}

async function chooseTarget(write) {
  if (!process.stdin.isTTY) {
    write(`${bold('Which tool should use OpenKodo?')}\n\n`)
    TARGETS.forEach((t, i) => {
      write(`  ${String(i + 1).padStart(2)}) ${t.label.padEnd(26)} ${dim(t.id)}\n`)
    })
    write('\nnot a terminal; pass a target id instead, e.g. `ok claude`\n')
    return null
  }
  const index = await pickOne({
    write,
    title: `${bold('Which tool should use OpenKodo?')}\n`,
    labels: TARGETS.map((t) => `${t.label.padEnd(28)}${t.recommended ? `  ${dim('recommended')}` : ''}`),
    initial: Math.max(0, TARGETS.findIndex((t) => t.recommended)),
    footer: '↑/↓ move · enter select · esc cancel'
  })
  return index === null ? null : TARGETS[index]
}

async function offerRestart(target, write, { dryRun, yes }) {
  const spec = target.restart
  const label = spec?.label ?? target.label
  if (!spec) {
    write(`\n${dim(`restart ${target.label} to pick up the config`)}\n`)
    return
  }
  if (dryRun) {
    write(`\n${dim(`would restart ${label}`)}\n`)
    return
  }
  let proceed = yes
  if (!proceed) {
    if (!process.stdin.isTTY) {
      write(`\n${dim(`restart ${label} to pick up the config`)}\n`)
      return
    }
    proceed = await askYesNo(write, `Restart ${label} now?`, true)
  }
  if (!proceed) {
    write(`${dim(`restart ${label} when you are ready`)}\n`)
    return
  }
  const result = runTool(spec.command, spec.args, { stdio: 'inherit' })
  if (result.status === 76) {
    write(`${dim(`${label} is not installed as a desktop app; nothing to restart`)}\n`)
    return
  }
  if (result.error) {
    write(`${dim(`could not restart ${label}: ${result.error.message}`)}\n`)
    return
  }
  write(`${green('restarted')} ${label}\n`)
}

export async function connectCommand(args, { write, warn, settings, parseArgs, dryRun = false }) {
  const { flags, positional } = parseArgs(args, {
    values: ['base-url', 'model'],
    bools: ['json', 'yes', 'dry-run']
  })
  const isDry = dryRun || flags['dry-run'] === true
  const requested = positional[0]

  let target
  if (requested) {
    target = findTarget(requested)
    if (!target) {
      warn(`ok: unknown tool "${requested}"\n\n${renderTargetList()}\n`)
      return 1
    }
  } else {
    target = await chooseTarget(write)
    if (!target) {
      write('cancelled\n')
      return 0
    }
  }

  if (!settings.apiKey) {
    warn('ok: sign in first:  ok auth login --key ok_live_...\n')
    return 2
  }

  if (target.blocked) {
    warn(`ok: ${target.blocked}\n`)
    return 1
  }

  // The model list comes from the account's own catalogue, narrowed by plan,
  // key allowlist and the console switches. Nothing here is hardcoded.
  let models
  try {
    models = await fetchCatalogue({ baseURL: settings.baseURL, apiKey: settings.apiKey })
  } catch (err) {
    warn(`ok: could not read the model list from ${settings.baseURL}/v1/models: ${err.message}\n`)
    return 3
  }
  if (models.length === 0) {
    warn('ok: the model list came back empty; nothing was written\n')
    return 1
  }

  const detected = await detectTarget(target)
  write(`${bold(target.label)}  ${dim(target.id)}\n`)
  write(`  config    ${target.configPath()}\n`)
  write(`  installed ${detected.installed ? green('yes') : red('no')}\n`)
  write(`  models    ${models.length} available to this key\n`)

  if (!detected.installed) {
    const ok = runInstall(target, write, warn, { dryRun: isDry })
    if (!ok) {
      warn(`ok: ${target.label} is not installed and the installer did not finish.\n`)
      return 1
    }
  }

  const model = pickModel({ models, requested: flags.model })
  if (isDry) {
    write(`  would write ${target.configPath()}\n`)
    if (model) write(`  would use   ${model}\n`)
    write(`\n${dim('dry run: nothing was written')}\n`)
    return 0
  }
  let result
  try {
    result = await target.apply({
      baseURL: settings.baseURL,
      apiKey: settings.apiKey,
      model,
      models,
      dryRun: isDry
    })
  } catch (err) {
    warn(`ok: ${err.message}\n`)
    return 1
  }

  if (flags.json) {
    write(`${JSON.stringify({ target: target.id, config: result.path, model: model || null }, null, 2)}\n`)
    return 0
  }

  write(`  wrote     ${result.path}\n`)
  if (model) write(`  model     ${model}\n`)
  for (const note of result.notes ?? []) write(`  ${dim(note)}\n`)
  write(`\n${green('ready')} — start ${target.label} and it will use OpenKodo.\n`)
  if (target.id === 'claude') {
    write(`${dim('Claude Code keeps its own login; the API key above takes precedence for requests.')}\n`)
  }
  await offerRestart(target, write, { dryRun: isDry, yes: flags.yes === true })
  return 0
}
