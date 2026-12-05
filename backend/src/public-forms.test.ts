import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import express from 'express'
import { migrateOrderStore, loadState, withState } from './order-store.js'
import { publicFormsRouter, type PublicFormDeps } from './public-forms.js'

const SITE = 'https://pavecafe.example'
type Entry = { id: string; archived?: boolean; values: Record<string, string> }

function setup(options: { workspace?: boolean; deps?: Partial<PublicFormDeps>; env?: NodeJS.ProcessEnv } = {}) {
  const dbs = new Map<string, DatabaseSync>()
  const database = (branch: string) => {
    let db = dbs.get(branch)
    if (!db) {
      db = new DatabaseSync(':memory:')
      migrateOrderStore(db)
      if (options.workspace !== false) {
        withState(db, { only: true }, state => {
          state.workspace = {
            version: 1,
            settings: { name: 'Pavé' },
            records: {
              menu: [{ id: 'm1', archived: false, values: { name: 'Latte', price: '650' } }],
              customers: [{ id: 'c1', archived: false, values: { memberId: 'MEM-1004', name: 'Sara Khan', phone: '0300 1234567' } }],
              reservations: [],
            },
          } as never
        })
      }
      dbs.set(branch, db)
    }
    return db
  }
  const events: { branch: string; message?: string; audience?: string[]; type: string }[] = []
  const alerts: string[] = []
  const app = express()
  app.set('trust proxy', 1)
  app.use(
    '/api/public',
    publicFormsRouter({
      env: { WEBSITE_ORIGINS: SITE, WEBSITE_BRANCHES: 'pave-cafe,main', ...options.env },
      database,
      branchOpen: branch => branch !== 'closed',
      broadcast: event => events.push(event),
      notify: message => alerts.push(message),
      now: () => new Date('2026-12-03T10:00:00Z'),
      ...options.deps,
    })
  )
  const records = (branch: string, list: string) => ((loadState(database(branch)).state.workspace as { records: Record<string, Entry[]> }).records[list] || []) as Entry[]
  return { app, database, events, alerts, records }
}

async function serve(app: express.Express, run: (call: (path: string, body: unknown, headers?: Record<string, string>) => Promise<{ status: number; json: Record<string, unknown>; headers: Headers }>) => Promise<void>) {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  let visitor = 0
  const call = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/public${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: SITE, 'X-Forwarded-For': `10.0.0.${++visitor}`, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
    const text = await response.text()
    return { status: response.status, json: text ? JSON.parse(text) : {}, headers: response.headers }
  }
  try {
    await run(call)
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())))
  }
}

const booking = { branch: 'pave-cafe', name: 'Ali Raza', phone: '0321 7654321', date: '2026-12-12', time: '20:30', guests: 4, note: 'Window seat please' }
const member = { branch: 'pave-cafe', name: 'Hina Ali', phone: '+92 333 1112223', birthday: '1995-04-21', favourite: 'Pavé Pizza', offers: true }

test('a website booking lands in the branch as a request without a table, and staff are told', async () => {
  const { app, records, events, alerts } = setup()
  await serve(app, async call => {
    const sent = await call('/reservations', booking)
    assert.equal(sent.status, 201)
    assert.deepEqual(sent.json, { status: 'received' })
    assert.equal(sent.headers.get('access-control-allow-origin'), SITE)
  })
  const [saved] = records('pave-cafe', 'reservations')
  assert.equal(saved.values.name, 'Ali Raza')
  assert.equal(saved.values.table, '')
  assert.equal(saved.values.status, 'Requested')
  assert.equal(saved.values.source, 'Website')
  assert.match(saved.values.notes, /^Website booking request: Window seat please$/)
  assert.equal(saved.values.guests, '4')
  // The rest of the workspace is untouched, and the other branch got nothing.
  assert.equal(records('pave-cafe', 'menu').length, 1)
  assert.equal(records('main', 'reservations').length, 0)
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'workspace:updated')
  assert.equal(events[0].branch, 'pave-cafe')
  assert.deepEqual(events[0].audience, ['owner', 'manager', 'cashier', 'waiter'])
  assert.match(events[0].message || '', /website booking request: Ali Raza, 4 guests/)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(alerts.length, 1)
})

test('a website sign-up becomes a member with the next member number', async () => {
  const { app, records, events } = setup()
  await serve(app, async call => {
    const sent = await call('/members', member)
    assert.equal(sent.status, 201)
    assert.deepEqual(sent.json, { status: 'received' })
  })
  const customers = records('pave-cafe', 'customers')
  assert.equal(customers.length, 2)
  const added = customers[0]
  assert.equal(added.values.memberId, 'MEM-1005')
  assert.equal(added.values.tier, 'Regular')
  assert.equal(added.values.points, '50')
  assert.equal(added.values.offers, 'Yes')
  assert.equal(added.values.address, 'Pavé Pizza')
  assert.equal(added.values.source, 'Website')
  assert.match(events[0].message || '', /New member from the website: Hina Ali \(MEM-1005\)/)
})

test('a phone number that is already a member is not registered twice, and nothing about the member is returned', async () => {
  const { app, records, events } = setup()
  await serve(app, async call => {
    // Same number as Sara's, written another way.
    const sent = await call('/members', { ...member, name: 'Someone Else', phone: '+92-300-1234567' })
    assert.equal(sent.status, 200)
    assert.deepEqual(sent.json, { status: 'already-registered' })
    const first = await call('/members', member)
    assert.equal(first.status, 201)
    const again = await call('/members', { ...member, phone: '03331112223' })
    assert.deepEqual(again.json, { status: 'already-registered' })
  })
  assert.equal(records('pave-cafe', 'customers').length, 2)
  assert.equal(events.length, 1)
})

