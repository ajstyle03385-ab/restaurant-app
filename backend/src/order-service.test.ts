import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createOrder,
  advanceOrder,
  toggleOrderItemReady,
  callWaiterForItem,
  cancelOrder,
  requestOrderBill,
  addItemsToOrder,
  payOrder,
  ServiceError,
  type State,
} from './order-service.js'

const waiter = { id: 'waiter-1', name: 'Ali', role: 'waiter' }
const kitchen = { id: 'chef', name: 'Chef', role: 'kitchen' }
const cashier = { id: 'cashier', name: 'Cashier', role: 'cashier' }

const input = () => ({
  id: crypto.randomUUID(),
  mode: 'Dine-in',
  table: '01',
  note: 'No onions',
  lines: [{ id: 1, name: 'Burger', price: 12.25, qty: 2 }],
  total: 0,
  status: 'Completed',
})

test('tablet to kitchen to ready, served and cashier payment uses authoritative total', () => {
  const state: State = { orders: [], payments: [] }
  const data = input()
  const order = createOrder(state, data, waiter)
  assert.equal(order.status, 'New')
  assert.equal(order.total, 24.5)
  assert.equal(order.waiterId, waiter.id)
  createOrder(state, data, waiter)
  assert.equal(state.orders.length, 1)
  assert.throws(() => advanceOrder(state, order.id, { expected: 'New' }, waiter), ServiceError)
  advanceOrder(state, order.id, { expected: 'New' }, kitchen)
  assert.throws(() => advanceOrder(state, order.id, { expected: 'New' }, kitchen), ServiceError)
  advanceOrder(state, order.id, { expected: 'Preparing' }, kitchen)
  assert.ok(order.readyAt)
  assert.throws(() => advanceOrder(state, order.id, { expected: 'Ready' }, { ...waiter, id: 'other' }), ServiceError)
  assert.throws(() => payOrder(state, order.id, { method: 'Cash', received: '2' }, cashier), ServiceError)
  const receipt = payOrder(state, order.id, { method: 'Cash', received: '30' }, cashier)
  assert.equal(receipt.changeCents, 550)
  assert.equal(order.status, 'Ready')
  assert.throws(() => payOrder(state, order.id, { method: 'Cash', received: '30' }, cashier), ServiceError)
  advanceOrder(state, order.id, { expected: 'Ready' }, waiter)
  assert.ok(order.servedAt)
  assert.equal(order.status, 'Completed')
  assert.equal(receipt.order.status, 'Ready')
})

test('a bill can be paid and printed before the kitchen is done, and the kitchen carries on', () => {
  const state: State = { orders: [], payments: [] }
  const takeaway = createOrder(state, { ...input(), mode: 'Takeaway', table: '' }, waiter)
  const receipt = payOrder(state, takeaway.id, { method: 'Cash', received: '30' }, cashier)
  assert.equal(receipt.amountCents, 2450)
  assert.equal(takeaway.status, 'New')
  advanceOrder(state, takeaway.id, { expected: 'New' }, kitchen)
  advanceOrder(state, takeaway.id, { expected: 'Preparing' }, kitchen)
  assert.equal(takeaway.status, 'Ready')
  assert.throws(() => addItemsToOrder(state, takeaway.id, { lines: [{ id: 1, name: 'Burger', price: 12.25, qty: 1 }] }, waiter), ServiceError)

  const table = createOrder(state, input(), waiter)
  requestOrderBill(state, table.id, { requested: true }, waiter)
  assert.equal(table.billRequested, true)
  payOrder(state, table.id, { method: 'Card', received: '' }, cashier)
  assert.equal(table.status, 'New')
  assert.equal(table.billRequested, false)
})

