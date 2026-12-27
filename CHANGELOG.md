# Changelog

## 0.1.16

- `ok opencode` now writes the OpenCode 2.x `providers` table with each model's
  reasoning efforts from the OpenKodo catalogue, so DeepSeek models expose the
  `max` variant alongside `low`, `medium` and `high`.
- Migrates the legacy `provider.openkodo` entry to `providers.openkodo` on the
  next setup run while keeping other providers and settings intact.

## 0.1.15

- Adds self-contained release packages for macOS, Linux and Windows on x64 and
  ARM64. The POSIX installer is a `curl ... | sh` command and Windows uses
  PowerShell; both verify SHA-256 before installing, need no existing Node,
  npm, npx or Bun, and place a stable `ok` launcher on the user path.
- `ok upgrade` updates standalone installs by activating the new versioned
  runtime directory, so a running command never replaces its own executable.
- Claude Code, Codex and OpenCode now use their vendors' standalone installers
  instead of `npm install -g`, including native Windows installers.
- Keeps npm/npx installation available for developers who already use Node.

## 0.1.14

- `ok omp` connects OMP (oh-my-pi): reads every chat model the key can use,
  merges an `openkodo` OpenAI-compatible provider into
  `~/.omp/agent/models.yml`, and preserves other providers and comments.
- OMP profile and custom-home environment variables are respected.

## 0.1.13

- Initialize the shipped `web` and `headless` profiles before writing them, so
  the very first `dsh` run uses OpenKodo; the previous build only wrote
  `settings.yaml`, which dsh imports after that first session has already
  selected its own default model.

## 0.1.12

- `ok dsh` connects DeepSeek Harness: writes the `llm-pi-ai` provider with
  every chat model the key can use, pins the default model, and stores the key
  for both the web UI (`.credentials.yaml`) and headless runs (`.env`).
- Merges the profile `cordis.patch.yml` by id, so other providers and comments
  survive; before the first boot it writes `settings.yaml`, which dsh imports.
- Restores the installer runner in `ok <tool>`: a tool that is not installed is
  now installed instead of failing with `runInstall is not defined`.
- Adds `yaml` (the parser dsh itself uses) to merge those files without
  rewriting the rest of the document.

## 0.1.11

- `ok usage --percent` prints the same three meters with percentages only: no
  dollar amounts, no credit balance, no request counts. Screenshots, status
  bars and support replies can carry the plan state without exposing prices.
- `--percent` also applies to `ok usage --watch`; `--json` is unchanged.

## 0.1.10

- `ok` paints the menu immediately from a cached profile instead of waiting for
  a `/api/plugin/usage` round trip; the cache is refreshed in the background
  and after login.
- A saved `openkodo.dev` endpoint is migrated to `openkodo.ai` on read and
  written back once, so the footer no longer shows the old host.
- The setup row names what it can connect: `Connect a tool  (Claude, Codex,
  OpenCode…)`.
- Every network-bound action shows a spinner while it waits, so pressing enter
  never looks like nothing happened.

## 0.1.9
## 0.1.9

- The menu is a rounded panel with the account on its own line, a blank
  separator, and a status line under it — the layout OpenCode's TUI uses, not a
  loose list of lines.
- Panels keep one fixed width and clip long text, so a narrow terminal or a long
  error message cannot break the frame.
- Still dependency-free. OpenTUI (what OpenCode uses) now requires Bun 1.3+ or
  Node 26; Ink 8 requires Node 22. Neither is worth forcing on a CLI that has to
  install on Node 18, so the renderer keeps that design with plain ANSI.

## 0.1.8
## 0.1.8

- The interactive CLI now uses a full-screen model: it owns the terminal's
  alternate screen, draws one complete frame at a time, and gives the terminal
  back on exit. A menu action can no longer leave the previous menu above the
  new screen, which is what made Account look like two stacked menus.
- Every action gets its own screen with a real header, its output, and
  "press enter to return"; the menu is redrawn from a blank screen afterwards.
- The login screen follows the same layout, and a rejected key is reported in
  the header instead of scrolling away.

## 0.1.7
## 0.1.7

