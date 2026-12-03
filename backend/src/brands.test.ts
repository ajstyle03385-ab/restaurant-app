import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { brandConfigs, brandShares } from './brands.js'
import { addItemsToOrder, advanceOrder, createOrder, payOrder, refundPayment, ServiceError, type State } from './order-service.js'
import { brandTotals, currentShift, migrateOrderStore, withState } from './order-store.js'

const waiter = { id: 'waiter-1', name: 'Ali', role: 'waiter' }
const kitchen = { id: 'chef', name: 'Chef', role: 'kitchen' }
const cashier = { id: 'cashier', name: 'Sara', role: 'cashier' }
const owner = { id: 'owner', name: 'Owner', role: 'owner' }

const item = (id: number, name: string, price: number, brand?: string) => ({ id: String(id), archived: false, values: { name, category: 'Food', price: String(price), available: 'Available', ...(brand ? { brand } : {}) } })
/** Two restaurants on one floor: Bonwei (karahi, naan) and Pave Cafe (coffee). Naan was never given a restaurant. */
const workspace = () => ({
  version: 1,
  settings: { name: 'Food Court', brands: [{ id: 'bonwei', name: 'Bonwei' }, { id: 'pave', name: 'Pave Cafe' }] },
  records: { menu: [item(1, 'Karahi', 1800, 'bonwei'), item(2, 'Flat White', 650, 'pave'), item(3, 'Naan', 150), item(9, 'Special', 500)] },
})
const order = (lines: { id: number; name: string; price: number; qty: number }[]) => ({ id: crypto.randomUUID(), mode: 'Dine-in', table: '01', note: '', lines })

test('one restaurant, or none set up, means no brands at all', () => {
  assert.deepEqual(brandConfigs({ workspace: undefined }), [])
  assert.deepEqual(brandConfigs({ workspace: { settings: { brands: [{ id: 'a', name: 'Only one' }] } } }), [])
  assert.equal(brandConfigs({ workspace: workspace() }).length, 2)
  const state: State = { orders: [], payments: [] }
  const plain = createOrder(state, order([{ id: 1, name: 'Karahi', price: 1800, qty: 1 }]), waiter)
  assert.equal(plain.lines[0].brand, undefined)
})

test('every ordered dish is stamped with its restaurant; a dish without one goes to the first', () => {
  const state: State = { orders: [], payments: [], workspace: workspace() }
  const mixed = createOrder(
    state,
    order([
      { id: 1, name: 'Karahi', price: 1800, qty: 1 },
      { id: 2, name: 'Flat White', price: 650, qty: 2 },
      { id: 3, name: 'Naan', price: 150, qty: 2 },
    ]),
    waiter
  )
  assert.deepEqual(mixed.lines.map(line => line.brand), ['bonwei', 'pave', 'bonwei'])
  // Items added later are stamped too; more of an existing dish keeps its restaurant.
  addItemsToOrder(state, mixed.id, { lines: [{ id: 2, name: 'Flat White', price: 650, qty: 1 }, { id: 9, name: 'Special', price: 500, qty: 1 }] }, waiter)
  assert.deepEqual(mixed.lines.map(line => [line.name, line.qty, line.brand]), [['Karahi', 1, 'bonwei'], ['Flat White', 3, 'pave'], ['Naan', 2, 'bonwei'], ['Special', 1, 'bonwei']])
})

test('a shared bill is divided fairly and the parts add up to the bill exactly', () => {
  const lines = [
    { price: 1800, qty: 1, brand: 'bonwei' },
    { price: 650, qty: 2, brand: 'pave' },
    { price: 150, qty: 1, brand: 'bonwei' },
  ]
  const brands = [{ id: 'bonwei', name: 'Bonwei' }, { id: 'pave', name: 'Pave Cafe' }]
  // Subtotal 3,250.00; a discount and tax that do not divide evenly.
  const parts = brandShares(lines, brands, { discountCents: 32501, taxCents: 46801 })
  assert.deepEqual(parts.map(part => [part.name, part.subtotalCents]), [['Bonwei', 195000], ['Pave Cafe', 130000]])
  assert.equal(parts.reduce((sum, part) => sum + part.discountCents, 0), 32501)
  assert.equal(parts.reduce((sum, part) => sum + part.taxCents, 0), 46801)
  assert.equal(parts.reduce((sum, part) => sum + part.amountCents, 0), 325000 - 32501 + 46801)
  assert.deepEqual(brandShares([{ price: 100, qty: 1 }], brands, { discountCents: 0, taxCents: 0 }), [], 'no restaurant marked: no split')
})

test('one payment, one drawer, separate accounts: sales and refunds are counted per restaurant', () => {
  const db = new DatabaseSync(':memory:')
  migrateOrderStore(db)
  withState(db, {}, state => {
    state.workspace = workspace()
  })
  const data = order([
    { id: 1, name: 'Karahi', price: 1800, qty: 1 },
    { id: 2, name: 'Flat White', price: 650, qty: 2 },
  ])
  const run = <T>(work: (state: State) => T) => withState(db, { ids: [data.id] }, work)
  run(state => createOrder(state, data, waiter))
  run(state => advanceOrder(state, data.id, { expected: 'New' }, kitchen))
  run(state => advanceOrder(state, data.id, { expected: 'Preparing' }, kitchen))
  const payment = run(state => payOrder(state, data.id, { method: 'Cash', received: '4000', discountPercent: 10, taxes: [{ name: 'GST', kind: 'percent', value: 16 }] }, cashier))
  // 3,100 − 10% = 2,790 + 16% = 3,236.40
  assert.equal(payment.amountCents, 323640)
  assert.deepEqual(payment.brands!.map(part => [part.id, part.subtotalCents]), [['bonwei', 180000], ['pave', 130000]])
  assert.equal(payment.brands!.reduce((sum, part) => sum + part.amountCents, 0), 323640)

  // A refund on a shared bill must name the restaurant and can not exceed that restaurant's part.
  const pave = payment.brands!.find(part => part.id === 'pave')!
  assert.throws(() => run(state => refundPayment(state, data.id, { id: crypto.randomUUID(), amount: '100', reason: 'Cold coffee' }, owner, 999999)), (e: ServiceError) => e.status === 400)
  assert.throws(
    () => run(state => refundPayment(state, data.id, { id: crypto.randomUUID(), amount: String(pave.amountCents / 100 + 1), reason: 'Cold coffee', brand: 'pave' }, owner, 999999)),
    (e: ServiceError) => e.status === 409
  )
  run(state => refundPayment(state, data.id, { id: crypto.randomUUID(), amount: '650', reason: 'Cold coffee', brand: 'pave' }, owner, 999999))

  const totals = brandTotals(db, '')
  const bonwei = payment.brands!.find(part => part.id === 'bonwei')!
  assert.deepEqual(totals, [
    { id: 'bonwei', name: 'Bonwei', bills: 1, salesCents: bonwei.amountCents, refundsCents: 0, netCents: bonwei.amountCents },
    { id: 'pave', name: 'Pave Cafe', bills: 1, salesCents: pave.amountCents, refundsCents: 65000, netCents: pave.amountCents - 65000 },
  ])
  // The shift shows the same split next to the single cash drawer.
  const shift = currentShift(db)
  assert.equal(shift.salesCents.Cash, 323640)
  assert.equal(shift.expectedCashCents, 323640 - 65000)
  assert.deepEqual(shift.brands.map(row => [row.name, row.netCents]), [['Bonwei', bonwei.amountCents], ['Pave Cafe', pave.amountCents - 65000]])
})
