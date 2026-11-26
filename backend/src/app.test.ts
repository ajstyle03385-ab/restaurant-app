import { test } from 'node:test'
import assert from 'node:assert/strict'
import { app } from './app.js'

test('API health, missing routes and invalid JSON', async () => {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const base = 'http://127.0.0.1:' + address.port
    const health = await fetch(base + '/api/health')
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { status: 'ok', service: 'restaurant-api' })
    assert.equal(health.headers.get('x-powered-by'), null)
    if (!process.env.DATABASE_URL || !process.env.SESSION_SECRET) {
      const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'cashier', password: 'incorrect' }) })
      assert.equal(login.status, 503)
      assert.equal(login.headers.get('set-cookie'), null)
      assert.equal((await fetch(base + '/api/auth/me')).status, 503)
    }
    assert.equal((await fetch(base + '/api/missing')).status, 404)
    assert.equal((await fetch(base + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status, 400)
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
})
