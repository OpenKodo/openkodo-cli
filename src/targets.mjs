import { spawnSync } from 'node:child_process'
import { IS_MACOS, IS_WINDOWS, runTool } from './exec.mjs'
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
import { applyDshConfig, dshSettingsPath } from './dsh.mjs'
import { applyOmpConfig, ompConfigPath } from './omp.mjs'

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
  const probe = spawnSync(IS_WINDOWS ? 'where' : 'which', [command], {
    stdio: 'ignore',
    shell: IS_WINDOWS
  })
  return probe.status === 0
}

// Codex validates every field of a catalogue entry, so entries are cloned from
// the catalogue the binary itself ships (`codex debug models`) instead of
// being invented. That keeps the built-in instructions and tool schema.
export function codexCatalogEntries(models, template) {
  if (!template || models.length === 0) return null
  return models.map((m) => ({
    ...template,
    slug: m.code,
    display_name: m.name,
    description: `OpenKodo · ${m.name}`,
    context_window: m.contextWindow || template.context_window,
    max_output_tokens: m.maxOutput || template.max_output_tokens,
    visibility: 'list',
    supported_in_api: true
  }))
}

function readCodexTemplate() {
  // The rendered catalogue includes the full instruction block for every
  // model and is several megabytes; the default 1MB pipe buffer truncates it.
  const probe = runTool('codex', ['debug', 'models'], {
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: 64 * 1024 * 1024
  })
  if (probe.status !== 0 || !probe.stdout) return null
  try {
    const list = JSON.parse(probe.stdout)?.models ?? []
    return list.find((m) => String(m.slug ?? '').startsWith('gpt')) ?? list[0] ?? null
  } catch {
    return null
  }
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

const OPENCODE_WINDOWS_INSTALL = [
  "$ErrorActionPreference='Stop'",
  "$ProgressPreference='SilentlyContinue'",
  "$arch=if($env:PROCESSOR_ARCHITECTURE -eq 'ARM64'){'arm64'}else{'x64'}",
  "$dir=Join-Path $HOME '.opencode\\bin'",
  'New-Item -ItemType Directory -Force $dir|Out-Null',
  "$zip=Join-Path $env:TEMP ('opencode-'+[guid]::NewGuid()+'.zip')",
  "$out=Join-Path $env:TEMP ('opencode-'+[guid]::NewGuid())",
  "Invoke-WebRequest -UseBasicParsing ('https://opencode.ai/update/api/latest/cli/opencode/opencode-windows-'+$arch+'.zip') -OutFile $zip",
  'Expand-Archive -Path $zip -DestinationPath $out -Force',
  "Copy-Item (Join-Path $out 'opencode.exe') (Join-Path $dir 'opencode.exe') -Force",
  "$user=[Environment]::GetEnvironmentVariable('Path','User')",
  "$entries=@($user -split ';'|Where-Object {$_})",
  "if($entries -notcontains $dir){[Environment]::SetEnvironmentVariable('Path',(($entries+$dir)-join ';'),'User')}",
  'Remove-Item -Recurse -Force $out,$zip'
].join('; ')

export const TARGETS = [
  {
    id: 'claude',
    label: 'Claude Code',
    hint: 'Anthropic protocol, via settings.json env',
    command: 'claude',
    kind: 'chat',
    // The picker marks one target as the safe default: most people arriving
    // here want Claude Code, and it needs no extra extension.
    recommended: true,
    configPath: claudeSettings,
    install: IS_WINDOWS
      ? {
          command: 'powershell',
          args: [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            'irm https://claude.ai/install.ps1 | iex'
          ],
          display: 'https://claude.ai/install.ps1'
        }
      : {
          command: 'bash',
          args: ['-lc', 'curl -fsSL https://claude.ai/install.sh | bash'],
          display: 'curl -fsSL https://claude.ai/install.sh | bash'
        },
    async apply({ baseURL, apiKey, model, models }) {
      const path = claudeSettings()
      const { value } = await readJSON(path, {})
      const env = { ...(value.env ?? {}) }
      env.ANTHROPIC_BASE_URL = baseURL
      env.ANTHROPIC_AUTH_TOKEN = apiKey
      if (model) env.ANTHROPIC_MODEL = model
      // Claude Code takes one active model, but it resolves three named tiers
      // and `/model <code>` switches to any model the endpoint serves, so all
      // of them are reachable from a single setup.
      const pick = (needle) => models.find((m) => m.code.includes(needle))?.code
      const opus = pick('opus') ?? model
      const sonnet = pick('sonnet') ?? model
      const haiku = pick('haiku') ?? model
      if (opus) env.ANTHROPIC_DEFAULT_OPUS_MODEL = opus
      if (sonnet) env.ANTHROPIC_DEFAULT_SONNET_MODEL = sonnet
      if (haiku) env.ANTHROPIC_DEFAULT_HAIKU_MODEL = haiku
      value.env = env
      await writeJSON(path, value)
      return {
        path,
        notes: [
          'Claude Code reads the base URL without /v1',
          models.length > 1
            ? `${models.length} models selectable with /model <code>`
            : 'switch models with /model <code>'
        ]
      }
    }
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    hint: 'Responses protocol, via config.toml provider',
    command: 'codex',
    kind: 'chat',
    configPath: codexConfig,
    install: IS_WINDOWS
      ? {
          command: 'powershell',
          args: [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            'irm https://chatgpt.com/codex/install.ps1 | iex'
          ],
          display: 'https://chatgpt.com/codex/install.ps1'
        }
      : {
          command: 'bash',
          args: ['-lc', 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'],
          display: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
        },
    async apply({ baseURL, apiKey, model, models }) {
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
      const notes = []
      // Codex only knows its own built-in models until a catalogue is given to
      // it; `model_catalog_json` is the supported way to add ours.
      const entries = codexCatalogEntries(models, readCodexTemplate())
      if (entries) {
        const catalogPath = join(home(), '.codex', 'ok-models.json')
        await writeJSON(catalogPath, { models: entries })
        text = setTomlTopLevel(text, 'model_catalog_json', tomlString(catalogPath))
        notes.push(`${entries.length} models added to the Codex model list`)
      } else if (models.length > 1) {
        notes.push('catalogue template unavailable; Codex keeps its built-in model list')
      }
      await writeAtomic(path, ensureTrailingNewline(text))
      return { path, notes }
    }
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    hint: 'OpenAI-compatible provider in opencode.json',
    command: 'opencode',
    kind: 'chat',
    configPath: opencodeConfig,
    install: IS_WINDOWS
      ? {
          command: 'powershell',
          args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', OPENCODE_WINDOWS_INSTALL],
          display: 'OpenCode standalone installer'
        }
      : {
          command: 'bash',
          args: ['-lc', 'curl -fsSL https://opencode.ai/v2/install | bash'],
          display: 'curl -fsSL https://opencode.ai/v2/install | bash'
        },
    async apply({ baseURL, apiKey, model, models }) {
      const path = opencodeConfig()
      const { value } = await readJSON(path, {})
      const providers = { ...(value.providers ?? {}) }
      const modelMap = { ...(providers[OPENKODO_PROVIDER]?.models ?? {}) }
      const written = models.length > 0 ? models : [{ code: model, name: model }]
      for (const m of written) {
        if (!m.code) continue
        const entry = { name: m.name ?? m.code }
        const efforts = Array.isArray(m.reasoning) ? m.reasoning.filter(Boolean) : []
        if (efforts.length > 0) {
          entry.capabilities = { reasoning: { supported: true, effort: efforts } }
        }
        modelMap[m.code] = entry
      }
      providers[OPENKODO_PROVIDER] = {
        package: 'aisdk:@ai-sdk/openai-compatible',
        name: 'OpenKodo',
        settings: { baseURL: `${baseURL}/v1`, apiKey },
        models: modelMap
      }
      value.providers = providers
      // Migrate the v1 provider table; OpenCode 2.x reads `providers` and
      // drops model capabilities from the legacy `provider` shape.
      if (value.provider && value.provider[OPENKODO_PROVIDER]) {
        const legacy = { ...value.provider }
        delete legacy[OPENKODO_PROVIDER]
        if (Object.keys(legacy).length > 0) value.provider = legacy
        else delete value.provider
      }
      // Without this opencode starts on whichever model it likes; pin the
      // chosen one while leaving every other model in the picker.
      if (model) value.model = `${OPENKODO_PROVIDER}/${model}`
      if (!value.$schema) value.$schema = 'https://opencode.ai/config.json'
      await writeJSON(path, value)
      return { path, notes: [`${Object.keys(modelMap).length} models in the opencode picker`] }
    }
  },
  {
    id: 'vscode',
    label: 'VS Code (Continue)',
    hint: 'OpenAI-compatible model in ~/.continue/config.json',
    command: 'code',
    kind: 'chat',
    configPath: continueConfig,
    // The editor only reads Continue's config at startup, so a restart is part
    // of applying the change.
    restart: IS_MACOS
      ? {
          label: 'Visual Studio Code',
          command: 'bash',
          args: [
            '-lc',
            'osascript -e \'quit app "Visual Studio Code"\' >/dev/null 2>&1; sleep 1; open -a "Visual Studio Code"'
          ]
        }
      : IS_WINDOWS
        ? {
            label: 'Visual Studio Code',
            command: 'cmd',
            args: ['/c', 'taskkill /IM Code.exe /F >nul 2>&1 & timeout /t 1 >nul & start "" code']
          }
        : null,
    // Writing ~/.continue/config.json does nothing unless the extension that
    // reads it is there, so the editor alone is not enough.
    probe() {
      if (!hasCommand('code')) return false
      const listed = runTool('code', ['--list-extensions'], { encoding: 'utf8' })
      return listed.status === 0 && /continue\.continue/i.test(listed.stdout ?? '')
    },
    install: { command: 'code', args: ['--install-extension', 'Continue.continue'] },
    async apply({ baseURL, apiKey, model, models }) {
      const path = continueConfig()
      const { value } = await readJSON(path, {})
      const list = Array.isArray(value.models) ? value.models : []
      const entries = (models.length > 0 ? models : [{ code: model, name: model }]).map((m) => ({
        title: `OpenKodo · ${m.name ?? m.code}`,
        provider: 'openai',
        model: m.code,
        apiBase: `${baseURL}/v1`,
        apiKey
      }))
      // The chosen model goes first: Continue offers the first entry as the
      // default when a workspace has no selection yet.
      entries.sort((a, b) => (a.model === model ? -1 : b.model === model ? 1 : 0))
      const next = list.filter((m) => !(m && m.title === 'OpenKodo'))
      const withoutOurs = next.filter((m) => !String(m?.title ?? '').startsWith('OpenKodo · '))
      value.models = [...entries, ...withoutOurs]
      await writeJSON(path, value)
      return { path, notes: [`${entries.length} models added to Continue`] }
    }
  },
  {
    id: 'grok',
    label: 'Grok Build',
    hint: 'Responses protocol, via ~/.grok/config.toml',
    command: 'grok',
    kind: 'chat',
    configPath: grokConfig,
    install: IS_WINDOWS
      ? null
      : {
          command: 'bash',
          args: ['-lc', 'curl -fsSL https://x.ai/cli/install.sh | bash'],
          display: 'curl -fsSL https://x.ai/cli/install.sh | bash'
        },
    installHint: IS_WINDOWS ? 'install Grok Build from https://x.ai/cli' : undefined,
    async apply({ baseURL, apiKey, model, models }) {
      const path = grokConfig()
      let text = (await readText(path)) ?? ''
      const written = models.length > 0 ? models : [{ code: model, name: model }]
      const ids = []
      for (const m of written) {
        if (!m.code) continue
        const id = `${OPENKODO_PROVIDER}-${m.code}`.replace(/[^a-zA-Z0-9._-]/g, '-')
        ids.push(id)
        text = replaceTomlTable(
          text,
          `[model.${id}]`,
          [
            `model = ${tomlString(m.code)}`,
            `name = ${tomlString(m.name ?? m.code)}`,
            `base_url = ${tomlString(`${baseURL}/v1`)}`,
            `api_key = ${tomlString(apiKey)}`,
            'api_backend = "responses"'
          ].join('\n')
        )
      }
      const active = `${OPENKODO_PROVIDER}-${model}`.replace(/[^a-zA-Z0-9._-]/g, '-')
      const defaultId = ids.includes(active) ? active : ids[0]
      text = setTomlTableKey(text, '[models]', 'default', tomlString(defaultId))
      text = setTomlTableKey(
        text,
        '[models]',
        'allowed_models',
        `[${ids.map((id) => tomlString(id)).join(', ')}]`
      )
      // Grok resolves these helper tasks by model id too; leaving them on its
      // built-in default made it ask our endpoint for "grok-4.6" and fail.
      for (const key of ['session_summary', 'web_search', 'prompt_suggestion', 'image_description']) {
        text = setTomlTableKey(text, '[models]', key, tomlString(defaultId))
      }
      await writeAtomic(path, ensureTrailingNewline(text))
      return { path, notes: [`${ids.length} models added to Grok Build`] }
    }
  },
  {
    id: 'dsh',
    label: 'DeepSeek Harness',
    hint: 'OpenAI-compatible provider in ~/.dsh',
    command: 'dsh',
    kind: 'chat',
    configPath: dshSettingsPath,
    install: { command: 'npm', args: ['install', '-g', '@deepseek-ai/dsh'] },
    async apply({ baseURL, apiKey, model, models }) {
      return applyDshConfig({ baseURL, apiKey, model, models })
    }
  },
  {
    id: 'omp',
    label: 'OMP',
    hint: 'OpenAI-compatible provider in ~/.omp/agent/models.yml',
    command: 'omp',
    kind: 'chat',
    configPath: ompConfigPath,
    install: IS_WINDOWS
      ? {
          command: 'powershell',
          args: ['-NoProfile', '-Command', 'irm https://omp.sh/install.ps1 | iex'],
          display: 'irm https://omp.sh/install.ps1 | iex'
        }
      : {
          command: 'bash',
          args: ['-lc', 'curl -fsSL https://omp.sh/install | sh'],
          display: 'curl -fsSL https://omp.sh/install | sh'
        },
    async apply({ baseURL, apiKey, models }) {
      return applyOmpConfig({ baseURL, apiKey, models })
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
    configPath: antigravitySettings,
    // The CLI itself is per-session; only the desktop app holds the old
    // settings in memory. Skip cleanly when it is not installed.
    restart: IS_MACOS
      ? {
          label: 'Antigravity',
          command: 'bash',
          args: [
            '-lc',
            'if [ -d /Applications/Antigravity.app ]; then osascript -e \'quit app "Antigravity"\' >/dev/null 2>&1; sleep 1; open -a Antigravity; else exit 76; fi'
          ]
        }
      : IS_WINDOWS
        ? {
            label: 'Antigravity',
            command: 'cmd',
            args: [
              '/c',
              'if exist "%LOCALAPPDATA%\\Programs\\Antigravity\\Antigravity.exe" (taskkill /IM Antigravity.exe /F >nul 2>&1 & timeout /t 1 >nul & start "" "%LOCALAPPDATA%\\Programs\\Antigravity\\Antigravity.exe") else (exit /b 76)'
            ]
          }
        : null,
    install: IS_WINDOWS
      ? null
      : {
          command: 'bash',
          args: ['-lc', 'curl -fsSL https://antigravity.google/install.sh | bash'],
          display: 'see https://antigravity.google/docs/install (CLI tab)'
        },
    installHint: IS_WINDOWS ? 'install Antigravity from https://antigravity.google/download' : undefined,
    // The CLI reads a BYOM gateway from `_meta.gateway.baseUrl` and appends
    // `/v1beta/models/...` itself, so the value is the site root and not the
    // /v1beta prefix. `customModels` is what puts our models in its picker.
    async apply({ baseURL, apiKey, model, models }) {
      const path = antigravitySettings()
      const { value } = await readJSON(path, {})
      const meta = { ...(value._meta ?? {}) }
      meta.apiKey = apiKey
      meta.gateway = { ...(meta.gateway ?? {}), baseUrl: baseURL }
      value._meta = meta

      const existing = Array.isArray(value.customModels) ? value.customModels : []
      const written = models.length > 0 ? models : [{ code: model, name: model }]
      const entries = written
        .filter((m) => m.code)
        .map((m) => ({ modelName: m.code, displayName: m.name ?? m.code, thinkingLevel: 'high' }))
      const ours = new Set(entries.map((e) => e.modelName))
      value.customModels = [...entries, ...existing.filter((e) => !ours.has(e?.modelName))]
      await writeJSON(path, value)
      return {
        path,
        notes: [
          `${entries.length} models in the Antigravity picker`,
          'Antigravity still asks for a one-time Google sign-in on first run'
        ]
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
