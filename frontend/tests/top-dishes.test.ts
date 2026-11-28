import test from 'node:test'
import assert from 'node:assert/strict'
import type { Order } from '../src/admin/model.ts'
import { dishSales, periodStart, rankDishes } from '../src/admin/top-dishes.ts'

const order = (created: string, lines: [string, number, number][]): Order => ({
  id: created + lines.length,
  created,
  mode: 'Dine-in',
  table: '01',
  note: '',
  lines: lines.map(([name, qty, price], index) => ({ id: index + 1, name, qty, price })),
  total: lines.reduce((sum, [, qty, price]) => sum + qty * price, 0),
  status: 'Completed',
})
const menu = [
  { name: 'Burger', category: 'Burgers' },
  { name: 'Fries', category: 'Sides' },
  { name: 'Salmon', category: 'Entrees' },
  { name: 'Soup', category: 'Starters' },
]
const orders = [
  order('2026-11-28T10:00:00.000Z', [['Burger', 2, 1000], ['Fries', 3, 400]]),
  order('2026-11-27T10:00:00.000Z', [['Burger', 1, 1000], ['Salmon', 1, 3200]]),
  order('2026-11-01T10:00:00.000Z', [['Fries', 10, 400]]),
]
const day = (created: string) => created.slice(0, 10)

test('period start counts back from today and all time has no start', () => {
  assert.equal(periodStart('today', '2026-11-28'), '2026-11-28')
  assert.equal(periodStart('7d', '2026-11-28'), '2026-11-22')
  assert.equal(periodStart('30d', '2026-12-01'), '2026-11-02')
  assert.equal(periodStart('all', '2026-11-28'), null)
})

test('plates, sales, orders and share are counted per dish inside the period only', () => {
  const week = dishSales(orders, menu, '2026-11-22', day)
  assert.equal(week.orderCount, 2)
  assert.equal(week.totalQty, 7)
  assert.equal(week.totalRevenue, 3 * 1000 + 3 * 400 + 3200)
  const burger = week.rows.find(row => row.name === 'Burger')!
  assert.deepEqual({ qty: burger.qty, revenue: burger.revenue, orders: burger.orders, category: burger.category }, { qty: 3, revenue: 3000, orders: 2, category: 'Burgers' })
  assert.equal(burger.share, 43)
  // The old 10 fries are outside the week.
  assert.equal(week.rows.find(row => row.name === 'Fries')!.qty, 3)
  assert.deepEqual(week.unsold.map(item => item.name), ['Soup'])
})

test('most ordered and highest sales can give a different winner', () => {
  const all = dishSales(orders, menu, null, day)
  assert.deepEqual(rankDishes(all.rows, 'qty').map(row => row.name), ['Fries', 'Burger', 'Salmon'])
  assert.deepEqual(rankDishes(all.rows, 'revenue').map(row => row.name), ['Fries', 'Salmon', 'Burger'])
  const week = dishSales(orders, menu, '2026-11-22', day)
  assert.equal(rankDishes(week.rows, 'qty')[0].name, 'Burger')
  assert.equal(rankDishes(week.rows, 'revenue')[0].name, 'Salmon')
})

test('a period with no orders is empty and lists the whole menu as not ordered', () => {
  const none = dishSales(orders, menu, '2026-12-05', day)
  assert.equal(none.rows.length, 0)
  assert.equal(none.totalQty, 0)
  assert.equal(none.unsold.length, 4)
})
