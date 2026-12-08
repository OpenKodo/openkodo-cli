// Formatting helpers shared by every command. No dependency on the terminal
// library: colour is a plain ANSI wrapper controlled by one flag.

export const colors = { enabled: false }

const wrap = (code, s) => (colors.enabled ? `\x1b[${code}m${s}\x1b[0m` : s)
export const dim = (s) => wrap('2', s)
export const bold = (s) => wrap('1', s)
export const green = (s) => wrap('32', s)
export const yellow = (s) => wrap('33', s)
export const red = (s) => wrap('31', s)

// The API quotes every amount in micro-dollars; this is the only place the
// CLI divides.
export function usd(micros) {
  const negative = micros < 0
  const abs = Math.abs(Number(micros) || 0)
  const cents = Math.round(abs / 10_000)
  const whole = Math.floor(cents / 100)
  const frac = String(cents % 100).padStart(2, '0')
  return `${negative ? '-' : ''}$${commas(whole)}.${frac}`
}

export function commas(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function percent(used, limit) {
  if (!limit || limit <= 0) return 0
  return (Number(used) * 100) / Number(limit)
}

export function bar(pct, width = 28) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0))
  const filled = Math.round((clamped / 100) * width)
  const body = '█'.repeat(filled) + '░'.repeat(width - filled)
  if (clamped >= 90) return red(body)
  if (clamped >= 70) return yellow(body)
  return green(body)
}

// Rolling windows do not reset to zero; the meter starts falling when the
// oldest charge ages out. The wording has to say that.
export function untilWindowStart(oldest, windowMs, now = Date.now()) {
  if (!oldest) return 'no usage yet'
  const free = new Date(oldest).getTime() + windowMs
  if (free <= now) return 'frees up now'
  return `frees up in ${duration(free - now)}`
}

export function duration(ms) {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`
  const days = Math.floor(ms / 86_400_000)
  const hours = Math.floor((ms % 86_400_000) / 3_600_000)
  const mins = Math.floor((ms % 3_600_000) / 60_000)
  if (days > 0) return hours === 0 ? `${days}d` : `${days}d${hours}h`
  if (mins === 0) return `${hours}h`
  return `${hours}h${mins}m`
}

// Never reveal more than the prefix and the last four characters of a key.
export function maskKey(key) {
  if (!key) return '(none)'
  if (key.length <= 12) return `${key.slice(0, 2)}***`
  return `${key.slice(0, 8)}…${key.slice(-4)}`
}

export function table(rows, alignRight = []) {
  if (rows.length === 0) return ''
  const widths = rows[0].map(() => 0)
  for (const row of rows) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 0, [...cell].length)
    })
  }
  return rows
    .map((row) =>
      row
        .map((cell, i) => {
          const pad = ' '.repeat(widths[i] - [...cell].length)
          return alignRight[i] ? pad + cell : cell + pad
        })
        .join('  ')
        .trimEnd()
    )
    .join('\n')
}
