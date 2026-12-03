import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  addCashMovement,
  cashInHandCents,
  closeShift,
  currentShift,
  listCashMovements,
  listShifts,
  loadState,
  memberOrderHistory,
  migrateOrderStore,
  openOrderCount,
  periodTotals,
  stateVersion,
  withState,
} from './order-store.js'
import { advanceOrder, cancelOrder, cashMovement, createOrder, payOrder, refundPayment, ServiceError, type Order } from './order-service.js'
import { branchPath, createBranch, listBranches, migrateBranches, updateBranch, usableBranch, BranchError } from './branches.js'

const waiter = { id: 'waiter-1', name: 'Ali', role: 'waiter' }
const kitchen = { id: 'chef', name: 'Chef', role: 'kitchen' }
const cashier = { id: 'cashier', name: 'Sara', role: 'cashier' }
const owner = { id: 'owner', name: 'Owner', role: 'owner' }

const input = (table = '01') => ({
  id: crypto.randomUUID(),
  mode: 'Dine-in',
  table,
  note: '',
  lines: [{ id: 1, name: 'Burger', price: 12.25, qty: 2 }],
})

function fresh() {
  const db = new DatabaseSync(':memory:')
  migrateOrderStore(db)
  return db
}

/** Takes an order all the way to served and paid. */
function sell(db: DatabaseSync, method: 'Cash' | 'Card' = 'Cash', table = '01') {
  const data = input(table)
  withState(db, { ids: [data.id] }, state => createOrder(state, data, waiter))
  withState(db, { ids: [data.id] }, state => advanceOrder(state, data.id, { expected: 'New' }, kitchen))
  withState(db, { ids: [data.id] }, state => advanceOrder(state, data.id, { expected: 'Preparing' }, kitchen))
  withState(db, { ids: [data.id] }, state => payOrder(state, data.id, { method, received: method === 'Cash' ? '30' : '' }, cashier))
  withState(db, { ids: [data.id] }, state => advanceOrder(state, data.id, { expected: 'Ready' }, waiter))
  return data.id
}

test('each change writes only its own rows and raises the version', () => {
  const db = fresh()
  assert.equal(stateVersion(db), 0)
  const a = input('01')
  const b = input('02')
  withState(db, { ids: [a.id] }, state => createOrder(state, a, waiter))
  withState(db, { ids: [b.id] }, state => createOrder(state, b, waiter))
  assert.equal(stateVersion(db), 2)
  assert.equal(openOrderCount(db), 2)

  // Reading changes nothing.
  loadState(db)
  assert.equal(stateVersion(db), 2)

  // A refused action leaves no trace.
  assert.throws(() => withState(db, { ids: [a.id] }, state => payOrder(state, a.id, { method: 'Cash', received: '1' }, cashier)), ServiceError)
  assert.equal(stateVersion(db), 2)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM payments').get() as { n: number }).n, 0)

  withState(db, { ids: [a.id] }, state => advanceOrder(state, a.id, { expected: 'New' }, kitchen))
  const rows = db.prepare('SELECT id, data FROM orders').all() as { id: string; data: string }[]
  assert.equal((JSON.parse(rows.find(row => row.id === a.id)!.data) as Order).status, 'Preparing')
  assert.equal((JSON.parse(rows.find(row => row.id === b.id)!.data) as Order).status, 'New')
})

test('a served and paid order leaves the live list but stays in the records and can be found by id', () => {
  const db = fresh()
  const id = sell(db)
  assert.equal(openOrderCount(db), 0)
  // Pretend it happened last month.
  db.prepare("UPDATE orders SET created = '2026-01-05T10:00:00.000Z' WHERE id = ?").run(id)
  db.prepare("UPDATE payments SET created = '2026-01-05T10:20:00.000Z' WHERE order_id = ?").run(id)

  assert.equal(loadState(db).state.orders.length, 0, 'not in the everyday window any more')
  assert.equal(loadState(db, { since: '2026-01-01T00:00:00.000Z' }).state.orders.length, 1, 'found when asked by date')
  const named = loadState(db, { ids: [id] }).state
  assert.equal(named.orders.length, 1, 'found when named')
  assert.equal(named.payments.length, 1, 'with its payment')

  // So a refund still works weeks later.
  const refund = withState(db, { ids: [id] }, state => refundPayment(state, id, { id: crypto.randomUUID(), amount: '4.50', reason: 'Complaint' }, owner, cashInHandCents(db)))
  assert.equal(refund.amountCents, 450)
  assert.equal(loadState(db, { ids: [id] }).state.refunds!.length, 1)
})

