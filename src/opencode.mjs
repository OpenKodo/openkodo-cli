import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { applyEdits, modify, parse } from 'jsonc-parser'
import { readJSON, readText, writeAtomic, writeJSON } from './fsutil.mjs'

const PROVIDER = 'openkodo'
const SCHEMA = 'https://opencode.ai/config.json'

function home() {
  return process.env.OPENKODO_TEST_HOME || homedir()
}

// OpenCode reads every config file and lets opencode.jsonc win a conflicting
// key, so an existing jsonc is the file a setup has to edit. A plain json is
// kept for users who already have one; a new setup still writes json.
export function opencodeConfigPath() {
  const base = process.env.XDG_CONFIG_HOME || join(home(), '.config')
  const dir = join(base, 'opencode')
  for (const name of ['opencode.jsonc', 'opencode.json']) {
    const path = join(dir, name)
    if (existsSync(path)) return path
  }
  return join(dir, 'opencode.json')
}

function providerEntry(current, { baseURL, apiKey, written }) {
  const modelMap = { ...(current?.models ?? {}) }
  for (const m of written) {
    if (m.code) modelMap[m.code] = { name: m.name ?? m.code }
  }
  return {
    npm: '@ai-sdk/openai-compatible',
    name: 'OpenKodo',
    options: { baseURL: `${baseURL}/v1`, apiKey },
    models: modelMap
  }
}

// A user's jsonc carries comments OpenCode understands and JSON does not, so
// edit it in place through jsonc-parser instead of re-serializing the object.
async function applyJsonc(path, { baseURL, apiKey, model, written }) {
  const text = (await readText(path)) ?? ''
  const errors = []
  const value = parse(text === '' ? '{}' : text, errors, {
    allowTrailingComma: true,
    disallowComments: false
  })
  if (errors.length > 0) {
    throw new Error(`${path} is not valid JSON; fix it or move it aside first`)
  }
  const options = { formattingOptions: { tabSize: 2, insertSpaces: true, eol: '\n' } }
  const provider = providerEntry(value?.provider?.[PROVIDER], { baseURL, apiKey, written })
  let next = text === '' ? '{}\n' : text
  next = applyEdits(next, modify(next, ['provider', PROVIDER], provider, options))
  if (model) next = applyEdits(next, modify(next, ['model'], `${PROVIDER}/${model}`, options))
  if (!value?.$schema) next = applyEdits(next, modify(next, ['$schema'], SCHEMA, options))
  await writeAtomic(path, next.endsWith('\n') ? next : `${next}\n`)
  return { path, notes: [`${Object.keys(provider.models).length} models in the opencode picker`] }
}

export async function applyOpencodeConfig({ baseURL, apiKey, model, models }) {
  const path = opencodeConfigPath()
  const written = models.length > 0 ? models : [{ code: model, name: model }]
  if (path.endsWith('.jsonc')) {
    return applyJsonc(path, { baseURL, apiKey, model, written })
  }

  const { value } = await readJSON(path, {})
  const provider = { ...(value.provider ?? {}) }
  provider[PROVIDER] = providerEntry(provider[PROVIDER], { baseURL, apiKey, written })
  value.provider = provider
  // Without this opencode starts on whichever model it likes; pin the
  // chosen one while leaving every other model in the picker.
  if (model) value.model = `${PROVIDER}/${model}`
  if (!value.$schema) value.$schema = SCHEMA
  await writeJSON(path, value)
  return {
    path,
    notes: [`${Object.keys(provider[PROVIDER].models).length} models in the opencode picker`]
  }
}
