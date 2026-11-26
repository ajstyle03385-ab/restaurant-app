import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memberOrders } from '../src/admin/members.ts'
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