test('kitchen rings the bell for one finished dish so the waiter takes it now', () => {
  const state: State = { orders: [], payments: [] }
  const order = createOrder(
    state,
    { ...input(), lines: [{ id: 1, name: 'Burger', price: 10, qty: 1, priority: true }, { id: 2, name: 'Fries', price: 4, qty: 1 }] },
    waiter
  )
  // Not before the ticket is started, not by a waiter, not for a dish that is not on the order.
  assert.throws(() => callWaiterForItem(state, order.id, { lineId: 1 }, kitchen), (e: ServiceError) => e.status === 409)
  advanceOrder(state, order.id, { expected: 'New' }, kitchen)
  assert.throws(() => callWaiterForItem(state, order.id, { lineId: 1 }, waiter), (e: ServiceError) => e.status === 403)
  assert.throws(() => callWaiterForItem(state, order.id, { lineId: 9 }, kitchen), (e: ServiceError) => e.status === 400)

  // Ringing ticks the dish as done and records the call; the rest of the order keeps cooking.
  const { line } = callWaiterForItem(state, order.id, { lineId: 1 }, kitchen)
  assert.equal(line.name, 'Burger')
  assert.deepEqual(order.readyItems, [1])
  assert.ok(order.calls?.['1'])
  assert.equal(order.status, 'Preparing')

  // Un-ticking the dish withdraws the call.
  toggleOrderItemReady(state, order.id, { lineId: 1 }, kitchen)
  assert.deepEqual(order.readyItems, [])
  assert.equal(order.calls?.['1'], undefined)

  // A served order can not be rung for.
  advanceOrder(state, order.id, { expected: 'Preparing' }, kitchen)
  advanceOrder(state, order.id, { expected: 'Ready' }, waiter)
  assert.throws(() => callWaiterForItem(state, order.id, { lineId: 1 }, kitchen), (e: ServiceError) => e.status === 409)
})

test('a waiter cancels an order with a reason: it leaves the live orders and is kept on record', () => {
  const state: State = { orders: [], payments: [] }
  const data = input()
  const order = createOrder(state, data, waiter)
  advanceOrder(state, order.id, { expected: 'New' }, kitchen)

  // A reason is required; kitchen and cashier can not cancel; another waiter can not cancel this order.
  assert.throws(() => cancelOrder(state, order.id, { reason: ' ' }, waiter), (e: ServiceError) => e.status === 400)
  assert.throws(() => cancelOrder(state, order.id, { reason: 'Guest left' }, kitchen), (e: ServiceError) => e.status === 403)
  assert.throws(() => cancelOrder(state, order.id, { reason: 'Guest left' }, cashier), (e: ServiceError) => e.status === 403)
  assert.throws(() => cancelOrder(state, order.id, { reason: 'Guest left' }, { ...waiter, id: 'other' }), (e: ServiceError) => e.status === 403)

  const record = cancelOrder(state, order.id, { reason: '  Guest left  ' }, waiter)
  assert.equal(state.orders.length, 0)
  assert.equal(state.cancelled?.length, 1)
  assert.deepEqual(
    { reason: record.reason, by: record.by, byRole: record.byRole, stage: record.stage, total: record.order.total },
    { reason: 'Guest left', by: 'Ali', byRole: 'waiter', stage: 'Preparing', total: 24.5 }
  )
  assert.ok(record.cancelledAt)

  // It can not be cancelled twice, cooked, paid, or brought back by a retried send from the tablet.
  assert.throws(() => cancelOrder(state, order.id, { reason: 'Again' }, waiter), (e: ServiceError) => e.status === 404)
  assert.throws(() => advanceOrder(state, order.id, { expected: 'Preparing' }, kitchen), ServiceError)
  assert.throws(() => payOrder(state, order.id, { method: 'Cash', received: '30' }, cashier), ServiceError)
  assert.throws(() => createOrder(state, data, waiter), (e: ServiceError) => e.status === 409)
})

test('served orders are cancelled by the manager only, and paid orders by nobody', () => {
  const state: State = { orders: [], payments: [] }
  const manager = { id: 'boss', name: 'Bilal', role: 'manager' }
  const served = createOrder(state, input(), waiter)
  advanceOrder(state, served.id, { expected: 'New' }, kitchen)
  advanceOrder(state, served.id, { expected: 'Preparing' }, kitchen)
  advanceOrder(state, served.id, { expected: 'Ready' }, waiter)
  assert.throws(() => cancelOrder(state, served.id, { reason: 'Wrong table' }, waiter), (e: ServiceError) => e.status === 403)
  assert.equal(cancelOrder(state, served.id, { reason: 'Wrong table' }, manager).stage, 'Completed')

  const paid = createOrder(state, input(), waiter)
  advanceOrder(state, paid.id, { expected: 'New' }, kitchen)
  advanceOrder(state, paid.id, { expected: 'Preparing' }, kitchen)
  payOrder(state, paid.id, { method: 'Cash', received: '30' }, cashier)
  assert.throws(() => cancelOrder(state, paid.id, { reason: 'Refund' }, manager), (e: ServiceError) => e.status === 409)
  assert.equal(state.orders.length, 1)
  assert.equal(state.cancelled?.length, 1)
})

