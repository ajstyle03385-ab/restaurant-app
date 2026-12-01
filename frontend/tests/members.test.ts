import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memberOrders, mergeOrders, usualDishes } from '../src/admin/members.ts'
import type { Entry, Order } from '../src/admin/model.ts'

const member = (memberId: string, name: string, phone: string): Entry => ({
  id: 'cust-' + memberId,
  archived: false,
  values: { memberId, name, phone, tier: 'Gold' },
})
const order = (id: string, created: string, extra: Partial<Order>): Order => ({
  id,
  created,
  mode: 'Takeaway',
  table: '',
  note: '',
  lines: [{ id: 1, name: 'Classic Cheeseburger', price: 1250, qty: 1 }],
  total: 1250,
  status: 'Completed',
  ...extra,
})

test('a member gets every order saved under their Member ID, newest first', () => {
  const ali = member('MEM-1004', 'Ali Raza', '03001234567')
  const orders = [
    order('a', '2026-11-01T10:00:00.000Z', { customerId: 'MEM-1004', customerName: 'Ali Raza' }),
    order('b', '2026-11-20T10:00:00.000Z', { customerId: 'MEM-1004', customerName: 'Ali Raza' }),
    order('c', '2026-11-10T10:00:00.000Z', { customerId: 'MEM-1004', customerName: 'Ali Raza' }),
    order('d', '2026-11-25T10:00:00.000Z', {}),
  ]
  assert.deepEqual(memberOrders(orders, ali).map(o => o.id), ['b', 'c', 'a'])
})

test('two members with the same name do not share order history', () => {
  const first = member('MEM-1004', 'Ali Raza', '03001234567')
  const second = member('MEM-1005', 'Ali Raza', '03217654321')
  const orders = [
    order('a', '2026-11-01T10:00:00.000Z', { customerId: 'MEM-1004', customerName: 'Ali Raza', customerPhone: '03001234567' }),
    order('b', '2026-11-02T10:00:00.000Z', { customerId: 'MEM-1005', customerName: 'Ali Raza', customerPhone: '03217654321' }),
  ]
  assert.deepEqual(memberOrders(orders, first).map(o => o.id), ['a'])
  assert.deepEqual(memberOrders(orders, second).map(o => o.id), ['b'])
})

test('orders taken without a Member ID are matched by phone (any format) or name', () => {
  const sara = member('MEM-1002', 'Sara Ali', '+92 321 9876543')
  const orders = [
    order('phone', '2026-11-03T10:00:00.000Z', { customerName: 'Sara', customerPhone: '03219876543' }),
    order('name', '2026-11-04T10:00:00.000Z', { customerName: ' sara ali ' }),
    order('other', '2026-11-05T10:00:00.000Z', { customerName: 'Usman Tariq', customerPhone: '03335551122' }),
  ]
  assert.deepEqual(memberOrders(orders, sara).map(o => o.id), ['name', 'phone'])
})

test('what a member usually eats is counted over all their orders, and a new order updates it', () => {
  const line = (id: number, name: string, qty: number) => ({ id, name, price: 500, qty })
  const older = [
    order('a', '2026-01-05T10:00:00.000Z', { lines: [line(1, 'Karahi', 1), line(2, 'Naan', 2)] }),
    order('b', '2026-03-05T10:00:00.000Z', { lines: [line(1, 'Karahi', 1), line(3, 'Tea', 1)] }),
  ]
  const screen = [order('c', '2026-12-01T10:00:00.000Z', { lines: [line(4, 'Biryani', 1), line(3, 'tea ', 1)] })]
  const all = mergeOrders(screen, older)
  assert.deepEqual(all.map(o => o.id), ['c', 'b', 'a'], 'newest first, from both lists')
  assert.deepEqual(usualDishes(all), [
    { name: 'tea', qty: 2, times: 2 },
    { name: 'Karahi', qty: 2, times: 2 },
    { name: 'Naan', qty: 2, times: 1 },
    { name: 'Biryani', qty: 1, times: 1 },
  ], 'most first; on a tie the one had most recently; spelt as on the latest order')
  assert.equal(usualDishes(all, 2).length, 2)
  assert.deepEqual(usualDishes([]), [])

  // The screen's copy of an order wins over the server's older copy of the same order.
  const updated = order('b', '2026-03-05T10:00:00.000Z', { lines: [line(1, 'Karahi', 3)] })
  assert.equal(mergeOrders([updated], older).find(o => o.id === 'b')!.lines[0].qty, 3)
})
