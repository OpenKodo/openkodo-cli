import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isMap, isSeq, parseDocument } from 'yaml'
import { runTool } from './exec.mjs'
import { readText, writeAtomic } from './fsutil.mjs'

// DeepSeek Harness reads a YAML profile patch, not a JSON settings file. The
// patch is a list of id-targeted rows, so the adapter has to merge our row
// into the user's list instead of replacing it: a provider added on one run
// must survive the next one, and every other provider keeps working.

const PROVIDER = 'openkodo'
const CREDENTIAL = 'OPENKODO_API_KEY'
const PATCH_HEADER = `# Your patch layer for this dsh profile, applied after every bundle layer:
# a top-level YAML array of loader patch entries (id-targeted config
# overrides, disables, and insert lists; \`!!js\` expressions allowed).
`

function home() {
  return process.env.OPENKODO_TEST_HOME || homedir()
}

export function dshHome() {
  return process.env.DSH_HOME || join(home(), '.dsh')
}

export function dshSettingsPath() {
  return join(dshHome(), 'settings.yaml')
}

async function loadDocument(path, fallback) {
  const text = await readText(path)
  const doc = parseDocument(text ?? fallback, { prettyErrors: true })
  if (doc.errors.length > 0) {
    throw new Error(`${path} is not valid YAML; fix it or move it aside first`)
  }
  return { doc, existed: text !== null }
}

function raise(text, path) {
  const line = String(text).split('\n')[0]
  throw new Error(`${path} is not valid YAML: ${line}`)
}

function ensureSequence(doc, path) {
  if (doc.contents == null) doc.contents = doc.createNode([])
  if (!isSeq(doc.contents)) {
    raise('the top level must be a list of profile entries', path)
  }
}

function entryIndex(doc, id) {
  return doc.contents.items.findIndex((item) => isMap(item) && item.get('id') === id)
}

function ensureProvidersMap(doc, index, path) {
  const providers = doc.getIn([index, 'config', 'providers'])
  if (providers === undefined) return
  if (!isMap(providers)) {
    raise(`${path} has a non-map config.providers entry`, path)
  }
}

function providerRow(baseURL, models) {
  return {
    displayName: 'OpenKodo',
    apiKeyEnv: CREDENTIAL,
    api: 'openai-completions',
    baseURL: `${baseURL.replace(/\/+$/, '')}/v1`,
    models: models.map((model) => {
      const row = { id: model.code }
      if (model.name && model.name !== model.code) row.name = model.name
      if (model.contextWindow) row.contextWindow = model.contextWindow
      if (model.maxOutput) row.maxTokens = model.maxOutput
      return row
    })
  }
}

function mergeProvider(doc, index, provider) {
  doc.contents.setIn([index, 'config', 'providers', PROVIDER], provider)
}

// The profile patch is a YAML list. Find the adapter row by id, add the
// provider under its `providers` dictionary, and pin the default model in the
// sibling `agent-default-model` row. Both rows ship in every dsh profile, but
// a minimal custom profile may omit them, so either is appended when missing.
async function mergePatch(path, provider, model) {
  const { doc } = await loadDocument(path, `${PATCH_HEADER}[]\n`)
  ensureSequence(doc, path)

  let index = entryIndex(doc, 'llm-pi-ai')
  if (index === -1) {
    doc.contents.add(doc.createNode({
      id: 'llm-pi-ai',
      name: '@deepseek-ai/dsh-llm-pi-ai',
      config: { providers: {} }
    }))
    index = doc.contents.items.length - 1
  }
  ensureProvidersMap(doc, index, path)
  mergeProvider(doc, index, provider)

  index = entryIndex(doc, 'agent-default-model')
  if (index === -1) {
    doc.contents.add(doc.createNode({
      id: 'agent-default-model',
      name: '@deepseek-ai/dsh-agent-default-model',
      config: {}
    }))
    index = doc.contents.items.length - 1
  }
  doc.contents.setIn([index, 'config', 'provider'], PROVIDER)
  doc.contents.setIn([index, 'config', 'model'], model)

  blockStyle(doc.contents)
  await writeAtomic(path, ensureNewline(doc.toString()))
}

// Older releases read `$DSH_HOME/settings.yaml`; current ones import it into
// the active profile once. Merging the section keeps every other provider and
// every unrelated setting.
async function mergeSettings(path, provider, model, create) {
  const { doc, existed } = await loadDocument(path, '{}\n')
  if (!existed && !create) return false
  if (doc.contents == null) doc.contents = doc.createNode({})
  if (!isMap(doc.contents)) {
    raise('the top level must be a mapping of settings sections', path)
  }
  doc.setIn(['llm-pi-ai', 'providers', PROVIDER], provider)
  const current = doc.getIn(['agent-default-model'])
  const merged = isMap(current) ? { ...current.toJS() } : {}
  merged.provider = PROVIDER
  merged.model = model
  doc.setIn(['agent-default-model'], merged)
  blockStyle(doc.contents)
  await writeAtomic(path, ensureNewline(doc.toString()))
  return true
}

