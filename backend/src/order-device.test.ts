import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOrder, type State } from './order-service.js'

test('an order remembers who sent it, their role and the device it came from', () => {
  const state: State = { orders: [], payments: [] }
  const data = { id: crypto.randomUUID(), mode: 'Dine-in', table: '04', note: '', lines: [{ id: 1, name: 'Karahi', price: 1800, qty: 1 }], device: '  Tablet 3  ' }
  const order = createOrder(state, data, { id: 'w1', name: 'Ali', role: 'waiter' })
  assert.deepEqual([order.waiterName, order.waiterRole, order.device], ['Ali', 'waiter', 'Tablet 3'])
  // A resend of the same order from the same tablet is still the same order.
  createOrder(state, data, { id: 'w1', name: 'Ali', role: 'waiter' })
  assert.equal(state.orders.length, 1)
  // An order from a device that sends no name is accepted and simply has none.
  const plain = createOrder(state, { ...data, id: crypto.randomUUID(), device: undefined }, { id: 'c1', name: 'Sara', role: 'cashier' })
  assert.deepEqual([plain.waiterRole, plain.device], ['cashier', undefined])
})
