import { Router } from 'express'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import {
  createOrder,
  advanceOrder,
  toggleOrderItemReady,
  callWaiterForItem,
  cancelOrder,
  requestOrderBill,
  addItemsToOrder,
  payOrder,
  setAvailability,
  recordCash,
  foldCashRemovals,
  cashInHandCents,
  ServiceError,
  type Availability,
  type State,
  type StationChange,
} from './order-service.js'
import { broadcastEvent } from './realtime.js'
import { notifyAdmins } from './store.js'

const where = (o: { name: string; reason?: string }) => o.name + (o.reason ? ` (${o.reason})` : '')

function announceSoldOut(soldOut: Availability[]) {
  for (const entry of soldOut) {
    broadcastEvent({
      type: 'menu:availability',
      status: 'out',
      itemId: entry.itemId,
      message: `${entry.name} is now FINISHED — the last limited portions were just ordered. Do not take more orders.`,
    })
    void notifyAdmins(`${entry.name} is finished: the last limited portions were sold.`)
  }
}

export const ordersRouter = Router()
let db: DatabaseSync | undefined

function database() {
  if (!db) {
    const path = resolve(process.env.ORDER_DATABASE_PATH || 'data/orders.sqlite')
    mkdirSync(dirname(path), { recursive: true })
    db = new DatabaseSync(path)
    db.exec(
      "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS service_state (id INTEGER PRIMARY KEY, data TEXT NOT NULL); INSERT OR IGNORE INTO service_state VALUES (1, '{\"orders\":[],\"payments\":[]}')"
    )
  }
  return db
}

ordersRouter.use(
  [
    '/orders',
    '/orders/:id/advance',
    '/orders/:id/toggle-item',
    '/orders/:id/call-waiter',
    '/orders/:id/cancel',
    '/orders/:id/request-bill',
    '/orders/:id/add-items',
    '/orders/:id/pay',
    '/workspace',
    '/menu/availability',
    '/cash',
  ],
  (req, res, next) => {
    if (!req.session?.user) {
      res.status(401).json({ error: 'Please sign in.' })
      return
    }
    next()
  }
)

ordersRouter.get('/orders', (_req, res) => {
  try {
    const row = database().prepare('SELECT data FROM service_state WHERE id=1').get()!
    const state: State = JSON.parse(String(row.data))
    // The cash drawer is for the owner only (see /cash).
    delete state.cash
    delete state.cashRemovedCents
    delete state.cashRemoveIds
    res.json(state)
  } catch {
    res.status(503).json({ error: 'Order storage unavailable.' })
  }
})

// The cash drawer and its removals are private to the owner: managers and other roles never see them.
const canSeeCash = (role?: string) => role === 'owner'

ordersRouter.get('/cash', (req, res) => {
  if (!canSeeCash(req.session.user?.role)) {
    res.status(403).json({ error: 'Owner access required.' })
    return
  }
  try {
    const store = database()
    store.exec('BEGIN IMMEDIATE')
    let state: State
    try {
      state = JSON.parse(String(store.prepare('SELECT data FROM service_state WHERE id=1').get()!.data))
      // Removal entries saved by the earlier version are folded into the total and deleted here.
      if (foldCashRemovals(state)) store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
      store.exec('COMMIT')
    } catch (error) {
      store.exec('ROLLBACK')
      throw error
    }
    res.setHeader('Cache-Control', 'no-store')
    res.json({ movements: state.cash || [], cashInHandCents: cashInHandCents(state) })
  } catch {
    res.status(503).json({ error: 'Cash book unavailable.' })
  }
})

ordersRouter.post('/cash', (req, res) => {
  const actor = req.session.user!
  const store = database()
  store.exec('BEGIN IMMEDIATE')
  try {
    const state: State = JSON.parse(String(store.prepare('SELECT data FROM service_state WHERE id=1').get()!.data))
    recordCash(state, req.body, actor)
    store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
    store.exec('COMMIT')
    // No notification and no saved entry for removals; only the drawer balance changes.
    res.json({ movements: state.cash || [], cashInHandCents: cashInHandCents(state) })
  } catch (error) {
    store.exec('ROLLBACK')
    res.status(error instanceof ServiceError ? error.status : 400).json({
      error: error instanceof ServiceError ? error.message : 'Invalid cash entry.',
    })
  }
})

ordersRouter.get('/menu/availability', (_req, res) => {
  try {
    const row = database().prepare('SELECT data FROM service_state WHERE id=1').get()!
    const state: State = JSON.parse(String(row.data))
    res.setHeader('Cache-Control', 'no-store')
    res.json({ availability: Object.values(state.availability || {}) })
  } catch {
    res.status(503).json({ error: 'Availability storage unavailable.' })
  }
})

