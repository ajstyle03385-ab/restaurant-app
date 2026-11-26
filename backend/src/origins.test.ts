import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowedOrigins } from './origins.js'

test('local preview allows both exact loopback origins', () => {
  const origins = allowedOrigins({ HOST: '127.0.0.1', FRONTEND_ORIGIN: 'http://127.0.0.1:5173' })
  assert.deepEqual(origins, ['http://127.0.0.1:5173', 'http://localhost:5173'])
  for (const origin of ['http://localhost:9999', 'https://localhost:5173', 'http://localhost.evil.test:5173', 'null', '']) assert.equal(origins.includes(origin), false)
})
test('production and non-loopback deployments retain exact origin only', () => {
  assert.deepEqual(allowedOrigins({ NODE_ENV: 'production', HOST: '127.0.0.1', FRONTEND_ORIGIN: 'http://localhost:5173' }), ['http://localhost:5173'])
  assert.deepEqual(allowedOrigins({ HOST: '0.0.0.0', FRONTEND_ORIGIN: 'http://localhost:5173' }), ['http://localhost:5173'])
  assert.deepEqual(allowedOrigins({ HOST: '127.0.0.1', FRONTEND_ORIGIN: 'https://restaurant.example' }), ['https://restaurant.example'])
})