test('junk is refused and nothing is saved', async () => {
  const { app, records, events } = setup({ deps: { perVisitor: 100 } })
  await serve(app, async call => {
    const refusals: [unknown, string?][] = [
      [{ ...booking, table: 'T1' }],
      [{ ...booking, name: 'x'.repeat(61) }, 'name'],
      [{ ...booking, name: ' ' }, 'name'],
      [{ ...booking, phone: 'call me' }, 'phone'],
      [{ ...booking, phone: '123' }, 'phone'],
      [{ ...booking, date: '2026-02-30' }, 'date'],
      [{ ...booking, date: '2025-01-01' }, 'date'],
      [{ ...booking, date: '2028-01-01' }, 'date'],
      [{ ...booking, time: '25:00' }, 'time'],
      [{ ...booking, guests: 0 }, 'guests'],
      [{ ...booking, guests: 500 }, 'guests'],
      [{ ...booking, note: 'y'.repeat(301) }, 'note'],
      [{ ...booking, branch: 'bonwei' }, 'branch'],
      [{ ...booking, branch: '../main' }, 'branch'],
      [{ ...booking, branch: 'closed' }, 'branch'],
      ['{not json'],
      ['x'.repeat(6000)],
      [[booking]],
    ]
    for (const [body, field] of refusals) {
      const sent = await call('/reservations', body)
      assert.equal(sent.status, 400, JSON.stringify(body).slice(0, 80))
      assert.equal(sent.json.status, 'invalid')
      if (field) assert.equal(sent.json.field, field)
    }
    const members: unknown[] = [
      { ...member, offers: 'yes' },
      { ...member, birthday: '2030-01-01' },
      { ...member, favourite: 'z'.repeat(201) },
      { ...member, memberId: 'MEM-1' },
      { ...member, tier: 'VIP Platinum' },
    ]
    for (const body of members) assert.equal((await call('/members', body)).status, 400)
  })
  assert.equal(records('pave-cafe', 'reservations').length, 0)
  assert.equal(records('pave-cafe', 'customers').length, 1)
  assert.equal(events.length, 0)
})

test('only the website address may call, with the shared key when one is set', async () => {
  const { app, records } = setup({ env: { WEBSITE_FORM_KEY: 'k'.repeat(32) } })
  await serve(app, async call => {
    assert.equal((await call('/reservations', booking, { Origin: 'https://evil.example', 'X-Website-Key': 'k'.repeat(32) })).status, 403)
    assert.equal((await call('/reservations', booking)).status, 403)
    assert.equal((await call('/reservations', booking, { 'X-Website-Key': 'wrong' })).status, 403)
    assert.equal((await call('/reservations', booking, { 'X-Website-Key': 'k'.repeat(32) })).status, 201)
  })
  assert.equal(records('pave-cafe', 'reservations').length, 1)
})

test('a call without an Origin is refused, the browser check (preflight) passes for the website only, and nothing can be read', async () => {
  const { app } = setup()
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}/api/public`
  try {
    const noOrigin = await fetch(base + '/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(booking) })
    assert.equal(noOrigin.status, 403)
    const preflight = await fetch(base + '/members', { method: 'OPTIONS', headers: { Origin: SITE, 'Access-Control-Request-Method': 'POST' } })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), SITE)
    const otherPreflight = await fetch(base + '/members', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } })
    assert.equal(otherPreflight.status, 403)
    assert.equal(otherPreflight.headers.get('access-control-allow-origin'), null)
    for (const path of ['/reservations', '/members', '/workspace']) {
      const read = await fetch(base + path, { headers: { Origin: SITE } })
      assert.ok(read.status === 405 || read.status === 404)
      assert.deepEqual(Object.keys(await read.json()), ['status'])
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())))
  }
})

test('one visitor flooding the form is stopped and the extra forms are not saved', async () => {
  const { app, records } = setup({ deps: { perVisitor: 3 } })
  await serve(app, async call => {
    const results = []
    for (let n = 0; n < 6; n++) results.push((await call('/reservations', booking, { 'X-Forwarded-For': '10.9.9.9' })).status)
    assert.deepEqual(results, [201, 201, 201, 429, 429, 429])
    // Another visitor can still book.
    assert.equal((await call('/reservations', booking, { 'X-Forwarded-For': '10.9.9.10' })).status, 201)
  })
  assert.equal(records('pave-cafe', 'reservations').length, 4)
})

test('many visitors together are capped as well', async () => {
  const { app, records } = setup({ deps: { perVisitor: 10, allVisitors: 4 } })
  await serve(app, async call => {
    const results = []
    for (let n = 0; n < 6; n++) results.push((await call('/reservations', booking)).status)
    assert.deepEqual(results, [201, 201, 201, 201, 429, 429])
  })
  assert.equal(records('pave-cafe', 'reservations').length, 4)
})

test('a branch that is not set up yet answers "unavailable" and saves nothing; switched off when no website address is set', async () => {
  const { app, events } = setup({ workspace: false })
  await serve(app, async call => {
    const sent = await call('/reservations', booking)
    assert.equal(sent.status, 503)
    assert.deepEqual(sent.json, { status: 'unavailable' })
  })
  assert.equal(events.length, 0)
  const off = setup({ env: { WEBSITE_ORIGINS: '' } })
  await serve(off.app, async call => {
    assert.equal((await call('/reservations', booking)).status, 403)
  })
})
