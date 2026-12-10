import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export async function readText(path) {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return null
    throw err
  }
}

// A config file belongs to the user, not to us: keep its existing mode and
// write through a temp file so an interrupted run never truncates it.
export async function writeAtomic(path, text, { mode = 0o600 } = {}) {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.ok-${process.pid}.tmp`
  await writeFile(tmp, text, { mode })
  await chmod(tmp, mode).catch(() => {})
  try {
    await rename(tmp, path)
  } catch (err) {
    // Windows refuses to rename over an existing file in some states; replace
    // the destination explicitly instead of failing the whole setup.
    if (err && (err.code === 'EEXIST' || err.code === 'EPERM' || err.code === 'EACCES')) {
      const { unlink } = await import('node:fs/promises')
      await unlink(path).catch(() => {})
      await rename(tmp, path)
      return
    }
    throw err
  }
}

export async function readJSON(path, fallback = {}) {
  const raw = await readText(path)
  if (raw === null) return { value: fallback, existed: false }
  if (raw.trim() === '') return { value: fallback, existed: true }
  try {
    return { value: JSON.parse(raw), existed: true }
  } catch {
    throw new Error(`${path} is not valid JSON; fix it or move it aside first`)
  }
}

export async function writeJSON(path, value) {
  await writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`)
}

// Replaces one TOML table, from its header to the next table header. A file
// written by another tool keeps every table we do not own.
export function replaceTomlTable(text, header, body) {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line.trim() === header)
  if (start === -1) {
    const head = text.replace(/\s*$/, '')
    return `${head}${head ? '\n\n' : ''}${header}\n${body.trim()}\n`
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i])) {
      end = i
      break
    }
  }
  const before = lines.slice(0, start)
  const after = lines.slice(end)
  return [...before, header, body.trim(), ...(after.length ? [''] : []), ...after].join('\n')
}

// Sets a bare top-level key (before the first table header) without touching
// anything else. Quoted values are emitted verbatim.
export function setTomlTopLevel(text, key, value) {
  const pattern = new RegExp(`^${key}\\s*=.*$`, 'm')
  const firstTable = text.search(/^\s*\[/m)
  const head = firstTable === -1 ? text : text.slice(0, firstTable)
  const tail = firstTable === -1 ? '' : text.slice(firstTable)
  const line = `${key} = ${value}`
  if (pattern.test(head)) {
    return head.replace(pattern, line) + tail
  }
  return `${line}\n${head.replace(/^\n+/, '')}${tail}`
}

// Sets one key inside an existing table, adding the table when it is absent.
// Used for [models] default, which must not disturb the other entries.
export function setTomlTableKey(text, header, key, value) {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line.trim() === header)
  const line = `${key} = ${value}`
  if (start === -1) {
    const head = text.replace(/\s*$/, '')
    return `${head}${head ? '\n\n' : ''}${header}\n${line}\n`
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i])) {
      end = i
      break
    }
  }
  let replaced = false
  for (let i = start + 1; i < end; i += 1) {
    if (new RegExp(`^${key}\\s*=`).test(lines[i])) {
      lines[i] = line
      replaced = true
      break
    }
  }
  if (!replaced) lines.splice(start + 1, 0, line)
  return lines.join('\n')
}

export function tomlString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}