async function mergeCredentials(path, apiKey) {
  const { doc } = await loadDocument(path, 'version: 1\nrefs: {}\n')
  const root = doc.toJS() ?? {}
  if (!('version' in root)) {
    // Adopt a flat pre-release document rather than rejecting it: the values
    // are the same, only the layout changed.
    const refs = {}
    for (const [key, value] of Object.entries(root)) {
      if (key !== 'refs' && key !== 'records' && typeof value === 'string') refs[key] = value
    }
    doc.contents = doc.createNode({ version: 1, refs })
  }
  doc.setIn(['version'], 1)
  doc.setIn(['refs', CREDENTIAL], apiKey)
  blockStyle(doc.contents)
  await writeAtomic(path, ensureNewline(doc.toString()), { mode: 0o600 })
}

// Headless profiles deliberately leave the credential store unmounted and use
// launch-time credentials. The harness-home .env is the lowest-precedence
// layer, so it only supplies the key when the user did not export one.
async function mergeDotEnv(path, apiKey) {
  const text = (await readText(path)) ?? ''
  const line = `${CREDENTIAL}=${apiKey}`
  const pattern = new RegExp(`^\\s*${CREDENTIAL}\\s*=.*$`, 'm')
  let next
  if (pattern.test(text)) {
    next = text.replace(pattern, line)
  } else {
    const base = text.length > 0 && !text.endsWith('\n') ? `${text}\n` : text
    next = `${base}${line}\n`
  }
  await writeAtomic(path, next, { mode: 0o600 })
}

async function listProfiles(root) {
  try {
    const entries = await readdir(root, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

// `settings.yaml` is imported only after the first app boot, so a brand-new
// install would spend that first session on dsh's own `deepseek-official`
// default. Ask the launcher to materialize the two shipped profiles without
// booting them, then patch the files directly and the very first run is ours.
function initializeProfiles() {
  for (const name of ['web', 'headless']) {
    const result = runTool('dsh', ['--profile', name, '--dump-default-config'], {
      stdio: 'ignore',
      timeout: 120_000
    })
    if (result.error || result.status !== 0) return false
  }
  return true
}

function ensureNewline(text) {
  return text.endsWith('\n') ? text : `${text}\n`
}

// A document built from an empty `{}` keeps yaml's flow style for everything
// added later, which turns a user-editable config into one long line. Force
// block style before writing; parsed documents keep their existing style.
function blockStyle(node) {
  if (!node || typeof node !== 'object') return
  if ('flow' in node) node.flow = false
  if (Array.isArray(node.items)) {
    for (const item of node.items) {
      blockStyle(item)
      if (item && typeof item === 'object') {
        blockStyle(item.key)
        blockStyle(item.value)
      }
    }
  }
}

export async function applyDshConfig({ baseURL, apiKey, model, models }) {
  if (!model) throw new Error('dsh needs a default model; pass --model or use a key with a catalogue')
  const written = models.length > 0 ? models : [{ code: model, name: model }]
  const unique = []
  const seen = new Set()
  for (const row of written) {
    if (!row?.code || seen.has(row.code)) continue
    seen.add(row.code)
    unique.push(row)
  }
  const provider = providerRow(baseURL, unique)
  const root = dshHome()
  const settings = dshSettingsPath()

  await mergeCredentials(join(root, '.credentials.yaml'), apiKey)
  await mergeDotEnv(join(root, '.env'), apiKey)

  let profiles = await listProfiles(join(root, 'profiles'))
  if (profiles.length === 0 && initializeProfiles()) {
    profiles = await listProfiles(join(root, 'profiles'))
  }
  const notes = [`${unique.length} models in the DeepSeek Harness model picker`]
  let path

  if (profiles.length === 0) {
    // Nothing has booted yet: the first launch imports this document into the
    // profile it creates.
    await mergeSettings(settings, provider, model, true)
    path = settings
  } else {
    for (const profile of profiles) {
      await mergePatch(join(root, 'profiles', profile, 'cordis.patch.yml'), provider, model)
    }
    // A settings document that still exists has not been imported yet; keep it
    // in sync so the next boot does not overwrite the patched profile.
    if (await mergeSettings(settings, provider, model, false)) {
      notes.push('settings.yaml will be imported on the next launch')
    }
    path = join(root, 'profiles', profiles.includes('web') ? 'web' : profiles[0], 'cordis.patch.yml')
    notes.push(`updated ${profiles.length} profile${profiles.length === 1 ? '' : 's'}`)
  }

  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 19)) {
    notes.push('DeepSeek Harness needs Node 22.19+ or 24+')
  }
  return { path, notes }
}
