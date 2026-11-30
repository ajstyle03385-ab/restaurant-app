import test from 'node:test'
import assert from 'node:assert/strict'
import type { CancelledOrder, Order } from '../src/admin/model.ts'
import type { Payment, Refund } from '../src/admin/payments.ts'
import { waiterPerformance } from '../src/admin/waiter-performance.ts'

const day = (iso: string) => iso.slice(0, 10)
let n = 0
function order(waiter: [string, string] | null, created: string, total: number, extra: Partial<Order> = {}): Order {
  return {
    id: 'o' + ++n,
    created,
    mode: 'Dine-in',
    table: '01',
    note: '',
    lines: [{ id: 1, name: 'Dish', price: total / 2, qty: 2 }],
    total,
    status: 'Completed',
    ...(waiter ? { waiterId: waiter[0], waiterName: waiter[1] } : {}),
    ...extra,
  }
}
const pay = (o: Order, amountCents: number): Payment => ({ id: 'p-' + o.id, orderId: o.id, method: 'Cash', amountCents, tenderedCents: amountCents, changeCents: 0, reference: 'R', created: o.created, source: 'counter', order: o, cashier: 'Sara' })

const ali: [string, string] = ['w1', 'Ali']
const bilal: [string, string] = ['w2', 'Bilal']

test('waiters are ranked by what their tables paid, with serving speed and cancelled orders', () => {
  const fast = order(ali, '2026-11-30T10:00:00.000Z', 2000, { guests: 2, readyAt: '2026-11-30T10:20:00.000Z', servedAt: '2026-11-30T10:22:00.000Z' })
  const slow = order(ali, '2026-11-30T12:00:00.000Z', 1000, { guests: 3, readyAt: '2026-11-30T12:10:00.000Z', servedAt: '2026-11-30T12:18:00.000Z' })
  const unpaid = order(ali, '2026-11-30T13:00:00.000Z', 500, { status: 'Ready' })
  const other = order(bilal, '2026-11-30T11:00:00.000Z', 4000, { guests: 4 })
  const old = order(bilal, '2026-11-01T11:00:00.000Z', 9000)
  const counter = order(null, '2026-11-30T14:00:00.000Z', 300)
  const payments = [pay(fast, 232000), pay(slow, 100000), pay(other, 400000), pay(old, 900000), pay(counter, 30000)]
  const refunds: Refund[] = [{ id: 'r1', paymentId: 'p-' + other.id, orderId: other.id, method: 'Cash', amountCents: 100000, reason: 'Cold', by: 'Owner', byRole: 'owner', created: '2026-11-30T15:00:00.000Z' }]
  const cancelled: CancelledOrder[] = [{ order: order(bilal, '2026-11-30T09:00:00.000Z', 1500, { status: 'Preparing' }), reason: 'Guest left', cancelledAt: '2026-11-30T09:10:00.000Z', by: 'Bilal', byRole: 'waiter', stage: 'Preparing' }]

  const today = waiterPerformance({ orders: [fast, slow, unpaid, other, old, counter], payments, refunds, cancelled }, '2026-11-30', day)
  assert.deepEqual(today.rows.map(row => row.name), ['Ali', 'Bilal', 'Counter / POS'])
  const [a, b, c] = today.rows
  assert.deepEqual(
    { orders: a.orders, guests: a.guests, items: a.items, sales: a.salesCents, average: a.averageBillCents, unpaid: a.unpaidCents, serve: a.averageServeMinutes, slow: a.slowServes, cancelled: a.cancelled },
    { orders: 3, guests: 5, items: 6, sales: 332000, average: 166000, unpaid: 50000, serve: 5, slow: 1, cancelled: 0 }
  )
  // Bilal: the refund comes off his sales, the cancelled order is his, last month's order is outside today.
  assert.deepEqual({ orders: b.orders, sales: b.salesCents, serve: b.averageServeMinutes, cancelled: b.cancelled, cancelledCents: b.cancelledCents }, { orders: 1, sales: 300000, serve: null, cancelled: 1, cancelledCents: 150000 })
  assert.equal(c.salesCents, 30000)
  assert.equal(today.totalSalesCents, 662000)
  assert.equal(a.share + b.share + c.share, 100)

  // All loaded history brings Bilal's old order back and puts him first.
  const all = waiterPerformance({ orders: [fast, slow, unpaid, other, old, counter], payments, refunds, cancelled }, null, day)
  assert.equal(all.rows[0].name, 'Bilal')
  assert.equal(all.rows[0].orders, 2)
})

test('no orders gives an empty report', () => {
  assert.deepEqual(waiterPerformance({ orders: [], payments: [], refunds: [], cancelled: [] }, null, day), { rows: [], totalSalesCents: 0 })
})