test('kitchen item checklist, running table items, waiter bill request, and discount/tax billing', () => {
  const state: State = { orders: [], payments: [] }
  const order = createOrder(
    state,
    {
      ...input(),
      priority: 'Rush',
      guests: 4,
    },
    waiter
  )
  assert.equal(order.priority, 'Rush')
  assert.equal(order.guests, 4)

  // Kitchen starts preparing and checks off item 1
  advanceOrder(state, order.id, { expected: 'New' }, kitchen)
  assert.ok(order.preparingAt)
  toggleOrderItemReady(state, order.id, { lineId: 1 }, kitchen)
  assert.deepEqual(order.readyItems, [1])

  // Waiter appends an extra drink to the running table order
  addItemsToOrder(
    state,
    order.id,
    { lines: [{ id: 2, name: 'Lemonade', price: 4.5, qty: 2 }], note: 'Extra ice' },
    waiter
  )
  assert.equal(order.lines.length, 2)
  assert.equal(order.total, 33.5)

  // Kitchen marks order Ready, Waiter serves and requests bill for Cashier
  advanceOrder(state, order.id, { expected: 'Preparing' }, kitchen)
  advanceOrder(state, order.id, { expected: 'Ready' }, waiter)
  requestOrderBill(state, order.id, { requested: true }, waiter)
  assert.equal(order.billRequested, true)

  // Cashier applies 10% discount and 10% tax and settles bill
  const payment = payOrder(
    state,
    order.id,
    { method: 'Cash', received: '40.00', discountPercent: 10, taxPercent: 10 },
    cashier
  )
  assert.equal(payment.subtotalCents, 3350)
  assert.equal(payment.discountCents, 335)
  assert.equal(payment.taxCents, 302)
  assert.equal(payment.amountCents, 3317)
  assert.equal(payment.changeCents, 683)
  assert.equal(order.billRequested, false)
})

test('invalid order lines and unauthorized writes are rejected', () => {
  const state: State = { orders: [], payments: [] }
  assert.throws(() => createOrder(state, input(), kitchen), ServiceError)
  assert.throws(() => createOrder(state, { ...input(), lines: [] }, waiter))
  assert.throws(() => createOrder(state, { ...input(), table: '' }, waiter), ServiceError)
  assert.throws(() => createOrder(state, { ...input(), lines: [{ id: 1, name: 'x', price: 1.001, qty: 1 }] }, waiter))
})

test('per-item cook-first priority and item notes are stored and kept when items are added', () => {
  const state: State = { orders: [], payments: [] }
  const data = {
    ...input(),
    lines: [
      { id: 1, name: 'Burger', price: 12.25, qty: 1, modifier: 'No onions' },
      { id: 2, name: 'Fries', price: 5, qty: 1, priority: true },
    ],
  }
  const order = createOrder(state, data, waiter)
  assert.equal(order.lines.find(l => l.id === 2)?.priority, true)
  assert.equal(order.lines.find(l => l.id === 1)?.priority, undefined)
  assert.equal(order.lines.find(l => l.id === 1)?.modifier, 'No onions')

  const updated = addItemsToOrder(
    state,
    order.id,
    { lines: [{ id: 1, name: 'Burger', price: 12.25, qty: 1, priority: true, modifier: 'Well done' }] },
    waiter
  )
  const burger = updated.lines.find(l => l.id === 1)!
  assert.equal(burger.qty, 2)
  assert.equal(burger.priority, true)
  assert.equal(burger.modifier, 'No onions | Well done')
})