test('a cancelled order moves to the cancelled records and a retried send does not bring it back', () => {
  const db = fresh()
  const data = input()
  withState(db, { ids: [data.id] }, state => createOrder(state, data, waiter))
  withState(db, { ids: [data.id] }, state => cancelOrder(state, data.id, { reason: 'Guest left' }, waiter))
  assert.equal(openOrderCount(db), 0)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM orders').get() as { n: number }).n, 0)
  assert.equal(loadState(db).state.cancelled!.length, 1)
  assert.throws(() => withState(db, { ids: [data.id] }, state => createOrder(state, data, waiter)), (e: ServiceError) => e.status === 409)
})

test('cash drawer adds up sales, refunds and movements; a shift close records the count and the difference', () => {
  const db = fresh()
  const first = sell(db, 'Cash') // 24.50 cash
  sell(db, 'Card', '02') // 24.50 card
  assert.equal(cashInHandCents(db), 2450)

  addCashMovement(db, cashMovement({ id: crypto.randomUUID(), type: 'add', amount: '100', reason: 'Opening cash' }, owner, cashInHandCents(db)))
  addCashMovement(db, cashMovement({ id: crypto.randomUUID(), type: 'remove', amount: '20', reason: 'Paid the gas bill' }, owner, cashInHandCents(db)))
  withState(db, { ids: [first] }, state => refundPayment(state, first, { id: crypto.randomUUID(), amount: '4.50', reason: 'Cold food' }, owner, cashInHandCents(db)))
  assert.equal(cashInHandCents(db), 2450 + 10000 - 2000 - 450)
  assert.equal(listCashMovements(db).length, 2, 'cash taken out is kept on record too')

  const running = currentShift(db)
  assert.deepEqual(running.salesCents, { Cash: 2450, Card: 2450, Online: 0 })
  assert.deepEqual(running.refundsCents, { Cash: 450, Card: 0, Online: 0 })
  assert.deepEqual([running.orders, running.cashAddedCents, running.cashRemovedCents, running.expectedCashCents], [2, 10000, 2000, 10000])

  const id = crypto.randomUUID()
  assert.throws(() => closeShift(db, { id, counted: '99.50' }, waiter), (e: ServiceError) => e.status === 403)
  assert.throws(() => closeShift(db, { id, counted: 'abc' }, cashier), ServiceError)
  const shift = closeShift(db, { id, counted: '99.50', note: 'Night shift' }, cashier)
  assert.deepEqual([shift.expectedCashCents, shift.countedCashCents, shift.differenceCents, shift.closedBy], [10000, 9950, -50, 'Sara'])
  // Closing the same shift again changes nothing.
  assert.deepEqual(closeShift(db, { id, counted: '500' }, cashier), shift)
  assert.equal(listShifts(db).length, 1)

  // The drawer now continues from what was counted, and the next shift starts empty.
  assert.equal(cashInHandCents(db), 9950)
  const next = currentShift(db)
  assert.deepEqual([next.orders, next.salesCents.Cash, next.cashAddedCents, next.cashRemovedCents, next.expectedCashCents], [0, 0, 0, 0, 9950])
  sell(db, 'Cash', '03')
  assert.equal(currentShift(db).salesCents.Cash, 2450)
  assert.equal(periodTotals(db, '').orders, 3, 'all time still has every bill')
})

test('the first storage format is moved into the tables once, nothing lost', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE service_state (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
  const order = { id: crypto.randomUUID(), created: new Date().toISOString(), mode: 'Dine-in', table: '04', note: '', lines: [{ id: 1, name: 'Tea', price: 100, qty: 1 }], total: 100, status: 'New', waiterId: 'w', waiterName: 'Ali' }
  const paidOrder = { ...order, id: crypto.randomUUID(), status: 'Completed', paidAt: '2026-01-01T00:00:00.000Z' }
  const old = {
    orders: [order, paidOrder],
    payments: [{ id: 'p1', orderId: paidOrder.id, method: 'Cash', amountCents: 10000, tenderedCents: 10000, changeCents: 0, reference: 'DEMO-1', created: '2026-01-01T00:00:00.000Z', source: 'demo', order: paidOrder, cashier: 'Sara' }],
    workspace: { version: 1, settings: { name: 'Old Cafe' }, records: {} },
    cash: [{ id: 'c1', type: 'add', amountCents: 5000, reason: 'Opening cash', note: '', by: 'Owner', byRole: 'owner', at: '2026-01-01T00:00:00.000Z' }],
    cashRemovedCents: 3000,
  }
  db.prepare('INSERT INTO service_state VALUES (1, ?)').run(JSON.stringify(old))
  migrateOrderStore(db)
  migrateOrderStore(db) // a second start imports nothing again

  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM orders').get() as { n: number }).n, 2)
  assert.equal(openOrderCount(db), 1)
  assert.equal(cashInHandCents(db), 10000 + 5000 - 3000, 'the old running total of removed cash still counts')
  assert.equal((loadState(db).state.workspace as { settings: { name: string } }).settings.name, 'Old Cafe')
})

