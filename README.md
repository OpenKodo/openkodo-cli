# openkodo-cli

`ok` — the OpenKodo command line client. Plan usage, model prices and account
checks from a terminal, with no browser and no dependencies.

```bash
npx openkodo-cli usage
# or
npm i -g openkodo-cli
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

```bash
npm install -g openkodo-cli   # provides the `ok` command
```

Requires Node 18 or newer. The package ships the source, so `npm audit` and
`npx` show exactly what runs; there is no postinstall download.

## Sign in

```bash
ok auth login --key ok_live_...
```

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
| `ok usage --json` | Stable fields, automatic when stdout is not a TTY |
| `ok models` | Catalogue with official prices and plan availability |
| `ok whoami` | Account, plan, renewal date, remaining credits |
| `ok ping` | Three round trips to `/api/health` |
| `ok doctor` | Credentials, reachability, clock skew, authentication |
| `ok auth login/status/logout` | Manage the key on this machine |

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
