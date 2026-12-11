// A single hook the API layer calls around a network request. The menu turns
// it into a spinner so pressing enter never looks like nothing happened.
let startFn = null
let stopFn = null

export function setBusy(start, stop) {
  startFn = start
  stopFn = stop
}

export function busyStart(label) {
  if (startFn) startFn(label ?? 'Loading…')
}

export function busyStop() {
  if (stopFn) stopFn()
}
