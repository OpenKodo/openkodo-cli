import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { APIError, createClient } from '../src/api.mjs'

function serve(handler) {
  return new Promise((resolve) => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

test('usage sends the key and parses the payload', async () => {
  let auth = ''
  const server = await serve((req, res) => {
    auth = req.headers.authorization ?? ''
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        api_version: 1,
        email: 'a@b.c',
        plan: 'Pro',
        plan_code: 'pro',
        credits_remaining_micros: 100_000_000,
        credits_included_micros: 250_000_000,
        requests_5h: 12,
        requests_limit_5h: 100,
        credits_per_5h_micros: 50_000_000,
        cost_5h_micros: 25_000_000,
        credits_per_week_micros: 100_000_000,
        cost_7d_micros: 40_000_000,
        requests_7d: 99
      })
    )
  })
  try {
    const { port } = server.address()
    const usage = await createClient(`http://127.0.0.1:${port}`, 'ok_live_secret').usage()
    assert.equal(auth, 'Bearer ok_live_secret')
    assert.equal(usage.plan_code, 'pro')
    assert.equal(usage.credits_remaining_micros, 100_000_000)
  } finally {
    server.close()
  }
})

test('a 401 becomes an APIError with the code intact', async () => {
  const server = await serve((req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { code: 'invalid_api_key', message: 'Invalid or revoked API key.' } }))
  })
  try {
    const { port } = server.address()
    await assert.rejects(createClient(`http://127.0.0.1:${port}`, 'ok_live_bad').usage(), (err) => {
      assert.ok(err instanceof APIError)
      assert.equal(err.status, 401)
      assert.equal(err.code, 'invalid_api_key')
      return true
    })
  } finally {
    server.close()
  }
})

test('models come back without an API key', async () => {
  let auth = 'unset'
  const server = await serve((req, res) => {
    auth = req.headers.authorization ?? ''
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ models: [{ code: 'm1', name: 'Model One', kind: 'chat' }] }))
  })
  try {
    const { port } = server.address()
    const list = await createClient(`http://127.0.0.1:${port}`, '').models()
    assert.equal(auth, '')
    assert.equal(list.length, 1)
    assert.equal(list[0].code, 'm1')
  } finally {
    server.close()
  }
})