ordersRouter.post('/menu/availability', (req, res) => {
  const actor = req.session.user!
  const store = database()
  store.exec('BEGIN IMMEDIATE')
  try {
    const state: State = JSON.parse(String(store.prepare('SELECT data FROM service_state WHERE id=1').get()!.data))
    const { entry, name } = setAvailability(state, req.body, actor)
    store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
    store.exec('COMMIT')
    const by = `${actor.name} (${actor.role})`
    const message = !entry
      ? `${name} is AVAILABLE again — orders can be taken. Updated by ${by}`
      : entry.status === 'out'
      ? `${where(entry)} is FINISHED — do not take orders. Marked by ${by}`
      : `${where(entry)} is running LOW${entry.portions ? ` — only ${entry.portions} left` : ''}. Marked by ${by}`
    broadcastEvent({ type: 'menu:availability', status: entry?.status || 'available', itemId: entry?.itemId, actorName: actor.name, actorRole: actor.role, message })
    if (entry?.status === 'out') void notifyAdmins(`${where(entry)} is finished, marked by ${by}. Waiters can not take orders for it until it is marked available.`)
    res.json({ availability: Object.values(state.availability || {}) })
  } catch (error) {
    store.exec('ROLLBACK')
    res.status(error instanceof ServiceError ? error.status : 400).json({
      error: error instanceof ServiceError ? error.message : 'Invalid availability update.',
    })
  }
})

ordersRouter.get('/workspace', (_req, res) => {
  try {
    const row = database().prepare('SELECT data FROM service_state WHERE id=1').get()!
    const state: State = JSON.parse(String(row.data))
    res.json({ workspace: state.workspace || null })
  } catch {
    res.status(503).json({ error: 'Workspace storage unavailable.' })
  }
})

ordersRouter.post('/workspace', (req, res) => {
  const actor = req.session?.user
  if (!actor || !['owner', 'manager', 'waiter', 'cashier'].includes(actor.role)) {
    res.status(403).json({ error: 'Staff access required to update shared workspace.' })
    return
  }
  const store = database()
  store.exec('BEGIN IMMEDIATE')
  try {
    const state: State = JSON.parse(String(store.prepare('SELECT data FROM service_state WHERE id=1').get()!.data))
    if (!req.body || typeof req.body !== 'object') {
      throw new ServiceError(400, 'Invalid workspace data.')
    }
    state.workspace = req.body as Record<string, unknown>
    store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
    store.exec('COMMIT')
    broadcastEvent({
      type: 'workspace:updated',
      actorName: actor.name,
      actorRole: actor.role,
      message: `${actor.name} updated restaurant menu/tables/workspace`,
    })
    res.json({ workspace: state.workspace })
  } catch (error) {
    store.exec('ROLLBACK')
    res.status(error instanceof ServiceError ? error.status : 400).json({
      error: error instanceof ServiceError ? error.message : 'Invalid workspace data.',
    })
  }
})