test('kitchen marks dishes out / limited: orders are blocked or counted down from every device', async () => {
  const { setAvailability } = await import('./order-service.js')
  const state: State = { orders: [], payments: [] }
  const store = { id: 'store-1', name: 'Hamza', role: 'store' }
  assert.throws(() => setAvailability(state, { itemId: 1, name: 'Burger', status: 'out' }, waiter), ServiceError)

  setAvailability(state, { itemId: 1, name: 'Burger', status: 'out', reason: 'Buns finished' }, kitchen)
  assert.throws(() => createOrder(state, input(), waiter), (e: ServiceError) => e.status === 409 && /Buns finished/.test(e.message))
  assert.equal(state.orders.length, 0)

  // Limited portions: 3 left, order of 2 takes them down to 1, an order of 2 more is refused, the last one sells out.
  setAvailability(state, { itemId: 1, name: 'Burger', status: 'low', portions: 3 }, store)
  const first = createOrder(state, input(), waiter)
  assert.equal(state.availability!['1'].portions, 1)
  createOrder(state, { ...input(), id: first.id }, waiter) // same order re-sent after a network retry
  assert.equal(state.availability!['1'].portions, 1, 'retries do not use portions twice')
  assert.throws(() => addItemsToOrder(state, first.id, { lines: [{ id: 1, name: 'Burger', price: 12.25, qty: 2 }] }, waiter), /Only 1 Burger left/)
  const soldOut: NonNullable<State['availability']>[string][] = []
  addItemsToOrder(state, first.id, { lines: [{ id: 1, name: 'Burger', price: 12.25, qty: 1 }] }, waiter, soldOut)
  assert.equal(soldOut.length, 1)
  assert.equal(state.availability!['1'].status, 'out')

  setAvailability(state, { itemId: 1, name: 'Burger', status: 'available' }, kitchen)
  assert.equal(state.availability!['1'], undefined)
  createOrder(state, input(), waiter)
})

/** Menu with three stations: Pizza (chef-pizza), Grill for burgers + sides (chef-grill), Bar serves at once. */
const stationWorkspace = () => ({
  settings: {
    stations: [
      { id: 'st-pizza', name: 'Pizza', categories: ['Pizza'], serveNow: false, staff: ['chef-pizza'] },
      { id: 'st-grill', name: 'Grill', categories: ['Burgers', 'Sides'], serveNow: false, staff: ['chef-grill'] },
      { id: 'st-bar', name: 'Bar', categories: ['Beverages'], serveNow: true, staff: [] },
    ],
  },
  records: {
    menu: [
      { id: '1', archived: false, values: { name: 'Burger', price: 10, category: 'Burgers' } },
      { id: '2', archived: false, values: { name: 'Margherita', price: 15, category: 'pizza ' } },
      { id: '3', archived: false, values: { name: 'Lemonade', price: 3, category: 'Beverages' } },
      { id: '4', archived: false, values: { name: 'Soup', price: 5, category: 'Starters' } },
      { id: '5', archived: false, values: { name: 'Garlic bread', price: 4, category: 'Starters', station: 'st-pizza' } },
    ],
  },
})
const mixedOrder = () => ({
  ...input(),
  lines: [
    { id: 1, name: 'Burger', price: 10, qty: 2 },
    { id: 2, name: 'Margherita', price: 15, qty: 1 },
    { id: 3, name: 'Lemonade', price: 3, qty: 2 },
  ],
})
const pizzaChef = { id: 'chef-pizza', name: 'Pizza chef', role: 'kitchen' }
const grillChef = { id: 'chef-grill', name: 'Grill chef', role: 'kitchen' }

test('kitchen stations: dishes go to the station of their category, own station, or the main kitchen', () => {
  const state: State = { orders: [], payments: [], workspace: stationWorkspace() }
  const order = createOrder(
    state,
    { ...mixedOrder(), lines: [...mixedOrder().lines, { id: 4, name: 'Soup', price: 5, qty: 1 }, { id: 5, name: 'Garlic bread', price: 4, qty: 1 }] },
    waiter
  )
  assert.deepEqual(order.lines.map(l => l.station), ['st-grill', 'st-pizza', 'st-bar', 'main', 'st-pizza'])
  assert.deepEqual(Object.keys(order.stations!).sort(), ['main', 'st-bar', 'st-grill', 'st-pizza'])
  assert.equal(order.stations!['st-bar'].serveNow, true)
  assert.equal(order.stations!['st-pizza'].name, 'Pizza')

  // The station is kept on the order even if the menu is rearranged afterwards.
  ;(state.workspace as ReturnType<typeof stationWorkspace>).settings.stations[1].categories = []
  assert.equal(order.lines[0].station, 'st-grill')

  // Without any stations everything is one kitchen ticket, exactly as before.
  const plain: State = { orders: [], payments: [] }
  assert.deepEqual(Object.keys(createOrder(plain, mixedOrder(), waiter).stations!), ['main'])
})

