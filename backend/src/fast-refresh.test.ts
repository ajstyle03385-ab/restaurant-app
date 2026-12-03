import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { loadChanges, loadState, migrateOrderStore, stateVersion, withState, workspaceVersion } from './order-store.js'
import { advanceOrder, cancelOrder, createOrder, payOrder } from './order-service.js'
import { PHOTO_PATH, lightWorkspace, photoFile, restorePhotos } from './menu-photos.js'

const waiter = { id: 'waiter-1', name: 'Ali', role: 'waiter' }
const kitchen = { id: 'chef', name: 'Chef', role: 'kitchen' }
const cashier = { id: 'cashier', name: 'Sara', role: 'cashier' }
const order = (table: string) => ({ id: crypto.randomUUID(), mode: 'Dine-in', table, note: '', lines: [{ id: 1, name: 'Burger', price: 12.25, qty: 1 }] })
const one = { only: true, workspace: 'shared' } as const

function fresh() {
  const db = new DatabaseSync(':memory:')
  migrateOrderStore(db)
  return db
}

test('a screen that holds version N is sent only what was written after N', () => {
  const db = fresh()
  const first = order('01')
  const second = order('02')
  withState(db, { ...one, ids: [first.id] }, state => createOrder(state, first, waiter))
  withState(db, { ...one, ids: [second.id] }, state => createOrder(state, second, waiter))
  const held = stateVersion(db)
  assert.deepEqual(loadChanges(db, held).orders, [])

  // The kitchen moves one order on: only that order travels, not the other one.
  withState(db, { ...one, ids: [second.id] }, state => advanceOrder(state, second.id, { expected: 'New' }, kitchen))
  const changed = loadChanges(db, held)
  assert.deepEqual(changed.orders.map(o => [o.id, o.status]), [[second.id, 'Preparing']])
  assert.equal(changed.payments.length, 0)

  // A cancelled order leaves the orders and arrives as a cancellation, so the screen can drop it.
  const before = stateVersion(db)
  withState(db, { ...one, ids: [first.id] }, state => cancelOrder(state, first.id, { reason: 'guest left' }, waiter))
  const after = loadChanges(db, before)
  assert.deepEqual(after.orders, [])
  assert.deepEqual((after.cancelled || []).map(record => record.order.id), [first.id])

  // A payment written while reading only its own order is seen by the next "what changed".
  for (const expected of ['Preparing', 'Ready']) withState(db, { ...one, ids: [second.id] }, state => advanceOrder(state, second.id, { expected }, expected === 'Ready' ? waiter : kitchen))
  const beforePay = stateVersion(db)
  withState(db, { ...one, ids: [second.id] }, state => payOrder(state, second.id, { method: 'Cash', received: '100' }, cashier))
  assert.equal(loadChanges(db, beforePay).payments.length, 1)
  // Everything is still there for a screen that opens from nothing.
  assert.equal(loadState(db).state.orders.length, 1)
  assert.equal(loadState(db).state.payments.length, 1)
})

test('an order action reads the menu without rewriting it, and the menu version moves only when the menu does', () => {
  const db = fresh()
  const menu = { version: 1, records: { menu: [{ id: '1', archived: false, values: { name: 'Burger', price: '12.25' } }] } }
  withState(db, { only: true }, state => void (state.workspace = menu))
  const saved = workspaceVersion(db)
  assert.equal(saved, 1)
  const made = order('03')
  withState(db, { ...one, ids: [made.id] }, state => createOrder(state, made, waiter))
  assert.equal(workspaceVersion(db), saved)
  // The shared copy can not be changed by mistake: it is the same object for every request.
  assert.throws(() => withState(db, one, state => void ((state.workspace as { version: number }).version = 2)), TypeError)
  assert.deepEqual(loadState(db, { only: true }).state.workspace, menu)
})

test('dish photos travel as an address and come back as the saved photo', () => {
  const data = 'data:image/jpeg;base64,' + Buffer.from('a photo').toString('base64')
  const stored = { version: 1, records: { menu: [{ id: '7', archived: false, values: { name: 'Soup', price: '300', photo: data } }, { id: '8', archived: false, values: { name: 'Tea', price: '80', photo: '' } }] } }
  const light = lightWorkspace(stored)
  const address = light.records.menu[0].values.photo
  assert.ok(address.startsWith(PHOTO_PATH + '7?h='))
  assert.equal(light.records.menu[1].values.photo, '')
  assert.equal(stored.records.menu[0].values.photo, data, 'the saved workspace is not touched')

  // The owner changes the price on a screen that only ever saw the address: the photo is kept.
  const edited = { ...light, records: { menu: [{ ...light.records.menu[0], values: { ...light.records.menu[0].values, price: '350' } }, light.records.menu[1]] } }
  const back = restorePhotos(stored, edited)
  assert.equal(back.records.menu[0].values.photo, data)
  assert.equal(back.records.menu[0].values.price, '350')
  // A newly picked photo is kept as it is, and an address for a dish that no longer exists becomes "no photo".
  const fresh = 'data:image/png;base64,' + Buffer.from('new').toString('base64')
  assert.equal(restorePhotos(stored, { records: { menu: [{ id: '7', values: { photo: fresh } }] } }).records.menu[0].values.photo, fresh)
  assert.equal(restorePhotos(stored, { records: { menu: [{ id: '9', values: { photo: PHOTO_PATH + 'gone?h=1' } }] } }).records.menu[0].values.photo, '')

  assert.deepEqual(photoFile(stored, '7'), { type: 'image/jpeg', bytes: Buffer.from('a photo') })
  assert.equal(photoFile(stored, '8'), null)
  // Only real picture types are ever served back.
  assert.equal(photoFile({ records: { menu: [{ id: '1', values: { photo: 'data:image/svg+xml;base64,AAAA' } }] } }, '1'), null)
})
