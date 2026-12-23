import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { parse } from 'yaml'
import { parse as parseJsonc } from 'jsonc-parser'
import { findTarget } from '../src/targets.mjs'
import { ompConfigPath } from '../src/omp.mjs'

let home

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'ok-targets-'))
  process.env.OPENKODO_TEST_HOME = home
})

after(async () => {
  delete process.env.OPENKODO_TEST_HOME
  await rm(home, { recursive: true, force: true })
})

const MODELS = [
  { code: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', contextWindow: 1000000, maxOutput: 64000 },
  { code: 'claude-opus-5-5', name: 'Claude Opus 5.5', contextWindow: 1000000, maxOutput: 64000 },
  { code: 'gpt-6.2-sol', name: 'GPT 6.2 Sol', contextWindow: 1100000, maxOutput: 128000 }
]

const ctx = {
  baseURL: 'https://api.openkodo.ai',
  apiKey: 'ok_live_test_key',
  model: 'claude-sonnet-5-5',
  models: MODELS
}

test('claude merges env and keeps unrelated settings', async () => {
  const path = join(home, '.claude', 'settings.json')
  await mkdir(join(home, '.claude'), { recursive: true })
  await writeFile(path, JSON.stringify({ theme: 'dark', env: { KEEP: '1' } }))

  await findTarget('claude').apply(ctx)
  const saved = JSON.parse(await readFile(path, 'utf8'))

  assert.equal(saved.theme, 'dark')
  assert.equal(saved.env.KEEP, '1')
  assert.equal(saved.env.ANTHROPIC_BASE_URL, 'https://api.openkodo.ai')
  assert.equal(saved.env.ANTHROPIC_AUTH_TOKEN, 'ok_live_test_key')
  assert.equal(saved.env.ANTHROPIC_MODEL, 'claude-sonnet-5-5')
})

test('codex writes a provider table and keeps other tables', async () => {
  const path = join(home, '.codex', 'config.toml')
  await mkdir(join(home, '.codex'), { recursive: true })
  await writeFile(
    path,
    ['model = "old-model"', '', '[mcp_servers.node_repl]', 'command = "node"', ''].join('\n')
  )

  await findTarget('codex').apply({ ...ctx, model: 'gpt-6.2-sol' })
  const text = await readFile(path, 'utf8')

  assert.match(text, /^model = "gpt-6\.2-sol"$/m)
  assert.match(text, /^model_provider = "openkodo"$/m)
  assert.match(text, /^\[model_providers\.openkodo\]$/m)
  assert.match(text, /base_url = "https:\/\/api\.openkodo\.ai\/v1"/)
  assert.match(text, /wire_api = "responses"/)
  assert.match(text, /experimental_bearer_token = "ok_live_test_key"/)
  assert.match(text, /\[mcp_servers\.node_repl\]/)
})

test('codex replaces the provider table on a second run instead of appending', async () => {
  const path = join(home, '.codex', 'config.toml')
  await findTarget('codex').apply({ ...ctx, apiKey: 'ok_live_second' })
  const text = await readFile(path, 'utf8')

  assert.equal((text.match(/^\[model_providers\.openkodo\]$/gm) ?? []).length, 1)
  assert.match(text, /experimental_bearer_token = "ok_live_second"/)
})

test('opencode adds a provider without dropping mcp entries', async () => {
  const path = join(home, '.config', 'opencode', 'opencode.json')
  await mkdir(join(home, '.config', 'opencode'), { recursive: true })
  await writeFile(path, JSON.stringify({ mcp: { x: {} } }))

  await findTarget('opencode').apply({ ...ctx, model: 'deepseek-v4.1-flash-1017' })
  const saved = JSON.parse(await readFile(path, 'utf8'))

  assert.deepEqual(saved.mcp, { x: {} })
  assert.equal(saved.$schema, 'https://opencode.ai/config.json')
  assert.equal(saved.provider.openkodo.npm, '@ai-sdk/openai-compatible')
  assert.equal(saved.provider.openkodo.options.baseURL, 'https://api.openkodo.ai/v1')
  assert.equal(saved.provider.openkodo.options.apiKey, 'ok_live_test_key')
  for (const m of MODELS) assert.ok(saved.provider.openkodo.models[m.code], m.code)
})

test('opencode edits an existing jsonc in place and keeps its comments', async () => {
  const dir = join(home, '.config', 'opencode')
  const path = join(dir, 'opencode.jsonc')
  await rm(join(dir, 'opencode.json'), { force: true })
  await mkdir(dir, { recursive: true })
  await writeFile(
    path,
    ['{', '  // keep this comment', '  "mcp": { "x": {} },', '}', ''].join('\n')
  )

  await findTarget('opencode').apply({ ...ctx, model: 'deepseek-v4.1-flash-1017' })
  const text = await readFile(path, 'utf8')

  assert.match(text, /\/\/ keep this comment/)
  const saved = parseJsonc(text)
  assert.deepEqual(saved.mcp, { x: {} })
  assert.equal(saved.$schema, 'https://opencode.ai/config.json')
  assert.equal(saved.provider.openkodo.options.apiKey, 'ok_live_test_key')
  assert.equal(saved.model, 'openkodo/deepseek-v4.1-flash-1017')
  for (const m of MODELS) assert.ok(saved.provider.openkodo.models[m.code], m.code)
  await assert.rejects(readFile(join(dir, 'opencode.json'), 'utf8'), { code: 'ENOENT' })
})

test('opencode edits the jsonc when both files exist', async () => {
  const dir = join(home, '.config', 'opencode')
  const jsoncPath = join(dir, 'opencode.jsonc')
  const jsonPath = join(dir, 'opencode.json')
  await writeFile(jsonPath, JSON.stringify({ mcp: { y: {} } }))

  await findTarget('opencode').apply(ctx)
  const jsoncSaved = parseJsonc(await readFile(jsoncPath, 'utf8'))

  assert.equal(jsoncSaved.provider.openkodo.options.apiKey, 'ok_live_test_key')
  assert.deepEqual(JSON.parse(await readFile(jsonPath, 'utf8')), { mcp: { y: {} } })
})

test('continue config puts OpenKodo first and does not duplicate it', async () => {
  const path = join(home, '.continue', 'config.json')
  await mkdir(join(home, '.continue'), { recursive: true })
  await writeFile(path, JSON.stringify({ models: [{ title: 'Other' }] }))

  await findTarget('vscode').apply(ctx)
  await findTarget('vscode').apply(ctx)
  const saved = JSON.parse(await readFile(path, 'utf8'))

  assert.equal(saved.models.filter((m) => String(m.title).startsWith('OpenKodo · ')).length, MODELS.length)
  assert.equal(saved.models[0].model, 'claude-sonnet-5-5')
  assert.equal(saved.models[0].apiBase, 'https://api.openkodo.ai/v1')
  assert.ok(saved.models.some((m) => m.title === 'Other'))
})

test('grok writes a model table and repoints default', async () => {
  const path = join(home, '.grok', 'config.toml')
  await mkdir(join(home, '.grok'), { recursive: true })
  await writeFile(path, ['[models]', 'default = "grok-4-7"', '', '[model.grok-4-7]', 'model = "grok-4.7"', ''].join('\n'))

  await findTarget('grok').apply({ ...ctx, model: 'gpt-6.2-sol' })
  const text = await readFile(path, 'utf8')

  assert.match(text, /^default = "openkodo-gpt-6\.2-sol"$/m)
  assert.match(text, /^\[model\.openkodo-gpt-6\.2-sol\]$/m)
  assert.match(text, /api_backend = "responses"/)
  assert.match(text, /\[model\.grok-4-7\]/)
})

test('antigravity writes the BYOM gateway and keeps other settings', async () => {
  const path = join(home, '.gemini', 'antigravity-cli', 'settings.json')
  await mkdir(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
  await writeFile(
    path,
    JSON.stringify({
      theme: 'dark',
      _meta: { gateway: { headers: { 'x-keep': '1' } } },
      customModels: [{ modelName: 'existing', displayName: 'Existing' }]
    })
  )

  await findTarget('antigravity').apply(ctx)
  const saved = JSON.parse(await readFile(path, 'utf8'))

  assert.equal(saved.theme, 'dark')
  assert.equal(saved._meta.apiKey, 'ok_live_test_key')
  // baseUrl must be the site root: the CLI appends /v1beta/models itself.
  assert.equal(saved._meta.gateway.baseUrl, 'https://api.openkodo.ai')
  assert.equal(saved._meta.gateway.headers['x-keep'], '1')
  assert.equal(saved.customModels[0].modelName, 'claude-sonnet-5-5')
  assert.equal(saved.customModels.filter((m) => MODELS.some((x) => x.code === m.modelName)).length, MODELS.length)
  assert.equal(saved.customModels[0].thinkingLevel, 'high')
  assert.ok(saved.customModels.some((m) => m.modelName === 'existing'))
  assert.ok(saved.customModels.some((m) => m.modelName === 'gpt-6.2-sol'))
})

test('omp merges a provider and keeps other providers and comments', async () => {
  const path = join(home, '.omp', 'agent', 'models.yml')
  await mkdir(join(home, '.omp', 'agent'), { recursive: true })
  await writeFile(
    path,
    [
      '# keep this comment',
      'providers:',
      '  existing:',
      '    baseUrl: https://example.test/v1',
      '    api: openai-completions',
      '    models:',
      '      - id: existing-model',
      ''
    ].join('\n')
  )

  await findTarget('omp').apply(ctx)
  await findTarget('omp').apply(ctx)
  const text = await readFile(path, 'utf8')
  const saved = parse(text)

  assert.match(text, /# keep this comment/)
  assert.equal(saved.providers.existing.models[0].id, 'existing-model')
  assert.equal(saved.providers.openkodo.baseUrl, 'https://api.openkodo.ai/v1')
  assert.equal(saved.providers.openkodo.api, 'openai-completions')
  assert.equal(saved.providers.openkodo.apiKey, 'ok_live_test_key')
  assert.equal(saved.providers.openkodo.models.length, MODELS.length)
  assert.deepEqual(saved.providers.openkodo.models[0], {
    id: 'claude-sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    contextWindow: 1000000,
    maxTokens: 64000
  })
})

test('omp honors profile and custom agent directories', () => {
  const oldProfile = process.env.OMP_PROFILE
  const oldAgentDir = process.env.PI_CODING_AGENT_DIR
  try {
    process.env.OMP_PROFILE = 'work'
    assert.equal(ompConfigPath(), join(home, '.omp', 'profiles', 'work', 'agent', 'models.yml'))

    delete process.env.OMP_PROFILE
    process.env.PI_CODING_AGENT_DIR = join(home, 'custom-agent')
    assert.equal(ompConfigPath(), join(home, 'custom-agent', 'models.yml'))
  } finally {
    if (oldProfile === undefined) delete process.env.OMP_PROFILE
    else process.env.OMP_PROFILE = oldProfile
    if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = oldAgentDir
  }
})

test('OpenCode is branded in camel case', () => {
  assert.equal(findTarget('opencode').label, 'OpenCode')
})

test('desktop targets declare how to restart; CLI targets say so instead', () => {
  assert.equal(findTarget('claude').restart, undefined)
  assert.equal(findTarget('codex').restart, undefined)
  if (process.platform === 'darwin') {
    assert.ok(findTarget('vscode').restart, 'VS Code restart should exist on macOS')
    assert.match(findTarget('vscode').restart.args.join(' '), /Visual Studio Code/)
  }
})

test('dsh writes settings.yaml before the first profile boots', async () => {
  const dsh = join(home, '.dsh-fresh')
  process.env.DSH_HOME = dsh
  await mkdir(dsh, { recursive: true })
  await writeFile(join(dsh, 'settings.yaml'), 'llm-deepseek:\n  apiKey: keep-me\n')

  const result = await findTarget('dsh').apply(ctx)
  assert.equal(result.path, join(dsh, 'settings.yaml'))

  const saved = parse(await readFile(join(dsh, 'settings.yaml'), 'utf8'))
  assert.equal(saved['llm-deepseek'].apiKey, 'keep-me')
  assert.equal(saved['llm-pi-ai'].providers.openkodo.api, 'openai-completions')
  assert.equal(saved['llm-pi-ai'].providers.openkodo.baseURL, 'https://api.openkodo.ai/v1')
  assert.equal(saved['llm-pi-ai'].providers.openkodo.models.length, MODELS.length)
  assert.equal(saved['agent-default-model'].provider, 'openkodo')
  assert.equal(saved['agent-default-model'].model, 'claude-sonnet-5-5')

  const credentials = parse(await readFile(join(dsh, '.credentials.yaml'), 'utf8'))
  assert.equal(credentials.version, 1)
  assert.equal(credentials.refs.OPENKODO_API_KEY, 'ok_live_test_key')
  assert.match(await readFile(join(dsh, '.env'), 'utf8'), /^OPENKODO_API_KEY=ok_live_test_key$/m)
  delete process.env.DSH_HOME
})

test('dsh merges every profile patch without dropping other providers', async () => {
  const dsh = join(home, '.dsh-profiles')
  process.env.DSH_HOME = dsh
  const web = join(dsh, 'profiles', 'web')
  const headless = join(dsh, 'profiles', 'headless')
  await mkdir(web, { recursive: true })
  await mkdir(headless, { recursive: true })
  await writeFile(
    join(web, 'cordis.patch.yml'),
    [
      '# keep this comment',
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      other:',
      '        api: openai-completions',
      '        baseURL: https://other.example/v1',
      ''
    ].join('\n')
  )
  await writeFile(join(headless, 'cordis.patch.yml'), '[]\n')

  await findTarget('dsh').apply(ctx)

  const webText = await readFile(join(web, 'cordis.patch.yml'), 'utf8')
  assert.match(webText, /# keep this comment/)
  const webDoc = parse(webText)
  const adapter = webDoc.find((row) => row.id === 'llm-pi-ai')
  assert.equal(adapter.config.providers.other.baseURL, 'https://other.example/v1')
  assert.equal(adapter.config.providers.openkodo.baseURL, 'https://api.openkodo.ai/v1')
  assert.equal(adapter.config.providers.openkodo.models.length, MODELS.length)
  const defaultModel = webDoc.find((row) => row.id === 'agent-default-model')
  assert.equal(defaultModel.config.model, 'claude-sonnet-5-5')

  const headlessDoc = parse(await readFile(join(headless, 'cordis.patch.yml'), 'utf8'))
  assert.equal(
    headlessDoc.find((row) => row.id === 'llm-pi-ai').config.providers.openkodo.models.length,
    MODELS.length
  )

  // Running setup twice must not add a second openkodo provider.
  await findTarget('dsh').apply(ctx)
  const again = parse(await readFile(join(web, 'cordis.patch.yml'), 'utf8'))
  assert.equal(again.filter((row) => row.id === 'llm-pi-ai').length, 1)
  delete process.env.DSH_HOME
})

test('the major harnesses install without requiring npm', () => {
  for (const id of ['claude', 'codex', 'opencode']) {
    const install = findTarget(id).install
    assert.equal(install.command, 'bash', id)
    assert.doesNotMatch(install.args.join(' '), /\bnpm\b|\bnpx\b/, id)
  }
})