test('kitchen stations: each station moves only its own ticket and the order is ready when all are', () => {
  const state: State = { orders: [], payments: [], workspace: stationWorkspace() }
  const order = createOrder(state, mixedOrder(), waiter)

  // Pizza chef can not touch the grill ticket or its dishes.
  assert.throws(() => advanceOrder(state, order.id, { expected: 'New', station: 'st-grill' }, pizzaChef), (e: ServiceError) => e.status === 403)
  assert.throws(() => toggleOrderItemReady(state, order.id, { lineId: 1 }, pizzaChef), (e: ServiceError) => e.status === 403)
  assert.throws(() => advanceOrder(state, order.id, { expected: 'New', station: 'nope' }, pizzaChef), (e: ServiceError) => e.status === 404)

  advanceOrder(state, order.id, { expected: 'New', station: 'st-pizza' }, pizzaChef)
  assert.equal(order.stations!['st-pizza'].status, 'Preparing')
  assert.equal(order.stations!['st-grill'].status, 'New')
  assert.equal(order.status, 'Preparing')
  assert.throws(() => advanceOrder(state, order.id, { expected: 'New', station: 'st-pizza' }, pizzaChef), (e: ServiceError) => e.status === 409)
  toggleOrderItemReady(state, order.id, { lineId: 2 }, pizzaChef)
  assert.deepEqual(order.readyItems, [2])

  // Bar has no fixed staff: a kitchen login on no station (head chef) may work every ticket.
  const changes: Parameters<typeof advanceOrder>[4] = []
  advanceOrder(state, order.id, { expected: 'New', station: 'st-bar' }, kitchen)
  advanceOrder(state, order.id, { expected: 'Preparing', station: 'st-bar' }, kitchen, changes)
  assert.deepEqual(changes, [{ station: 'st-bar', name: 'Bar', status: 'Ready', serveNow: true }])
  assert.equal(order.status, 'Preparing', 'drinks are ready but the food is not')

  // Waiter collects the drinks early; the order itself is not served yet.
  assert.throws(() => advanceOrder(state, order.id, { expected: 'Ready' }, waiter), (e: ServiceError) => e.status === 409)
  advanceOrder(state, order.id, { expected: 'Ready', station: 'st-bar' }, waiter)
  assert.ok(order.stations!['st-bar'].pickedUpAt)
  assert.throws(() => advanceOrder(state, order.id, { expected: 'Ready', station: 'st-bar' }, waiter), (e: ServiceError) => e.status === 409)
  assert.throws(() => advanceOrder(state, order.id, { expected: 'Ready', station: 'st-pizza' }, waiter), (e: ServiceError) => e.status === 409)

  advanceOrder(state, order.id, { expected: 'Preparing', station: 'st-pizza' }, pizzaChef)
  assert.equal(order.status, 'Preparing')
  advanceOrder(state, order.id, { expected: 'New', station: 'st-grill' }, grillChef)
  advanceOrder(state, order.id, { expected: 'Preparing', station: 'st-grill' }, grillChef)
  assert.equal(order.status, 'Ready')
  assert.ok(order.readyAt)
  assert.deepEqual([...order.readyItems!].sort(), [1, 2, 3])
  payOrder(state, order.id, { method: 'Cash', received: '100' }, cashier)
  advanceOrder(state, order.id, { expected: 'Ready' }, waiter)
  assert.equal(order.status, 'Completed')
})

test('kitchen stations: a station chef advancing without a station only moves their own tickets', () => {
  const state: State = { orders: [], payments: [], workspace: stationWorkspace() }
  const order = createOrder(state, mixedOrder(), waiter)
  advanceOrder(state, order.id, { expected: 'New' }, pizzaChef)
  assert.deepEqual(Object.values(order.stations!).map(t => t.status), ['New', 'Preparing', 'New'])
  // Owner / head chef without a station moves everything that is left.
  advanceOrder(state, order.id, { expected: 'Preparing' }, { id: 'o', name: 'Owner', role: 'owner' })
  assert.equal(order.status, 'Ready')
})

