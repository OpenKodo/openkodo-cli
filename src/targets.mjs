import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { homedir } from 'node:os'
import {
  readJSON,
  readText,
  replaceTomlTable,
  setTomlTableKey,
  setTomlTopLevel,
  tomlString,
  writeAtomic,
  writeJSON
} from './fsutil.mjs'

// Each harness reads a different file in a different shape. A target owns one
// of them: how to find the tool, how to install it the official way, and which
// keys to write so the tool talks to OpenKodo without the user editing JSON.
//
// Every adapter merges. A customer may already have MCP servers, hooks or
// other providers in the same file, and a setup command that replaced the file
// would be worse than no command at all.

export const OPENKODO_PROVIDER = 'openkodo'

function home() {
  return process.env.OPENKODO_TEST_HOME || homedir()
}

export function hasCommand(command) {
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', [command], {
    stdio: 'ignore'
  })
  return probe.status === 0
}

function claudeSettings() {
  return join(home(), '.claude', 'settings.json')
}

function codexConfig() {
  return join(home(), '.codex', 'config.toml')
}

function opencodeConfig() {
  const base = process.env.XDG_CONFIG_HOME || join(home(), '.config')
  return join(base, 'opencode', 'opencode.json')
}

function continueConfig() {
  return join(home(), '.continue', 'config.json')
}

function grokConfig() {
  return join(home(), '.grok', 'config.toml')
}

function antigravitySettings() {
  return join(home(), '.gemini', 'antigravity-cli', 'settings.json')
}

