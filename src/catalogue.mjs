import { bold, dim } from './format.mjs'
import { busyStart, busyStop } from './busy.mjs'

// The setup command must write every model the account can actually use, not
// a hardcoded favourite. The authenticated /v1/models is already narrowed by
// plan, key allowlist and the console's own toggles, so it is the right list.

export function normalizeModel(raw) {
  if (!raw) return null
  // /v1/models uses `id`; the console catalogue uses `code`.
  const code = raw.code ?? raw.id
  if (typeof code !== 'string' || code === '') return null
  const kind = raw.kind ?? 'chat'
  if (kind && kind !== 'chat') return null
  if (raw.coming_soon) return null
  return {
    code,
    name: raw.name ?? code,
    contextWindow: Number(raw.context_window ?? raw.context_length ?? 0) || 0,
    maxOutput: Number(raw.max_output ?? raw.max_output_tokens ?? 0) || 0,
    reasoning: Array.isArray(raw.reasoning_efforts) ? raw.reasoning_efforts : []
  }
}

export async function fetchCatalogue({ baseURL, apiKey, fetchImpl = fetch }) {
  const base = baseURL.replace(/\/+$/, '')
  const authHeaders = { accept: 'application/json' }
  if (apiKey) authHeaders.authorization = `Bearer ${apiKey}`

  // /v1/models says what this key and plan may call but does not carry `kind`,
  // so media models look like chat models there. The public catalogue has the
  // kind; joining the two keeps the picker to models that take a prompt.
  const kinds = new Map()
  try {
    busyStart('Reading the model catalogue…')
    const pub = await fetchImpl(`${base}/api/public/models`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(20_000)
    }).finally(() => busyStop())
    if (pub.ok) {
      for (const m of (await pub.json()).models ?? []) {
        if (m?.code) kinds.set(m.code, m.kind ?? 'chat')
      }
    }
  } catch {
    // A missing public catalogue only costs the media filter.
  }

  busyStart('Reading the model catalogue…')
  const response = await fetchImpl(`${base}/v1/models`, {
    headers: authHeaders,
    signal: AbortSignal.timeout(20_000)
  }).finally(() => busyStop())
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const list = (await response.json()).data ?? []

  const chatOnly = list.filter((m) => {
    const kind = kinds.get(m?.id ?? m?.code)
    return kind === undefined || kind === 'chat'
  })
  return chatOnly.map(normalizeModel).filter(Boolean)
}

// The active model comes from the catalogue the key can actually use; an
// explicit --model only overrides which of those is selected at startup.
export function pickModel({ models, requested }) {
  if (requested) return requested
  return models[0]?.code ?? ''
}

export function describeCatalogue(models) {
  if (models.length === 0) return dim('catalogue unavailable; writing the default model only')
  return dim(`${models.length} models available to this key`)
}

export function catalogueHeader(models) {
  if (models.length === 0) return ''
  return `${bold('Models')}  ${models.map((m) => m.code).join(', ')}`
}