test('kitchen stations: adding dishes reopens only the stations that got new work', () => {
  const state: State = { orders: [], payments: [], workspace: stationWorkspace() }
  const order = createOrder(state, { ...mixedOrder(), lines: mixedOrder().lines.slice(0, 2) }, waiter)
  advanceOrder(state, order.id, { expected: 'New' }, kitchen)
  advanceOrder(state, order.id, { expected: 'Preparing' }, kitchen)
  advanceOrder(state, order.id, { expected: 'Ready' }, waiter)
  assert.equal(order.status, 'Completed')

  const touched: string[] = []
  addItemsToOrder(
    state,
    order.id,
    { lines: [{ id: 2, name: 'Margherita', price: 15, qty: 1 }, { id: 3, name: 'Lemonade', price: 3, qty: 1 }] },
    waiter,
    [],
    touched
  )
  assert.deepEqual(touched.sort(), ['st-bar', 'st-pizza'])
  assert.equal(order.stations!['st-grill'].status, 'Ready', 'the grill has nothing new to cook')
  assert.equal(order.stations!['st-pizza'].status, 'Preparing')
  assert.equal(order.stations!['st-bar'].status, 'New')
  assert.equal(order.status, 'Preparing')
  assert.deepEqual(order.readyItems, [1], 'the second pizza has to be cooked: it is no longer ticked')
})

test('orders saved before stations existed still move through the kitchen', () => {
  const state: State = { orders: [], payments: [], workspace: stationWorkspace() }
  const old = createOrder(state, input(), waiter)
  delete old.stations
  for (const line of old.lines) delete line.station
  advanceOrder(state, old.id, { expected: 'New' }, pizzaChef)
  toggleOrderItemReady(state, old.id, { lineId: 1 }, pizzaChef)
  advanceOrder(state, old.id, { expected: 'Preparing', station: 'main' }, grillChef)
  assert.equal(old.status, 'Ready')
})

test('cash drawer: owner or manager moves cash with a reason, never more than the drawer holds', async () => {
  const { cashMovement } = await import('./order-service.js')
  const owner = { id: 'o', name: 'Owner', role: 'owner' }
  const manager = { id: 'm', name: 'Manager', role: 'manager' }
  const id = crypto.randomUUID()
  assert.throws(() => cashMovement({ id, type: 'remove', amount: '10', reason: 'Bank deposit' }, cashier, 5000), (e: ServiceError) => e.status === 403)
  assert.throws(() => cashMovement({ id, type: 'remove', amount: '60', reason: 'Bank deposit' }, owner, 5000), (e: ServiceError) => e.status === 409)
  assert.throws(() => cashMovement({ id, type: 'remove', amount: '1.234', reason: 'Bank deposit' }, owner, 5000), ServiceError)
  assert.throws(() => cashMovement({ id, type: 'remove', amount: '10', reason: '' }, owner, 5000), ServiceError, 'a reason is always required')
  const out = cashMovement({ id, type: 'remove', amount: '20', reason: 'Bank deposit', note: 'HBL' }, manager, 5000)
  assert.deepEqual(
    { type: out.type, amountCents: out.amountCents, reason: out.reason, note: out.note, by: out.by, byRole: out.byRole },
    { type: 'remove', amountCents: 2000, reason: 'Bank deposit', note: 'HBL', by: 'Manager', byRole: 'manager' }
  )
  assert.ok(out.at)
  assert.equal(cashMovement({ id: crypto.randomUUID(), type: 'add', amount: '100', reason: 'Opening cash' }, owner, 0).amountCents, 10000)
})

