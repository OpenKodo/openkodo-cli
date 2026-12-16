import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { isMap, parseDocument } from 'yaml'
import { readText, writeAtomic } from './fsutil.mjs'

const PROVIDER = 'openkodo'

function home() {
  return process.env.OPENKODO_TEST_HOME || homedir()
}

function fromHome(value) {
  if (!value) return null
  return isAbsolute(value) ? value : join(home(), value)
}

function ompRoot() {
  return fromHome(process.env.PI_CONFIG_DIR) || join(home(), '.omp')
}

function ompProfile() {
  const raw = (process.env.OMP_PROFILE ?? process.env.PI_PROFILE ?? '').trim()
  if (!raw || raw === 'default') return null
  return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(raw) ? raw : null
}

export function ompConfigPath() {
  const profile = ompProfile()
  if (profile) return join(ompRoot(), 'profiles', profile, 'agent', 'models.yml')
  return join(fromHome(process.env.PI_CODING_AGENT_DIR) || join(ompRoot(), 'agent'), 'models.yml')
}

async function loadDocument(path) {
  const text = await readText(path)
  const doc = parseDocument(text ?? 'providers: {}\n', { prettyErrors: true })
  if (doc.errors.length > 0) {
    throw new Error(`${path} is not valid YAML; fix it or move it aside first`)
  }
  return doc
}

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

function ensureNewline(text) {
  return text.endsWith('\n') ? text : `${text}\n`
}

function modelEntry(model) {
  const row = { id: model.code, name: model.name ?? model.code }
  if (Array.isArray(model.reasoning) && model.reasoning.length > 0) row.reasoning = true
  if (model.contextWindow) row.contextWindow = model.contextWindow
  if (model.maxOutput) row.maxTokens = model.maxOutput
  return row
}

export async function applyOmpConfig({ baseURL, apiKey, models }) {
  const path = ompConfigPath()
  const doc = await loadDocument(path)
  if (doc.contents == null) doc.contents = doc.createNode({})
  if (!isMap(doc.contents)) {
    throw new Error(`${path} is not valid YAML: the top level must be a mapping`)
  }

  const providers = doc.get('providers')
  if (providers === undefined) doc.set('providers', doc.createNode({}))
  else if (!isMap(providers)) {
    throw new Error(`${path} is not valid YAML: providers must be a mapping`)
  }

  const unique = []
  const seen = new Set()
  for (const model of models ?? []) {
    if (!model?.code || seen.has(model.code)) continue
    seen.add(model.code)
    unique.push(modelEntry(model))
  }

  doc.setIn(['providers', PROVIDER], {
    baseUrl: `${baseURL.replace(/\/+$/, '')}/v1`,
    api: 'openai-completions',
    apiKey,
    models: unique
  })
  blockStyle(doc.contents)
  await writeAtomic(path, ensureNewline(doc.toString()))
  return {
    path,
    notes: [
      `${unique.length} models in the OMP model picker`,
      'pick `openkodo/<model>` in OMP or start with `--model openkodo/<model>`'
    ]
  }
}
