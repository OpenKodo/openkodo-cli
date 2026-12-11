import { busyStart, busyStop } from './busy.mjs'

export class APIError extends Error {
  constructor(status, code, message) {
    super(code ? `${code} (${status}): ${message}` : `HTTP ${status}: ${message}`)
    this.name = 'APIError'
    this.status = status
    this.code = code
  }
}

export function createClient(baseURL, apiKey) {
  const base = baseURL.replace(/\/+$/, '')

  async function get(path, { auth }) {
    if (auth && !apiKey) {
      throw new Error('no API key configured; run `ok auth login --key ok_live_...`')
    }
    const headers = { accept: 'application/json', 'user-agent': `openkodo-cli/${VERSION}` }
    if (auth) headers.authorization = `Bearer ${apiKey}`

    let response
    busyStart('Contacting OpenKodo…')
    try {
      response = await fetch(`${base}${path}`, {
        headers,
        signal: AbortSignal.timeout(30_000)
      })
    } catch (err) {
      throw new Error(`cannot reach ${base}: ${err?.cause?.message ?? err.message}`)
    } finally {
      busyStop()
    }

    const body = await response.text()
    if (!response.ok) {
      let code = ''
      let message = body.trim()
      try {
        const envelope = JSON.parse(body)
        code = envelope?.error?.code ?? ''
        message = envelope?.error?.message ?? message
      } catch {
        // A non-JSON error body is still worth showing verbatim.
      }
      throw new APIError(response.status, code, message)
    }
    return { status: response.status, headers: response.headers, body: body ? JSON.parse(body) : {} }
  }

  return {
    async usage() {
      const { body } = await get('/api/plugin/usage', { auth: true })
      return body
    },
    async models() {
      const { body } = await get('/api/public/models', { auth: false })
      return body.models ?? []
    },
    async health() {
      return get('/api/health', { auth: false })
    }
  }
}

export const VERSION = '0.0.1'