test('refund: owner or manager gives money back with a reason, in parts, up to what was paid', async () => {
  const { refundPayment } = await import('./order-service.js')
  const manager = { id: 'm', name: 'Manager', role: 'manager' }
  const state: State = { orders: [], payments: [] }
  const order = createOrder(state, input(), waiter) // 24.50
  assert.throws(() => refundPayment(state, order.id, { id: crypto.randomUUID(), amount: '5', reason: 'Cold food' }, manager, 99999), (e: ServiceError) => e.status === 404)
  advanceOrder(state, order.id, { expected: 'New' }, kitchen)
  advanceOrder(state, order.id, { expected: 'Preparing' }, kitchen)
  const payment = payOrder(state, order.id, { method: 'Cash', received: '30' }, cashier)
  assert.equal(payment.source, 'counter')
  assert.match(payment.reference, /^RCPT-/)

  const first = crypto.randomUUID()
  assert.throws(() => refundPayment(state, order.id, { id: first, amount: '5', reason: 'Cold food' }, cashier, 99999), (e: ServiceError) => e.status === 403)
  assert.throws(() => refundPayment(state, order.id, { id: first, amount: '5', reason: '' }, manager, 99999), (e: ServiceError) => e.status === 400)
  assert.throws(() => refundPayment(state, order.id, { id: first, amount: '5', reason: 'Cold food' }, manager, 400), (e: ServiceError) => e.status === 409, 'not enough cash in the drawer')
  const refund = refundPayment(state, order.id, { id: first, amount: '5', reason: 'Cold food' }, manager, 2450)
  assert.deepEqual({ amountCents: refund.amountCents, method: refund.method, paymentId: refund.paymentId, by: refund.by }, { amountCents: 500, method: 'Cash', paymentId: payment.id, by: 'Manager' })
  // The same request again is the same refund, not a second one.
  refundPayment(state, order.id, { id: first, amount: '5', reason: 'Cold food' }, manager, 2450)
  assert.equal(state.refunds!.length, 1)
  assert.throws(() => refundPayment(state, order.id, { id: crypto.randomUUID(), amount: '20', reason: 'Too much' }, manager, 99999), (e: ServiceError) => e.status === 409)
  refundPayment(state, order.id, { id: crypto.randomUUID(), amount: '19.50', reason: 'Rest of the bill' }, manager, 99999)
  assert.throws(() => refundPayment(state, order.id, { id: crypto.randomUUID(), amount: '0.01', reason: 'Extra' }, manager, 99999), (e: ServiceError) => e.status === 409)
  // The payment record itself is never altered.
  assert.equal(state.payments[0].amountCents, 2450)
})

test('cashier taxes: GST %, service charge and a fixed fee are worked out on the server after discount', () => {
  const state: State = { orders: [], payments: [] }
  const order = createOrder(state, input(), waiter) // 24.50
  advanceOrder(state, order.id, { expected: 'New' }, kitchen)
  advanceOrder(state, order.id, { expected: 'Preparing' }, kitchen)
  assert.throws(() => payOrder(state, order.id, { method: 'Card', received: '', taxes: [{ name: 'GST', kind: 'percent', value: 120 }] }, cashier), ServiceError)
  assert.throws(() => payOrder(state, order.id, { method: 'Card', received: '', taxes: [{ name: '', kind: 'percent', value: 5 }] }, cashier))
  const payment = payOrder(state, order.id, {
    method: 'Card',
    received: '',
    discountPercent: 10,
    taxes: [
      { name: 'GST', kind: 'percent', value: 16 },
      { name: 'Service charge', kind: 'percent', value: 5 },
      { name: 'Card fee', kind: 'fixed', value: 1.5 },
    ],
  }, cashier)
  // 24.50 - 10% = 22.05 → GST 3.53, service 1.10, card fee 1.50
  assert.deepEqual(payment.taxLines!.map(t => [t.name, t.cents]), [['GST', 353], ['Service charge', 110], ['Card fee', 150]])
  assert.equal(payment.taxCents, 613)
  assert.equal(payment.amountCents, 2205 + 613)
})

test('prices and names come from the saved menu, never from the tablet; an expected total guards the bill', () => {
  const state: State = { orders: [], payments: [], workspace: stationWorkspace() }
  // The tablet claims the burger costs 1 and renames it: the menu's 10 and "Burger" are what is stored.
  const order = createOrder(state, { ...input(), lines: [{ id: 1, name: 'Cheap burger', price: 1, qty: 2 }] }, waiter)
  assert.deepEqual(order.lines.map(line => [line.name, line.price]), [['Burger', 10]])
  assert.equal(order.total, 20)
  addItemsToOrder(state, order.id, { lines: [{ id: 3, name: 'Lemonade', price: 0, qty: 1 }] }, waiter)
  assert.equal(order.total, 23)
  // A dish that is not on the menu, or was archived, is refused.
  assert.throws(() => addItemsToOrder(state, order.id, { lines: [{ id: 99, name: 'Ghost', price: 1, qty: 1 }] }, waiter), /no longer on the menu/)
  // The cashier's screen still showed 20: the payment is refused instead of charging a different amount.
  assert.throws(() => payOrder(state, order.id, { method: 'Card', received: '20.00', expectedCents: 2000 }, cashier), /bill changed/)
  // A cashier alone gives at most 50% off; more needs the owner or a manager.
  assert.throws(() => payOrder(state, order.id, { method: 'Card', received: '0', discountPercent: 100 }, cashier), /owner or a manager/)
  const paid = payOrder(state, order.id, { method: 'Card', received: '23.00', expectedCents: 2300 }, cashier)
  assert.equal(paid.amountCents, 2300)
})
