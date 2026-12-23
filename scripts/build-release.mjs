import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const VERSION = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).version
const NODE_VERSION = process.env.OPENKODO_NODE_VERSION || 'v22.24.0'
const OUT = resolve(process.env.OPENKODO_RELEASE_OUT || join(ROOT, 'dist'))
const CACHE = resolve(process.env.OPENKODO_BUILD_CACHE || join(tmpdir(), 'openkodo-cli-build'))

const TARGETS = [
  { id: 'darwin-arm64', nodePlatform: 'darwin', arch: 'arm64', ext: 'tar.gz' },
  { id: 'darwin-x64', nodePlatform: 'darwin', arch: 'x64', ext: 'tar.gz' },
  { id: 'linux-arm64', nodePlatform: 'linux', arch: 'arm64', ext: 'tar.gz' },
  { id: 'linux-x64', nodePlatform: 'linux', arch: 'x64', ext: 'tar.gz' },
  { id: 'win-arm64', nodePlatform: 'win', arch: 'arm64', ext: 'zip' },
  { id: 'win-x64', nodePlatform: 'win', arch: 'x64', ext: 'zip' }
]

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} exited ${result.status}`)
}

function archiveName(target) {
  return `openkodo-cli-${target.id}.${target.ext}`
}

function nodeArchive(target) {
  const base = `node-${NODE_VERSION}-${target.nodePlatform}-${target.arch}`
  return target.nodePlatform === 'win' ? `${base}.zip` : `${base}.tar.xz`
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

async function download(url, destination) {
  if (existsSync(destination)) return
  process.stdout.write(`download ${basename(destination)}\n`)
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`)
  await writeFile(destination, Buffer.from(await response.arrayBuffer()))
}

async function verifiedNodeArchive(target) {
  const name = nodeArchive(target)
  const destination = join(CACHE, name)
  await download(`https://nodejs.org/dist/${NODE_VERSION}/${name}`, destination)

  const sumsPath = join(CACHE, `SHASUMS256-${NODE_VERSION}.txt`)
  await download(`https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt`, sumsPath)
  const sums = await readFile(sumsPath, 'utf8')
  const expected = sums
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .find((parts) => parts[1] === name)?.[0]
  if (!expected) throw new Error(`no checksum for ${name}`)
  const actual = sha256(await readFile(destination))
  if (actual !== expected) throw new Error(`checksum mismatch for ${name}`)
  return destination
}

async function stageTarget(target) {
  const stage = await mkdtemp(join(CACHE, `stage-${target.id}-`))
  const extract = join(stage, 'node')
  const payload = join(stage, 'payload')
  await mkdir(extract, { recursive: true })
  await mkdir(join(payload, 'bin'), { recursive: true })
  await mkdir(join(payload, 'app'), { recursive: true })

  const nodeArchivePath = await verifiedNodeArchive(target)
  if (target.nodePlatform === 'win') {
    run('unzip', ['-q', nodeArchivePath, '-d', extract])
    const dir = `node-${NODE_VERSION}-${target.nodePlatform}-${target.arch}`
    await copyFile(join(extract, dir, 'node.exe'), join(payload, 'bin', 'node.exe'))
    await writeFile(
      join(payload, 'bin', 'ok.cmd'),
      '@echo off\r\nset "OPENKODO_SELF_CONTAINED=1"\r\n"%~dp0node.exe" "%~dp0..\\app\\bin\\ok.mjs" %*\r\n'
    )
  } else {
    run('tar', ['-xJf', nodeArchivePath, '-C', extract])
    const dir = `node-${NODE_VERSION}-${target.nodePlatform}-${target.arch}`
    await copyFile(join(extract, dir, 'bin', 'node'), join(payload, 'bin', 'node'))
    await chmod(join(payload, 'bin', 'node'), 0o755)
    const launcher = join(payload, 'bin', 'ok')
    await writeFile(
      launcher,
      '#!/bin/sh\n' +
        'SELF_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\n' +
        'export OPENKODO_SELF_CONTAINED=1\n' +
        'exec "$SELF_DIR/node" "$SELF_DIR/../app/bin/ok.mjs" "$@"\n'
    )
    await chmod(launcher, 0o755)
  }

  for (const entry of ['bin', 'src']) {
    await cp(join(ROOT, entry), join(payload, 'app', entry), { recursive: true })
  }
  for (const entry of ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE']) {
    await copyFile(join(ROOT, entry), join(payload, 'app', entry))
  }
  await mkdir(join(payload, 'app', 'node_modules'), { recursive: true })
  const deps = Object.keys(
    JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).dependencies ?? {}
  )
  for (const dep of deps) {
    await cp(join(ROOT, 'node_modules', dep), join(payload, 'app', 'node_modules', dep), {
      recursive: true
    })
  }
  await writeFile(join(payload, 'VERSION'), `${VERSION}\n`)
  return { stage, payload }
}

async function build(target) {
  const name = archiveName(target)
  const output = join(OUT, name)
  const { stage, payload } = await stageTarget(target)
  if (target.ext === 'zip') {
    run('zip', ['-qr', output, '.'], { cwd: payload })
  } else {
    run('tar', ['-czf', output, '-C', payload, 'bin', 'app', 'VERSION'])
  }
  await rm(stage, { recursive: true, force: true })
  return name
}

const selected = process.argv.includes('--target')
  ? process.argv[process.argv.indexOf('--target') + 1].split(',')
  : TARGETS.map((target) => target.id)
const targets = TARGETS.filter((target) => selected.includes(target.id))
if (targets.length === 0) throw new Error('no build targets selected')

await mkdir(CACHE, { recursive: true })
await mkdir(OUT, { recursive: true })
const built = []
for (const target of targets) {
  built.push(await build(target))
}
for (const installer of ['install.sh', 'install.ps1']) {
  await copyFile(join(ROOT, installer), join(OUT, installer))
  if (installer.endsWith('.sh')) await chmod(join(OUT, installer), 0o755)
  built.push(installer)
}

const checksumPath = join(OUT, 'checksums.txt')
let previous = new Map()
if (existsSync(checksumPath)) {
  previous = new Map(
    (await readFile(checksumPath, 'utf8'))
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [hash, name] = line.trim().split(/\s+/)
        return [name, hash]
      })
  )
}
for (const name of built) {
  previous.set(name, sha256(await readFile(join(OUT, name))))
}
const lines = [...previous.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([name, hash]) => `${hash}  ${name}`)
await writeFile(checksumPath, `${lines.join('\n')}\n`)
for (const name of built) process.stdout.write(`built dist/${name}\n`)