- Bare `ok` is now the product: an arrow-key menu for usage, models, connecting
  a tool, account, diagnostics, CLI updates and logging out. Nobody has to
  remember a subcommand.
- Signed out, `ok` asks for the API key first — masked as you type, validated
  before it is saved — and only then shows the menu. It no longer drops a
  logged-out user straight into the model picker.
- `ok logout` removes the saved key; `ok auth logout` still works.
- The menu and `ok connect` share one picker, one confirm prompt and one
  masked-key prompt, so the two entry points cannot drift.

## 0.1.6
## 0.1.6

- Windows support is real, not assumed: `npm`, `code` and `codex` are `.cmd`
  shims there, so every external command now runs through the shell; VS Code
  and Antigravity restart through `cmd` instead of `osascript`; the POSIX-only
  vendor installers are not offered on Windows (a download link is printed
  instead); atomic writes fall back when Windows refuses to rename over an
  existing file; the credential directory follows `%APPDATA%`.
- The platform can be forced with `OPENKODO_FORCE_PLATFORM` so the suite tests
  the Windows shape on any machine.
- (0.1.5, never published) `OpenCode` is branded correctly, and setup asks
  whether to restart the app and does it.

## 0.1.5
## 0.1.5

- After a setup writes its config, the CLI asks whether to restart the app and
  does it: VS Code is quit and reopened, Antigravity's desktop app likewise
  when it is installed. `--yes` answers without prompting; a non-interactive
  run prints the one-line hint instead. CLI tools keep a hint because a running
  session cannot be restarted from here.
- The tool is branded `OpenCode` in the picker and in output.

## 0.1.4
## 0.1.4

- Every harness now receives **all** chat models the API key can use, fetched
  from `GET /v1/models` at setup time. Nothing is hardcoded and no model is
  singled out: Codex gets a `model_catalog_json` built from its own catalogue
  template, Claude Code gets the three tier variables plus `/model`, and
  opencode, Continue, Grok and Antigravity get the full list in their own
  format. Media models are filtered out using `kind` from the public catalogue.
- `ok antigravity` works: it writes `_meta.gateway.baseUrl` (site root) and
  `_meta.apiKey` plus one `customModels` entry per model.
- `ok upgrade` installs the latest release; `--check` reports without
  installing and `--json` is machine-readable. It detects an `npx` run and says
  so instead of installing a global copy that would not replace what is running.
- The `ok` picker is now an arrow-key menu: `↑`/`↓` move, `Enter` selects,
  `Esc` cancels, a number jumps to that row. Claude Code is pre-selected and
  labelled `recommended`.

## 0.1.3
## 0.1.3

- `ok version` now reports the published package version. It was a hardcoded
  constant and still said 0.1.0 after the 0.1.2 release.

## 0.1.2
## 0.1.2

- `ok antigravity` now works: it writes the BYOM gateway
  (`_meta.gateway.baseUrl` + `_meta.apiKey`) and a `customModels` entry into
  Antigravity's `settings.json`. The base URL is the site root because the CLI
  appends `/v1beta/models/...` itself. A one-time Google sign-in is still
  required by the tool.

## 0.1.1

- Never published; skipped.

## 0.1.0

- `ok <tool>` and `ok connect [tool]`: point a coding tool at OpenKodo in one
  command, or pick from a list with a bare `ok`.
- Supported targets: Claude Code, Codex CLI, opencode, VS Code (Continue),
  Grok Build, and Google Colab via the Magpie plugin.
- Missing tools are installed with the vendor's own installer before the
  config is written; `--dry-run` shows the file without touching it.
- Every target merges into the existing file, so unrelated providers, MCP
  servers and hooks survive.
- `antigravity` is blocked with an explanation: it needs a Gemini-compatible
  endpoint we do not serve yet.
- `ok models` no longer prints a PLANS column; plan eligibility is internal.
- Default API endpoint is now `https://api.openkodo.ai`.

## 0.0.1

- First release: `auth`, `whoami`, `usage` (with `--watch` and `--json`),
  `models`, `ping`, `doctor`.
- Rolling 5-hour / 7-day meters reported with "frees up in …" wording.
- Key stored with `0600` and masked in every output.
