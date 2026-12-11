import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const DEFAULT_BASE_URL = 'https://api.openkodo.ai'

export function configDir(env = process.env) {
  // Tests point this at a scratch directory so a run never touches the real
  // credentials of whoever is running the suite.
  if (env.OPENKODO_TEST_HOME) return join(env.OPENKODO_TEST_HOME, '.config', 'openkodo')
  const platform = env.OPENKODO_FORCE_PLATFORM || process.platform
  if (platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'openkodo')
  }
  if (platform === 'win32') {
    return join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'openkodo')
  }
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'openkodo')
}

export function configPath(env = process.env) {
  return join(configDir(env), 'config.json')
}

// A missing file is the normal first-run state, not an error.
export async function loadConfig() {
  try {
    const raw = await readFile(configPath(), 'utf8')
    const parsed = JSON.parse(raw)
    return {
      baseURL: typeof parsed.base_url === 'string' ? parsed.base_url : '',
      apiKey: typeof parsed.api_key === 'string' ? parsed.api_key : '',
      email: typeof parsed.email === 'string' ? parsed.email : '',
      plan: typeof parsed.plan === 'string' ? parsed.plan : ''
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') return { baseURL: '', apiKey: '', email: '', plan: '' }
    if (err instanceof SyntaxError) {
      throw new Error(`config at ${configPath()} is not valid JSON`)
    }
    throw err
  }
}

export async function saveConfig({ baseURL, apiKey, email = '', plan = '' }) {
  const dir = configDir()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const path = configPath()
  const tmp = `${path}.tmp`
  await writeFile(
    tmp,
    `${JSON.stringify({ base_url: baseURL, api_key: apiKey, email, plan }, null, 2)}\n`,
    { mode: 0o600 }
  )
  await chmod(tmp, 0o600)
  await rename(tmp, path)
  void dirname(path)
}

export async function clearConfig() {
  const { rm } = await import('node:fs/promises')
  await rm(configPath(), { force: true })
}

// Keeps the account line fresh without a network call on every menu paint.
export async function saveProfile(email, plan) {
  const saved = await loadConfig()
  if (!saved.apiKey || (!email && !plan)) return
  await saveConfig({ baseURL: saved.baseURL, apiKey: saved.apiKey, email, plan })
}

// The brand moved to openkodo.ai. A config written before that still points at
// the old host; rewrite it once so every command, and the menu footer, show the
// current endpoint.
const LEGACY_HOST = /openkodo\.dev/i
const LEGACY_HOST_ALL = /openkodo\.dev/gi

// Order: flag > environment > saved file > default.
export async function resolveSettings(baseURLFlag = '') {
  const saved = await loadConfig()
  let baseURL = saved.baseURL.trim()
  let apiKey = saved.apiKey.trim()
  let keyFrom = apiKey ? 'config' : ''
  let migrated = false
  if (baseURL && LEGACY_HOST.test(baseURL)) {
    baseURL = baseURL.replace(LEGACY_HOST_ALL, 'openkodo.ai')
    migrated = true
  }

  if (process.env.OPENKODO_BASE_URL?.trim()) baseURL = process.env.OPENKODO_BASE_URL.trim()
  if (process.env.OPENKODO_API_KEY?.trim()) {
    apiKey = process.env.OPENKODO_API_KEY.trim()
    keyFrom = 'env'
  }
  if (baseURLFlag.trim()) baseURL = baseURLFlag.trim()
  if (!baseURL) baseURL = DEFAULT_BASE_URL

  if (migrated && !process.env.OPENKODO_BASE_URL?.trim() && !baseURLFlag.trim()) {
    await saveConfig({ baseURL, apiKey, email: saved.email, plan: saved.plan })
  }

  return { baseURL, apiKey, keyFrom, email: saved.email, plan: saved.plan }
}
