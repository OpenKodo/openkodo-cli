# openkodo-cli

`ok` — the OpenKodo command line client. Point a coding tool at OpenKodo in
one command, then check plan usage, model prices and account state from a
terminal. No browser, no build step.

```bash
curl -fsSL https://github.com/OpenKodo/openkodo-cli/releases/latest/download/install.sh | sh
ok usage
```

```
OpenKodo  ·  Pro (pro)  ·  you@example.com

month     ███████░░░░░░░░░░░░░░░░░░░░    31%   $77.60 / $250.00   renews in 20d
5 hours   ████████████████████████░░░    96%   $48.00 / $50.00    frees up in 42m
7 days    ████████░░░░░░░░░░░░░░░░░░░    28%   $28.00 / $100.00   frees up in 2d

credits $172.40 remaining   ·   1,204 / 9,000 requests (5h)   ·   3,882 requests (7d)
```

## Install

macOS and Linux:

```bash
curl -fsSL https://github.com/OpenKodo/openkodo-cli/releases/latest/download/install.sh | sh
```

Windows PowerShell:

```powershell
irm https://github.com/OpenKodo/openkodo-cli/releases/latest/download/install.ps1 | iex
```

The installer detects the operating system and CPU, downloads the matching
release, verifies its SHA-256 checksum and installs `ok` with its own bundled
runtime. The customer machine does **not** need Node, npm, npx or Bun.

Node 18+ remains supported for npm users:

```bash
npx openkodo-cli usage
# or
npm install -g openkodo-cli
```

Windows is supported natively: PowerShell installs the standalone CLI and the
vendor installers for Claude Code, Codex and OpenCode; the CLI restarts apps
with `cmd` and stores its key under `%APPDATA%\openkodo`. Grok and Antigravity
do not publish native Windows installers, so those commands print the vendor
download page instead.

## Connect a tool

```bash
ok                 # menu: usage, models, connect a tool, account, logout
ok claude          # Claude Code
ok codex           # Codex CLI
ok opencode        # opencode
ok vscode          # VS Code via the Continue extension
ok grok            # Grok Build
ok dsh             # DeepSeek Harness
ok omp             # OMP (oh-my-pi)
ok colab           # Google Colab accounts, through the Magpie plugin
ok antigravity     # Antigravity CLI
ok                 # no argument: pick from a list
```

Each target does the same three things:

1. Reads your saved API key and fetches **every chat model that key can use**
   from `GET /v1/models` (nothing is hardcoded).
2. Installs the tool with its vendor's own installer if it is missing. Claude
   Code, Codex and OpenCode no longer depend on npm.
3. Writes all of those models in that tool's own format, merging into the
   existing file so other providers, models and hooks survive.

In the picker, `↑`/`↓` move, `Enter` selects (Claude Code is pre-selected),
`Esc` cancels, and a number jumps straight to that row.

After writing, the CLI asks whether to restart the app and restarts VS Code or
Antigravity when you say yes (`--yes` skips the prompt). CLI tools print a
one-line reminder instead, since a running session cannot be restarted for you.

`--dry-run` prints the file it would write and changes nothing. `--model`
overrides the default model for that tool; `--json` reports machine-readable
output.

| Target | Config written | Protocol |
|---|---|---|
| `claude` | `~/.claude/settings.json` (`env`) | Anthropic |
| `codex` | `~/.codex/config.toml` (`[model_providers.openkodo]`) | Responses |
| `opencode` | `~/.config/opencode/opencode.jsonc` or `opencode.json` (`provider.openkodo`) | OpenAI-compatible |
| `vscode` | `~/.continue/config.json` (`models[]`) | OpenAI-compatible |
| `grok` | `~/.grok/config.toml` (`[model.openkodo-*]`) | Responses |
| `dsh` | `$DSH_HOME` (`~/.dsh`) profile patch (`llm-pi-ai.providers.openkodo`) | OpenAI-compatible |
| `omp` | `~/.omp/agent/models.yml` (`providers.openkodo`) | OpenAI-compatible |
| `colab` | Magpie plugin registry | plugin, not a model API |
| `antigravity` | `~/.gemini/antigravity-cli/settings.json` (`_meta.gateway`) | Gemini, via BYOM |

`antigravity` writes `_meta.gateway.baseUrl` as the **site root** — the CLI
appends `/v1beta/models/...` itself — plus `_meta.apiKey` and a `customModels`
entry so our model appears in its picker. Antigravity still requires a one-time
Google sign-in on first run; that sign-in is the tool's own, and inference then
goes to OpenKodo.

## Sign in

```bash
ok                 # asks for the key, then opens the menu
ok auth login --key ok_live_...
```

`ok` takes over the terminal's alternate screen, so each menu and each result
is a single clean screen rather than lines scrolling into view. Signed out, it
prompts for the key with the input masked, validates it against the API before
saving, and only then shows the menu. `ok logout`
removes it.

The key is stored in your user config directory with `0600` permissions
(`~/Library/Application Support/openkodo` on macOS, `~/.config/openkodo` on
Linux, `%APPDATA%\openkodo` on Windows). For CI, skip the file:

```bash
OPENKODO_API_KEY=ok_live_... ok usage --json
```

`ok auth status` shows the endpoint, a masked key and the account it resolves
to. `ok auth logout` removes the saved file.

## Commands

| Command | What it does |
|---|---|
| `ok usage` | Month, 5-hour and 7-day meters, credits left, request counts |
| `ok usage --watch` | Refresh until interrupted (tmux pane, second screen) |
| `ok usage --percent` | The same meters with percentages only — no dollar amounts |
| `ok usage --json` | Stable fields, automatic when stdout is not a TTY |
| `ok models` | Catalogue with official prices |
| `ok whoami` | Account, plan, renewal date, remaining credits |
| `ok ping` | Three round trips to `/api/health` |
| `ok doctor` | Credentials, reachability, clock skew, authentication |
| `ok` | Interactive menu for everything below |
| `ok logout` | Remove the saved key (`ok auth logout` also works) |
| `ok auth login/status/logout` | Manage the key on this machine |
| `ok <tool>` / `ok connect <tool>` | Point a coding tool at OpenKodo |
| `ok upgrade` | Update a standalone install in place (`--check` only reports) |

### Rolling windows

The 5-hour and 7-day meters are rolling, not calendar buckets. `frees up in …`
is when the oldest charge ages out of the window, so the meter starts falling
gradually instead of resetting to zero.

## Scripting

- `--json` is implied when stdout is not a terminal.
- Exit codes: `0` success, `1` error, `2` authentication failure, `3` network
  failure.
- `NO_COLOR` or `--no-color` disables colour.

```bash
# Fail a CI job when the plan pool is nearly empty
ok usage --json | jq -e '.credits_remaining_micros > 5_000_000'

# One-line status for tmux / waybar
ok usage --json | jq -r '"\(.plan) \(.credits_remaining_micros/1000000|floor)$"'
```

## Security

- The CLI never prints a full API key; `auth status` shows only the first eight
  and last four characters.
- `--key -` reads the key from stdin so it stays out of shell history.
- `OPENKODO_API_KEY` overrides the saved file and is never written back.
- No telemetry, no analytics, no background requests. Each command makes one or
  two API calls.

## License

MIT
