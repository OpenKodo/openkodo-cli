import { spawnSync } from 'node:child_process'

// OPENKODO_FORCE_PLATFORM lets the suite exercise the Windows and macOS shape
// of every target on one machine.
export const PLATFORM = process.env.OPENKODO_FORCE_PLATFORM || process.platform
export const IS_WINDOWS = PLATFORM === 'win32'
export const IS_MACOS = PLATFORM === 'darwin'

// npm, code and codex are .cmd shims on Windows. spawnSync cannot execute a
// .cmd directly, so every external command goes through the shell there.
const SHELLS = new Set(['cmd', 'powershell', 'pwsh', 'bash', 'sh', 'zsh'])

export function runTool(command, args, options = {}) {
  // A shell program is already the shell; wrapping it again would double-quote
  // the whole command line.
  const needsShell = IS_WINDOWS && !SHELLS.has(command)
  return spawnSync(command, args, { ...options, shell: needsShell || options.shell })
}
