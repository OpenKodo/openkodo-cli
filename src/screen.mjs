import { dim } from './format.mjs'

// A tiny screen model, the same one Ink and OpenTUI use: the interactive part
// of the CLI owns the alternate screen, draws a complete frame, and gives the
// terminal back on exit. That is what stops a menu action from leaving the old
// menu above the new screen.

let active = false

export function screenActive() {
  return active
}

export function enterScreen(write) {
  if (active || !process.stdout.isTTY) return () => {}
  active = true
  write('\x1b[?1049h') // alternate screen, like vim or less
  write('\x1b[?25l') // hide the cursor while a menu owns the screen
  const restore = () => {
    if (!active) return
    active = false
    write('\x1b[?25h\x1b[?1049l')
  }
  const bye = (code) => {
    restore()
    process.exit(code)
  }
  process.once('exit', restore)
  process.once('SIGINT', () => bye(130))
  process.once('SIGTERM', () => bye(143))
  return restore
}

// Home the cursor and wipe the frame. Every draw starts from a blank screen,
// so nothing from the previous screen can survive a redraw.
export function clearScreen(write) {
  write('\x1b[2J\x1b[H')
}

export function terminalWidth() {
  return Math.max(40, process.stdout.columns || 80)
}

export function rule(width = terminalWidth()) {
  return dim('─'.repeat(Math.min(width, 72)))
}

export function clip(text, width = terminalWidth()) {
  // Escape codes have no visible width, so only shorten plain text.
  if (text.includes('\x1b')) return text
  return text.length > width - 1 ? `${text.slice(0, width - 2)}…` : text
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g

export function visibleLength(text) {
  return String(text).replace(ANSI, '').length
}

// A rounded panel, the shape OpenCode's TUI uses for its dialogs. Keeping the
// menu inside a border is what makes a single screen read as one surface
// instead of loose lines.
export function panel({ title, subtitle, body = [], width, accent }) {
  const max = Math.min(terminalWidth() - 2, 68)
  const inner = Math.max(30, Math.min(width ?? max, max) - 4)
  const edge = (s) => (accent ? accent(s) : s)
  const pad = (line) => {
    const text = clip(line, inner)
    const fill = Math.max(0, inner - visibleLength(text))
    return `${edge('│')} ${text}${' '.repeat(fill)} ${edge('│')}`
  }
  const top = `${edge('╭─')} ${title} ${edge('─'.repeat(Math.max(0, inner - visibleLength(title) - 1)))}${edge('╮')}`
  const lines = [top]
  if (subtitle) lines.push(pad(visibleLength(subtitle) ? subtitle : ''))
  if (subtitle) lines.push(pad(''))
  for (const line of body) lines.push(pad(line))
  lines.push(`${edge('╰')}${edge('─'.repeat(inner + 2))}${edge('╯')}`)
  return lines
}

// One frame: a title block, the body, and a footer. Callers pass ready-made
// lines so the menu and the result screens look like the same application.
export function frame({ title, subtitle, body, footer }) {
  const width = terminalWidth()
  const lines = []
  if (title) lines.push(clip(title, width))
  if (subtitle) lines.push(clip(subtitle, width))
  if (title || subtitle) lines.push(rule(width))
  if (body && body.length) lines.push(...body.map((line) => clip(line, width)))
  if (footer) {
    lines.push(rule(width))
    lines.push(clip(footer, width))
  }
  return lines.join('\n')
}
