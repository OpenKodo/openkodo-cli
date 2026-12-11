import { dim, green } from './format.mjs'

// Shared terminal widgets. Raw mode is used for keys so the same code works in
// macOS Terminal, Windows Terminal, iTerm and a plain Linux TTY.

function rawMode(enable) {
  const stdin = process.stdin
  if (typeof stdin.setRawMode !== 'function') return false
  stdin.setRawMode(enable)
  if (enable) stdin.resume()
  else stdin.pause()
  return true
}

// Arrow-key menu. `labels` are plain strings; the selected row gets a cursor.
export function renderMenu(labels, selected) {
  return labels
    .map((label, i) => `${i === selected ? green('❯') : ' '} ${label}\x1b[K`)
    .join('\n')
}

export async function pickOne({ write, title, labels, initial = 0, footer = '↑/↓ move · enter select · esc back' }) {
  if (!process.stdin.isTTY || !rawMode(true)) return null
  let selected = Math.min(Math.max(initial, 0), Math.max(labels.length - 1, 0))
  const paint = (first) => {
    if (!first) write(`\x1b[${labels.length + 2}A\r`)
    write(`${title}\n`)
    write(`${renderMenu(labels, selected)}\n`)
    write(`${dim(footer)}\n`)
  }
  paint(true)
  process.stdin.setEncoding('utf8')

  const choice = await new Promise((resolve) => {
    const finish = (value) => {
      process.stdin.removeListener('data', onData)
      rawMode(false)
      resolve(value)
    }
    const onData = (chunk) => {
      for (let i = 0; i < chunk.length; i += 1) {
        const key = chunk[i]
        if (chunk.startsWith('\u001b[A', i) || (key === 'k' && chunk.length === 1)) {
          selected = (selected - 1 + labels.length) % labels.length
          paint(false)
          i += 2
          continue
        }
        if (chunk.startsWith('\u001b[B', i) || (key === 'j' && chunk.length === 1)) {
          selected = (selected + 1) % labels.length
          paint(false)
          i += 2
          continue
        }
        if (key === '\u0003' || key === '\u001b') return finish(null) // ctrl-c / esc
        if (key === '\r' || key === '\n') return finish(selected)
      }
    }
    process.stdin.on('data', onData)
  })
  return choice
}

// Reads a secret without echoing it. Used for the API key, which is long and
// easy to paste into a shoulder-surfed terminal.
export async function askSecret(write, question) {
  if (!process.stdin.isTTY || !rawMode(true)) return ''
  write(question)
  process.stdin.setEncoding('utf8')
  let value = ''
  const answer = await new Promise((resolve) => {
    const finish = (result) => {
      process.stdin.removeListener('data', onData)
      rawMode(false)
      write('\n')
      resolve(result)
    }
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') return finish('')
        if (ch === '\r' || ch === '\n') return finish(value)
        if (ch === '\u007f' || ch === '\b') {
          if (value) {
            value = value.slice(0, -1)
            write('\b \b')
          }
          continue
        }
        if (ch >= ' ') {
          value += ch
          write('*')
        }
      }
    }
    process.stdin.on('data', onData)
  })
  return answer.trim()
}

export async function askText(write, question, fallback = '') {
  if (!process.stdin.isTTY) return fallback
  const { createInterface } = await import('node:readline/promises')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await rl.question(question)).trim()
    return answer || fallback
  } catch {
    return fallback
  } finally {
    rl.close()
  }
}

export async function askYesNo(write, question, fallback = true) {
  if (!process.stdin.isTTY) return false
  const { createInterface } = await import('node:readline/promises')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await rl.question(`${question} [${fallback ? 'Y/n' : 'y/N'}] `)).trim().toLowerCase()
    if (!answer) return fallback
    return answer === 'y' || answer === 'yes'
  } catch {
    return false
  } finally {
    rl.close()
  }
}
