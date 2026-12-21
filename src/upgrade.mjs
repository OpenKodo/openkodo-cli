import { writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IS_WINDOWS, PLATFORM, runTool } from './exec.mjs'
import { dim, green, red } from './format.mjs'

// Updating the CLI should not require remembering the package name, the
// registry, or whether it was installed globally or run through npx.

export const PACKAGE = 'openkodo-cli'
const RELEASES = 'https://github.com/OpenKodo/openkodo-cli/releases/latest/download'

export function isSelfContained(env = process.env) {
  return env.OPENKODO_SELF_CONTAINED === '1'
}

export function selfContainedInstaller(platform = PLATFORM) {
  return platform === 'win32'
    ? { url: `${RELEASES}/install.ps1`, extension: 'ps1' }
    : { url: `${RELEASES}/install.sh`, extension: 'sh' }
}

// Compares dotted numeric versions. Pre-release tags are compared as text so a
// local build never looks newer than the release it precedes.
export function compareVersions(a, b) {
  const parse = (v) => String(v).replace(/^v/, '').split('-')
  const [ac, apre] = parse(a)
  const [bc, bpre] = parse(b)
  const an = ac.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const bn = bc.split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(an.length, bn.length); i += 1) {
    const x = an[i] ?? 0
    const y = bn[i] ?? 0
    if (x !== y) return x > y ? 1 : -1
  }
  if (!apre && bpre) return 1
  if (apre && !bpre) return -1
  return 0
}

export async function latestVersion(registry = 'https://registry.npmjs.org') {
  const url = `${registry.replace(/\/+$/, '')}/${PACKAGE}/latest`
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`could not read the latest version (HTTP ${response.status})`)
  const body = await response.json()
  if (!body?.version) throw new Error('the registry returned no version')
  return body.version
}

function runningUnderNpx() {
  const agent = process.env.npm_config_user_agent ?? ''
  return /(^|\s)npx\//.test(agent) || /[\\/]_npx[\\/]/.test(process.argv[1] ?? '')
}

export async function upgradeCommand(args, { write, warn, current, parseArgs, dryRun = false }) {
  const { flags } = parseArgs(args, { bools: ['check', 'json', 'dry-run', 'force'] })
  const isDry = dryRun || flags['dry-run'] === true
  const checkOnly = flags.check === true

  let latest
  try {
    latest = await latestVersion()
  } catch (err) {
    warn(`ok: ${err.message}\n`)
    return 3
  }

  const cmp = compareVersions(latest, current)
  const upgradable = cmp > 0

  if (flags.json) {
    write(`${JSON.stringify({ current, latest, upgradable }, null, 2)}\n`)
    return 0
  }

  if (!upgradable) {
    write(`${green('up to date')} — ${current} is the latest release\n`)
    return 0
  }

  write(`current  ${current}\nlatest   ${latest}\n`)
  if (checkOnly) {
    write(`\n${dim('run `ok upgrade` to install it')}\n`)
    return 0
  }

  if (isSelfContained()) {
    const installer = selfContainedInstaller()
    if (isDry) {
      write(`\n${dim(`would install ${PACKAGE}@${latest} with the standalone launcher`)}\n`)
      return 0
    }

    write(`\n${dim(`updating the standalone launcher to ${latest}`)}\n`)
    let script
    try {
      const response = await fetch(installer.url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      script = join(tmpdir(), `openkodo-upgrade-${process.pid}.${installer.extension}`)
      await writeFile(script, Buffer.from(await response.arrayBuffer()))
    } catch (err) {
      warn(`ok: could not download the installer: ${err.message}\n`)
      return 3
    }

    const result = IS_WINDOWS
      ? runTool(
          'powershell',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Version', latest],
          { stdio: 'inherit' }
        )
      : runTool('sh', [script], {
          stdio: 'inherit',
          env: { ...process.env, OPENKODO_VERSION: latest }
        })
    await unlink(script).catch(() => {})
    if (result.error) {
      warn(`ok: could not start the installer: ${result.error.message}\n`)
      return 1
    }
    if (result.status !== 0) {
      warn(`ok: installer exited ${result.status}; the current version was left in place.\n`)
      return 1
    }
    write(`\n${green('upgraded')} — ${current} → ${latest}\n`)
    write(`${dim('the next ok command uses the new version')}\n`)
    return 0
  }

  // npx runs a throwaway copy; a global install would not replace what the
  // user is executing right now, so say what actually helps.
  if (runningUnderNpx()) {
    write(`\n${dim('running under npx; use `npx ' + PACKAGE + '@latest` for this run')}\n`)
    write(
      `or install the standalone CLI: curl -fsSL ${RELEASES}/install.sh | sh\n`
    )
    return 0
  }

  if (isDry) {
    write(`\n${dim(`would run npm install -g ${PACKAGE}@${latest}`)}\n`)
    return 0
  }

  write(`\n${dim(`npm install -g ${PACKAGE}@${latest}`)}\n`)
  const result = runTool('npm', ['install', '-g', `${PACKAGE}@${latest}`], { stdio: 'inherit' })
  if (result.error) {
    warn(`ok: could not run npm: ${result.error.message}\n`)
    return 1
  }
  if (result.status !== 0) {
    warn(`ok: npm exited ${result.status}; install it manually with npm install -g ${PACKAGE}@latest\n`)
    return 1
  }
  write(`\n${green('upgraded')} — ${current} → ${latest}\n`)
  write(`${dim('a shell that cached the old path may need `hash -r`')}\n`)
  return 0
}
