import { dim } from './format.mjs'

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

// A single-line spinner. It writes with \r and clears itself, so it never
// interferes with the output the command prints once the request is done.
export function createSpinner(write, { enabled = process.stdout.isTTY } = {}) {
  let timer = null
  let frame = 0
  let active = false

  const clear = () => {
    if (!active) return
    active = false
    write('\r\x1b[K')
  }

  return {
    start(label = 'Loading…') {
      if (!enabled) return
      clear()
      active = true
      write(`\r${FRAMES[0]} ${dim(label)}`)
      timer = setInterval(() => {
        frame = (frame + 1) % FRAMES.length
        write(`\r${FRAMES[frame]} ${dim(label)}`)
      }, 80)
      if (timer.unref) timer.unref()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
      clear()
    }
  }
}
