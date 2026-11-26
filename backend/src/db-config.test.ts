import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getPoolConfig } from './db-config.js'

const url = 'postgresql://user:secret@localhost/restaurant'
test('database configuration applies defaults and overrides', () => {
  const defaults = getPoolConfig({ DATABASE_URL: url })
  assert.equal(defaults.max, 10)
  assert.equal(defaults.connectionTimeoutMillis, 5000)
  const custom = getPoolConfig({ DATABASE_URL: url, DB_POOL_MAX: '4', DB_IDLE_TIMEOUT_MS: '1000', DB_CONNECTION_TIMEOUT_MS: '2000', DB_STATEMENT_TIMEOUT_MS: '3000' })
  assert.equal(custom.max, 4)
  assert.equal(custom.idleTimeoutMillis, 1000)
  assert.equal(custom.connectionTimeoutMillis, 2000)
  assert.equal(custom.statement_timeout, 3000)
})
test('rejects missing URL, wrong protocol and unsafe limits without exposing secrets', () => {
  for (const env of [{}, { DATABASE_URL: 'https://user:secret@localhost' }, { DATABASE_URL: url, DB_POOL_MAX: '0' }, { DATABASE_URL: url, DB_CONNECTION_TIMEOUT_MS: '0' }, { DATABASE_URL: url, DB_POOL_MAX: '1.5' }]) {
    assert.throws(() => getPoolConfig(env), error => error instanceof Error && error.message.startsWith('Invalid database configuration:') && !error.message.includes('secret'))
  }
})