test('branches: ids are safe folder names, each branch has its own files, closed branches are not worked in', () => {
  const db = new DatabaseSync(':memory:')
  migrateBranches(db)
  assert.deepEqual(listBranches(db).map(branch => branch.id), ['main'])
  assert.throws(() => createBranch(db, { role: 'manager' }, { name: 'Pave Cafe' }), (e: BranchError) => e.status === 403)
  const pave = createBranch(db, owner, { name: 'Pave Café' })
  assert.equal(pave.id, 'pave-cafe')
  assert.throws(() => createBranch(db, owner, { name: 'pave café' }), (e: BranchError) => e.status === 409)
  assert.equal(createBranch(db, owner, { name: 'Main' }).id, 'branch', 'the id "main" is never given twice')

  const before = process.env.ORDER_DATABASE_PATH
  process.env.ORDER_DATABASE_PATH = '/srv/data/orders.sqlite'
  try {
    assert.match(branchPath('main', 'ORDER_DATABASE_PATH', 'orders.sqlite'), /[\\/]srv[\\/]data[\\/]orders\.sqlite$/)
    assert.match(branchPath('pave-cafe', 'ORDER_DATABASE_PATH', 'orders.sqlite'), /[\\/]srv[\\/]data[\\/]branches[\\/]pave-cafe[\\/]orders\.sqlite$/)
    assert.throws(() => branchPath('../etc', 'ORDER_DATABASE_PATH', 'orders.sqlite'), BranchError)
  } finally {
    if (before === undefined) delete process.env.ORDER_DATABASE_PATH
    else process.env.ORDER_DATABASE_PATH = before
  }

  assert.equal(usableBranch(db, 'pave-cafe'), 'pave-cafe')
  assert.equal(usableBranch(db, 'nowhere'), 'main')
  assert.throws(() => updateBranch(db, owner, 'main', { active: false }), (e: BranchError) => e.status === 400)
  updateBranch(db, owner, 'pave-cafe', { active: false })
  assert.equal(usableBranch(db, 'pave-cafe'), 'main', 'a closed branch falls back to the first one')
  assert.equal(updateBranch(db, owner, 'pave-cafe', { name: 'Pave Cafe', active: true }).name, 'Pave Cafe')
})

test('two branches never see each other\'s orders or money', () => {
  const bonwei = fresh()
  const pave = fresh()
  sell(bonwei, 'Cash')
  sell(bonwei, 'Card', '02')
  sell(pave, 'Cash', '07')
  assert.equal(periodTotals(bonwei, '').orders, 2)
  assert.equal(periodTotals(pave, '').orders, 1)
  assert.equal(cashInHandCents(bonwei), 2450)
  assert.equal(cashInHandCents(pave), 2450)
  assert.equal(loadState(pave, { since: '' }).state.orders[0].table, '07')
})

test("a member's orders are found however old: by Member ID, or by phone or name before they were linked", () => {
  const db = fresh()
  const place = (extra: Record<string, string>, dish: string, created: string) => {
    const data = { ...input(), ...extra, lines: [{ id: 1, name: dish, price: 5, qty: 1 }] }
    withState(db, { ids: [data.id] }, state => createOrder(state, data, waiter))
    db.prepare('UPDATE orders SET created = ? WHERE id = ?').run(created, data.id)
    return data.id
  }
  const old = place({ customerId: 'MEM-1001', customerName: 'Ahmed Khan' }, 'Karahi', '2026-01-05T10:00:00.000Z')
  const recent = place({ customerId: 'MEM-1001', customerName: 'Ahmed Khan' }, 'Biryani', '2026-11-20T10:00:00.000Z')
  const byPhone = place({ customerName: 'Walk-in', customerPhone: '0300 1234567' }, 'Tea', '2026-03-01T10:00:00.000Z')
  place({ customerId: 'MEM-1002', customerName: 'Ahmed Khan' }, 'Burger', '2026-11-21T10:00:00.000Z')
  place({ customerName: 'Sara Ali' }, 'Pasta', '2026-11-22T10:00:00.000Z')

  assert.equal(loadState(db).state.orders.length, 5, 'still open, so all in the live list')
  const found = memberOrderHistory(db, { memberId: 'MEM-1001', phone: '+92 300 1234567', name: 'Ahmed Khan' })
  assert.deepEqual(found.map(order => order.id), [recent, byPhone, old], 'newest first; the other Ahmed Khan (MEM-1002) is not his')
  assert.deepEqual(memberOrderHistory(db, { memberId: 'MEM-1001' }, 1).map(order => order.id), [recent])
  assert.equal(memberOrderHistory(db, { memberId: 'MEM-9999', name: 'Sara Ali' }).length, 1, 'matched by name')
})