ordersRouter.post(
  [
    '/orders',
    '/orders/:id/advance',
    '/orders/:id/toggle-item',
    '/orders/:id/call-waiter',
    '/orders/:id/cancel',
    '/orders/:id/request-bill',
    '/orders/:id/add-items',
    '/orders/:id/pay',
  ],
  (req, res) => {
    const store = database()
    store.exec('BEGIN IMMEDIATE')
    try {
      const state: State = JSON.parse(String(store.prepare('SELECT data FROM service_state WHERE id=1').get()!.data))
      const actor = req.session.user!
      const id = String(req.params.id || '')
      let result: unknown

      if (req.path.endsWith('/advance')) {
        const changes: StationChange[] = []
        const order = advanceOrder(state, id, req.body, actor, changes)
        result = order
        store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
        store.exec('COMMIT')
        const place = `${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()})`
        const tickets = Object.values(order.stations || {})
        // With one kitchen the wording stays as before; with several stations each one is named.
        const who = tickets.length > 1 ? changes.map(change => change.name).join(' + ') : 'Kitchen'
        const waiting = tickets.filter(ticket => ticket.status !== 'Ready').map(ticket => ticket.name)
        const change = changes[0]
        const serveNow = changes.some(item => item.serveNow)
        broadcastEvent({
          type: 'order:advanced',
          orderId: order.id,
          table: order.table,
          status: order.status,
          stations: changes.map(item => item.station),
          stationStatus: change?.status,
          serveNow: change?.status === 'Ready' && serveNow,
          actorName: actor.name,
          actorRole: actor.role,
          message:
            order.status === 'Completed'
              ? `Order served at ${place}`
              : change?.status === 'PickedUp'
              ? `${who} picked up by ${actor.name} for ${place}`
              : order.status === 'Ready'
              ? `Order READY for ${place}!`
              : change?.status === 'Ready'
              ? `${who} READY for ${place}${serveNow ? ' — serve now' : waiting.length ? ' — waiting for ' + waiting.join(', ') : ''}`
              : `${who} started preparing ${place}`,
        })
      } else if (req.path.endsWith('/toggle-item')) {
        const order = toggleOrderItemReady(state, id, req.body, actor)
        result = order
        store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
        store.exec('COMMIT')
        broadcastEvent({
          type: 'order:item-toggled',
          orderId: order.id,
          table: order.table,
          status: order.status,
          actorName: actor.name,
          actorRole: actor.role,
        })
      } else if (req.path.endsWith('/call-waiter')) {
        const { order, line } = callWaiterForItem(state, id, req.body, actor)
        result = order
        store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
        store.exec('COMMIT')
        const place = `${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()})`
        broadcastEvent({
          type: 'order:waiter-called',
          // The waiter must act; owner and manager see it too so a missed call is noticed.
          audience: ['waiter', 'owner', 'manager'],
          orderId: order.id,
          itemId: line.id,
          table: order.table,
          status: order.status,
          actorName: actor.name,
          actorRole: actor.role,
          message: `PICK UP NOW: ${line.qty}× ${line.name} for ${place}${order.waiterName ? ' — ' + order.waiterName : ''}`,
        })
      } else if (req.path.endsWith('/cancel')) {
        const record = cancelOrder(state, id, req.body, actor)
        result = record
        store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
        store.exec('COMMIT')
        const order = record.order
        broadcastEvent({
          type: 'order:cancelled',
          orderId: order.id,
          table: order.table,
          status: record.stage,
          stations: Object.keys(order.stations || {}),
          actorName: actor.name,
          actorRole: actor.role,
          message: `CANCELLED: ${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()}) by ${actor.name} — ${record.reason}. Stop cooking it.`,
        })
      } else if (req.path.endsWith('/request-bill')) {
        const order = requestOrderBill(state, id, req.body, actor)
        result = order
        store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
        store.exec('COMMIT')
        broadcastEvent({
          type: 'order:bill-requested',
          orderId: order.id,
          table: order.table,
          status: order.status,
          actorName: actor.name,
          actorRole: actor.role,
          message: `Bill requested for ${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()}) by ${actor.name}`,
        })
      } else if (req.path.endsWith('/add-items')) {
        const soldOut: Availability[] = []
        const touched: string[] = []
        const order = addItemsToOrder(state, id, req.body, actor, soldOut, touched)
        result = order
        store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
        store.exec('COMMIT')
        broadcastEvent({
          type: 'order:items-added',
          orderId: order.id,
          table: order.table,
          status: order.status,
          stations: touched,
          actorName: actor.name,
          actorRole: actor.role,
          message: `Additional items sent to kitchen for ${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()})`,
        })
        announceSoldOut(soldOut)
      } else if (req.path.endsWith('/pay')) {
        const payment = payOrder(state, id, req.body, actor)
        result = payment
        store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
        store.exec('COMMIT')
        broadcastEvent({
          type: 'order:paid',
          orderId: payment.orderId,
          table: payment.order.table,
          status: payment.order.status,
          actorName: actor.name,
          actorRole: actor.role,
          message: `Bill paid (${payment.method}) for ${payment.order.mode === 'Dine-in' ? 'Table ' + payment.order.table : 'Takeaway'} (#${payment.orderId.slice(0, 6).toUpperCase()})`,
        })
      } else {
        const soldOut: Availability[] = []
        const order = createOrder(state, req.body, actor, soldOut)
        result = order
        store.prepare('UPDATE service_state SET data=? WHERE id=1').run(JSON.stringify(state))
        store.exec('COMMIT')
        broadcastEvent({
          type: 'order:created',
          orderId: order.id,
          table: order.table,
          status: order.status,
          stations: Object.keys(order.stations || {}),
          actorName: actor.name,
          actorRole: actor.role,
          message: `New order sent to kitchen: ${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()}) by ${actor.name}`,
        })
        announceSoldOut(soldOut)
      }
      res.json(result)
    } catch (error) {
      store.exec('ROLLBACK')
      res.status(error instanceof ServiceError ? error.status : 400).json({
        error: error instanceof ServiceError ? error.message : 'Invalid order or payment data.',
      })
    }
  }
)
