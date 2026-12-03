import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { loadChanges, loadState, migrateOrderStore, stateVersion, withState } from './order-store.js'
import { ServiceError, addItemsToOrder, createOrder, markBillPrinted, payOrder } from './order-service.js'

const waiter = { id: 'waiter-1', name: 'Ali', role: 'waiter' }
const cashier = { id: 'cashier', name: 'Sara', role: 'cashier' }
const kitchen = { id: 'chef', name: 'Chef', role: 'kitchen' }
const one = { only: true, workspace: 'shared' } as const

test('a printed bill is remembered as out with the waiter until dishes are added or it is paid', () => {
  const db = new DatabaseSync(':memory:')
  migrateOrderStore(db)
  const made = { id: crypto.randomUUID(), mode: 'Dine-in', table: '05', note: '', lines: [{ id: 1, name: 'Burger', price: 12.25, qty: 1 }] }
  const act = <T>(work: Parameters<typeof withState<T>>[2]) => withState(db, { ...one, ids: [made.id] }, work)
  act(state => createOrder(state, made, waiter))

  // Only the counter (or a manager/owner) prints bills.
  assert.throws(() => act(state => markBillPrinted(state, made.id, waiter)), ServiceError)
  assert.throws(() => act(state => markBillPrinted(state, made.id, kitchen)), ServiceError)

  const before = stateVersion(db)
  const printed = act(state => markBillPrinted(state, made.id, cashier))
  assert.ok(printed.billPrintedAt)
  // It is saved, and travels to the other screens as a change to that one order.
  assert.equal(loadState(db).state.orders[0].billPrintedAt, printed.billPrintedAt)
  assert.deepEqual(loadChanges(db, before).orders.map(o => o.id), [made.id])

  // More dishes: the printed bill is out of date, so nothing is awaited until it is printed again.
  act(state => addItemsToOrder(state, made.id, { lines: [{ id: 2, name: 'Tea', price: 2, qty: 1 }] }, waiter, [], []))
  assert.equal(loadState(db).state.orders[0].billPrintedAt, undefined)

  act(state => markBillPrinted(state, made.id, cashier))
  act(state => payOrder(state, made.id, { method: 'Cash', received: '100' }, cashier))
  // A paid bill cannot be put back "out".
  assert.throws(() => act(state => markBillPrinted(state, made.id, cashier)), (error: unknown) => error instanceof ServiceError && error.status === 409)
})
