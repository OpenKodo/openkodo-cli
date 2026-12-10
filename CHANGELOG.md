# Changelog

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