export const TARGETS = [
  {
    id: 'claude',
    label: 'Claude Code',
    hint: 'Anthropic protocol, via settings.json env',
    command: 'claude',
    kind: 'chat',
    defaultModel: 'claude-sonnet-5-5',
    configPath: claudeSettings,
    install: { command: 'npm', args: ['install', '-g', '@anthropic-ai/claude-code'] },
    async apply({ baseURL, apiKey, model }) {
      const path = claudeSettings()
      const { value } = await readJSON(path, {})
      const env = { ...(value.env ?? {}) }
      env.ANTHROPIC_BASE_URL = baseURL
      env.ANTHROPIC_AUTH_TOKEN = apiKey
      if (model) env.ANTHROPIC_MODEL = model
      value.env = env
      await writeJSON(path, value)
      return { path, notes: ['Claude Code reads the base URL without /v1'] }
    }
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    hint: 'Responses protocol, via config.toml provider',
    command: 'codex',
    kind: 'chat',
    defaultModel: 'gpt-6.2-sol',
    configPath: codexConfig,
    install: { command: 'npm', args: ['install', '-g', '@openai/codex'] },
    async apply({ baseURL, apiKey, model }) {
      const path = codexConfig()
      let text = (await readText(path)) ?? ''
      text = setTomlTopLevel(text, 'model_provider', tomlString(OPENKODO_PROVIDER))
      if (model) text = setTomlTopLevel(text, 'model', tomlString(model))
      text = replaceTomlTable(
        text,
        `[model_providers.${OPENKODO_PROVIDER}]`,
        [
          'name = "OpenKodo"',
          `base_url = ${tomlString(`${baseURL}/v1`)}`,
          'wire_api = "responses"',
          `experimental_bearer_token = ${tomlString(apiKey)}`
        ].join('\n')
      )
      await writeAtomic(path, ensureTrailingNewline(text))
      return { path, notes: [] }
    }
  },
  {
    id: 'opencode',
    label: 'opencode',
    hint: 'OpenAI-compatible provider in opencode.json',
    command: 'opencode',
    kind: 'chat',
    defaultModel: 'deepseek-v4.1-flash-1017',
    configPath: opencodeConfig,
    install: { command: 'npm', args: ['install', '-g', 'opencode-ai'] },
    async apply({ baseURL, apiKey, model }) {
      const path = opencodeConfig()
      const { value } = await readJSON(path, {})
      const provider = { ...(value.provider ?? {}) }
      const models = { ...(provider[OPENKODO_PROVIDER]?.models ?? {}) }
      if (model) models[model] = { name: model }
      provider[OPENKODO_PROVIDER] = {
        npm: '@ai-sdk/openai-compatible',
        name: 'OpenKodo',
        options: { baseURL: `${baseURL}/v1`, apiKey },
        models
      }
      value.provider = provider
      if (!value.$schema) value.$schema = 'https://opencode.ai/config.json'
      await writeJSON(path, value)
      return { path, notes: model ? [`default model ${model}`] : [] }
    }
  },
  {
    id: 'vscode',
    label: 'VS Code (Continue)',
    hint: 'OpenAI-compatible model in ~/.continue/config.json',
    command: 'code',
    kind: 'chat',
    defaultModel: 'deepseek-v4.1-flash-1017',
    configPath: continueConfig,
    // Writing ~/.continue/config.json does nothing unless the extension that
    // reads it is there, so the editor alone is not enough.
    probe() {
      if (!hasCommand('code')) return false
      const listed = spawnSync('code', ['--list-extensions'], { encoding: 'utf8' })
      return listed.status === 0 && /continue\.continue/i.test(listed.stdout ?? '')
    },
    install: { command: 'code', args: ['--install-extension', 'Continue.continue'] },
    async apply({ baseURL, apiKey, model }) {
      const path = continueConfig()
      const { value } = await readJSON(path, {})
      const list = Array.isArray(value.models) ? value.models : []
      const entry = {
        title: 'OpenKodo',
        provider: 'openai',
        model,
        apiBase: `${baseURL}/v1`,
        apiKey
      }
      const next = list.filter((m) => !(m && m.title === 'OpenKodo'))
      next.unshift(entry)
      value.models = next
      await writeJSON(path, value)
      return { path, notes: ['installed as the "OpenKodo" model in Continue'] }
    }
  },
  {
    id: 'grok',
    label: 'Grok Build',
    hint: 'Responses protocol, via ~/.grok/config.toml',
    command: 'grok',
    kind: 'chat',
    defaultModel: 'gpt-6.2-sol',
    configPath: grokConfig,
    install: {
      command: 'bash',
      args: ['-lc', 'curl -fsSL https://x.ai/cli/install.sh | bash'],
      display: 'curl -fsSL https://x.ai/cli/install.sh | bash'
    },
    async apply({ baseURL, apiKey, model }) {
      const path = grokConfig()
      let text = (await readText(path)) ?? ''
      const id = `${OPENKODO_PROVIDER}-${model}`.replace(/[^a-zA-Z0-9._-]/g, '-')
      text = replaceTomlTable(
        text,
        `[model.${id}]`,
        [
          `model = ${tomlString(model)}`,
          `name = ${tomlString(`OpenKodo ${model}`)}`,
          `base_url = ${tomlString(`${baseURL}/v1`)}`,
          `api_key = ${tomlString(apiKey)}`,
          'api_backend = "responses"'
        ].join('\n')
      )
      text = setTomlTableKey(text, '[models]', 'default', tomlString(id))
      await writeAtomic(path, ensureTrailingNewline(text))
      return { path, notes: [`added model ${id}`] }
    }
  },
  {
    id: 'colab',
    label: 'Google Colab (Magpie plugin)',
    hint: 'Installs the Colab CLI account plugin into Magpie',
    command: 'magpie',
    kind: 'plugin',
    configPath: () => join(home(), '.magpie'),
    install: {
      command: 'bash',
      args: [
        '-lc',
        'command -v magpie >/dev/null || { echo "install Magpie first (see https://github.com/lele183/magpie-colab-cli-plugin)" >&2; exit 1; }; ' +
          'magpie plugin add https://github.com/lele183/magpie-colab-cli-plugin'
      ],
      display: 'magpie plugin add https://github.com/lele183/magpie-colab-cli-plugin'
    },
    async apply() {
      return {
        path: 'magpie plugin registry',
        notes: [
          'Colab is not a chat API: the plugin adds compute accounts, not models',
          'add one profile per Google account with `magpie plugin options`'
        ]
      }
    }
  },
  {
    id: 'antigravity',
    label: 'Antigravity CLI',
    hint: 'Gemini protocol, via a BYOM gateway in settings.json',
    command: 'agy',
    kind: 'chat',
    defaultModel: 'claude-sonnet-5-5',
    configPath: antigravitySettings,
    install: {
      command: 'bash',
      args: ['-lc', 'curl -fsSL https://antigravity.google/install.sh | bash'],
      display: 'see https://antigravity.google/docs/install (CLI tab)'
    },
    // The CLI reads a BYOM gateway from `_meta.gateway.baseUrl` and appends
    // `/v1beta/models/...` itself, so the value is the site root and not the
    // /v1beta prefix. `customModels` is what puts our models in its picker.
    async apply({ baseURL, apiKey, model }) {
      const path = antigravitySettings()
      const { value } = await readJSON(path, {})
      const meta = { ...(value._meta ?? {}) }
      meta.apiKey = apiKey
      meta.gateway = { ...(meta.gateway ?? {}), baseUrl: baseURL }
      value._meta = meta

      const models = Array.isArray(value.customModels) ? value.customModels : []
      const entry = {
        modelName: model,
        displayName: `OpenKodo ${model}`,
        thinkingLevel: 'high'
      }
      value.customModels = [
        entry,
        ...models.filter((m) => !(m && m.modelName === model))
      ]
      await writeJSON(path, value)
      return {
        path,
        notes: ['Antigravity still asks for a one-time Google sign-in on first run']
      }
    }
  }
]

function ensureTrailingNewline(text) {
  return text.endsWith('\n') ? text : `${text}\n`
}

export function findTarget(id) {
  return TARGETS.find((t) => t.id === id.toLowerCase())
}

export async function detectTarget(target) {
  const installed = target.probe ? target.probe() : hasCommand(target.command)
  const { value, existed } = await readJSON(target.configPath(), {}).catch(() => ({ value: null, existed: false }))
  return { installed, configExists: existed, config: value }
}
