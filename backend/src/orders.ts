import { STAFF_RECORDS, applyWorkspaceChanges, type Workspace } from './workspace.js'
import { Router, type Request } from 'express'
import {
  createOrder,
  advanceOrder,
  toggleOrderItemReady,
  callWaiterForItem,
  cancelOrder,
  requestOrderBill,
  markBillPrinted,
  addItemsToOrder,
  payOrder,
  refundPayment,
  cashMovement,
  setAvailability,
  ServiceError,
  type Availability,
  type State,
  type StationChange,
} from './order-service.js'
import {
  LIVE_DAYS,
  addCashMovement,
  cashInHandCents,
  cashMovementById,
  closeShift,
  currentShift,
  listCashMovements,
  listShifts,
  loadState,
  memberOrderHistory,
  openOrderCount,
  orderDatabase,
  periodTotals,
  stateVersion,
  withState,
  workspaceVersion,
  loadChanges,
} from './order-store.js'
import { MAIN_BRANCH } from './branches.js'
import { broadcastEvent, type RealtimePayload } from './realtime.js'
import { notifyAdmins } from './store.js'

const where = (o: { name: string; reason?: string }) => o.name + (o.reason ? ` (${o.reason})` : '')

/** The restaurant the signed-in person is working in. */
const branchOf = (req: Request) => req.session.user?.branch || MAIN_BRANCH
const database = (req: Request) => orderDatabase(branchOf(req))
/** Tells the screens of one branch that something happened. */
const tell = (req: Request, event: Omit<RealtimePayload, 'timestamp' | 'branch'>) => broadcastEvent({ ...event, branch: branchOf(req) })

function announceSoldOut(req: Request, soldOut: Availability[]) {
  for (const entry of soldOut) {
    tell(req, {
      type: 'menu:availability',
      status: 'out',
      itemId: entry.itemId,
      message: `${entry.name} is now FINISHED — the last limited portions were just ordered. Do not take more orders.`,
    })
    void notifyAdmins(`${entry.name} is finished: the last limited portions were sold.`, branchOf(req))
  }
}

import { lightWorkspace, photoFile, restorePhotos } from './menu-photos.js'

export const ordersRouter = Router()

ordersRouter.use(['/orders', '/workspace', '/menu/availability', '/cash', '/shift'], (req, res, next) => {
  if (!req.session?.user) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  next()
})

const fail = (res: import('express').Response, error: unknown, fallback: string) =>
  res.status(error instanceof ServiceError ? error.status : 400).json({ error: error instanceof ServiceError ? error.message : fallback })

/** People who settle bills and read reports may look back further than the live window. */
const canSeeHistory = (role?: string) => role === 'owner' || role === 'manager' || role === 'cashier'

/**
 * Orders for a screen: everything still open plus the last LIVE_DAYS days, or the last `days` days for
 * owner, manager and cashier. With `v` (the version the screen already has) the answer is just
 * "unchanged" when nothing was saved since, so the frequent refresh costs almost nothing.
 */
ordersRouter.get('/orders', (req, res) => {
  try {
    const db = database(req)
    const version = stateVersion(db)
    const days = canSeeHistory(req.session.user?.role) ? Math.min(400, Math.max(0, Math.floor(Number(req.query.days) || 0))) : 0
    res.setHeader('Cache-Control', 'no-store')
    if (req.query.v !== undefined && Number(req.query.v) === version) {
      res.json({ unchanged: true, version })
      return
    }
    const since = new Date(Date.now() - Math.max(days, LIVE_DAYS) * 86_400_000).toISOString()
    // The menu (with its photos) travels only when it changed since the copy this screen already holds.
    const menuVersion = workspaceVersion(db)
    const same = req.query.w !== undefined && Number(req.query.w) === menuVersion
    const menu = { workspaceVersion: menuVersion, workspaceSame: same || undefined }
    // A screen that already holds version N (and says it can merge) gets only what was written after N.
    const held = Number(req.query.v)
    if (req.query.d === '1' && Number.isInteger(held) && held > 0 && held < version) {
      const workspace = same ? undefined : lightWorkspace(loadState(db, { only: true, workspace: 'shared' }).state.workspace)
      res.json({ ...loadChanges(db, held), delta: true, workspace, version, ...menu, branch: branchOf(req) })
      return
    }
    const { state } = loadState(db, { since, workspace: same ? 'none' : 'shared' })
    res.json({ ...state, workspace: lightWorkspace(state.workspace), version, ...menu, branch: branchOf(req) })
  } catch {
    res.status(503).json({ error: 'Order storage unavailable.' })
  }
})

/**
 * One member's orders, however old, newest first (at most 40), for the member card on the waiter, cashier and POS
 * screens. Any signed-in staff member may ask: a waiter needs it to suggest what the guest usually has.
 */
ordersRouter.post('/orders/member', (req, res) => {
  // POST, so a guest's phone and name stay out of addresses and server logs.
  const body = (req.body || {}) as Record<string, unknown>
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
  const memberId = text(body.memberId, 40)
  if (!memberId) {
    res.status(400).json({ error: 'Member ID is required.' })
    return
  }
  try {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ orders: memberOrderHistory(database(req), { memberId, phone: text(body.phone, 40), name: text(body.name, 100) }) })
  } catch {
    res.status(503).json({ error: 'Order storage unavailable.' })
  }
})

// ---------------------------------------------------------------- cash drawer and shifts

/** The drawer is the business of the people who answer for the money. */
const canSeeCash = (role?: string) => role === 'owner' || role === 'manager'

ordersRouter.get('/cash', (req, res) => {
  if (!canSeeCash(req.session.user?.role)) {
    res.status(403).json({ error: 'Owner or manager access required.' })
    return
  }
  try {
    const db = database(req)
    res.setHeader('Cache-Control', 'no-store')
    res.json({ movements: listCashMovements(db), cashInHandCents: cashInHandCents(db) })
  } catch {
    res.status(503).json({ error: 'Cash book unavailable.' })
  }
})

ordersRouter.post('/cash', (req, res) => {
  const actor = req.session.user!
  // Checked before anything is looked up: the cash book is the owner's and the manager's.
  if (!['owner', 'manager'].includes(actor.role)) {
    res.status(403).json({ error: 'Only the owner or a manager can move cash.' })
    return
  }
  const db = database(req)
  db.exec('BEGIN IMMEDIATE')
  try {
    // A request sent twice (weak network) must not move the cash twice.
    const id = typeof req.body?.id === 'string' ? req.body.id : ''
    const movement = cashMovementById(db, id) || cashMovement(req.body, actor, cashInHandCents(db))
    addCashMovement(db, movement)
    db.exec('COMMIT')
    tell(req, {
      type: 'cash:updated',
      audience: ['owner', 'manager'],
      actorName: actor.name,
      actorRole: actor.role,
      message: `${actor.name} ${movement.type === 'add' ? 'added cash to' : 'took cash from'} the drawer: ${movement.reason}`,
    })
    res.json({ movement, movements: listCashMovements(db), cashInHandCents: cashInHandCents(db) })
  } catch (error) {
    db.exec('ROLLBACK')
    fail(res, error, 'Invalid cash entry.')
  }
})

/** The running shift for whoever is at the counter; closed shifts for owner and manager. */
ordersRouter.get('/shift', (req, res) => {
  const role = req.session.user?.role
  if (!canSeeHistory(role)) {
    res.status(403).json({ error: 'Cashier, manager or owner access required.' })
    return
  }
  try {
    const db = database(req)
    res.setHeader('Cache-Control', 'no-store')
    res.json({ current: currentShift(db), shifts: listShifts(db, canSeeCash(role) ? 60 : 3) })
  } catch {
    res.status(503).json({ error: 'Shift records unavailable.' })
  }
})

ordersRouter.post('/shift/close', (req, res) => {
  const actor = req.session.user!
  try {
    const db = database(req)
    const shift = closeShift(db, req.body, actor)
    tell(req, {
      type: 'cash:updated',
      audience: ['owner', 'manager'],
      actorName: actor.name,
      actorRole: actor.role,
      message:
        `Shift closed by ${actor.name}` +
        (shift.differenceCents === 0 ? ': cash matches.' : `: cash ${shift.differenceCents > 0 ? 'over' : 'SHORT'} by ${(Math.abs(shift.differenceCents) / 100).toFixed(2)}.`),
    })
    res.json({ shift, current: currentShift(db) })
  } catch (error) {
    fail(res, error, 'The shift could not be closed.')
  }
})

// ---------------------------------------------------------------- dish availability

ordersRouter.get('/menu/availability', (req, res) => {
  try {
    const { state } = loadState(database(req), { only: true, workspace: 'none' })
    res.setHeader('Cache-Control', 'no-store')
    res.json({ availability: Object.values(state.availability || {}) })
  } catch {
    res.status(503).json({ error: 'Availability storage unavailable.' })
  }
})

ordersRouter.post('/menu/availability', (req, res) => {
  const actor = req.session.user!
  try {
    const { entry, name, all } = withState(database(req), { only: true, workspace: 'shared' }, state => ({
      ...setAvailability(state, req.body, actor),
      all: Object.values(state.availability || {}),
    }))
    const by = `${actor.name} (${actor.role})`
    const message = !entry
      ? `${name} is AVAILABLE again — orders can be taken. Updated by ${by}`
      : entry.status === 'out'
      ? `${where(entry)} is FINISHED — do not take orders. Marked by ${by}`
      : `${where(entry)} is running LOW${entry.portions ? ` — only ${entry.portions} left` : ''}. Marked by ${by}`
    tell(req, { type: 'menu:availability', status: entry?.status || 'available', itemId: entry?.itemId, actorName: actor.name, actorRole: actor.role, message })
    if (entry?.status === 'out') {
      void notifyAdmins(`${where(entry)} is finished, marked by ${by}. Waiters can not take orders for it until it is marked available.`, branchOf(req))
    }
    res.json({ availability: all })
  } catch (error) {
    fail(res, error, 'Invalid availability update.')
  }
})

// ---------------------------------------------------------------- menu, tables and settings (the "workspace")

/** One dish photo, fetched once by each device and then kept by its browser (the address changes with the photo). */
ordersRouter.get('/menu-photo/:id', (req, res) => {
  try {
    const { state } = loadState(database(req), { only: true, workspace: 'shared' })
    const file = photoFile(state.workspace, String(req.params.id || ''))
    if (!file) {
      res.status(404).end()
      return
    }
    res.setHeader('Content-Type', file.type)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
    res.end(file.bytes)
  } catch {
    res.status(503).end()
  }
})

ordersRouter.get('/workspace', (req, res) => {
  try {
    const { state } = loadState(database(req), { only: true, workspace: 'shared' })
    res.json({ workspace: lightWorkspace(state.workspace) || null })
  } catch {
    res.status(503).json({ error: 'Workspace storage unavailable.' })
  }
})

/**
 * Every screen saves through here: only what that device changed, merged into the stored workspace (workspace.ts).
 */
ordersRouter.post('/workspace/changes', (req, res) => {
  const actor = req.session.user!
  try {
    const workspace = withState(database(req), { only: true }, state => {
      state.workspace = restorePhotos(state.workspace, applyWorkspaceChanges(state.workspace as Workspace | undefined, req.body, actor))
      return state.workspace
    })
    const admin = actor.role === 'owner' || actor.role === 'manager'
    tell(req, {
      type: 'workspace:updated',
      actorName: actor.name,
      actorRole: actor.role,
      message: admin && (req.body?.settings || Object.keys(req.body?.records || {}).some(list => !STAFF_RECORDS.includes(list))) ? `${actor.name} updated the menu, tables or settings` : undefined,
    })
    res.json({ workspace: lightWorkspace(workspace) })
  } catch (error) {
    fail(res, error, 'Invalid workspace data.')
  }
})

// The whole workspace at once: kept for restoring a backup file and for older screens. Screens use /workspace/changes.
ordersRouter.post('/workspace', (req, res) => {
  const actor = req.session.user!
  if (!['owner', 'manager', 'waiter', 'cashier'].includes(actor.role)) {
    res.status(403).json({ error: 'Staff access required to update shared workspace.' })
    return
  }
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw new ServiceError(400, 'Invalid workspace data.')
    const sent = req.body as Workspace
    const admin = actor.role === 'owner' || actor.role === 'manager'
    const workspace = withState(database(req), { only: true }, state => {
      const stored = state.workspace as Workspace | undefined
      if (!admin && !stored) throw new ServiceError(409, 'This restaurant is not set up yet. Ask the owner to save the menu first.')
      if (admin || !stored) {
        state.workspace = restorePhotos(stored, sent)
      } else {
        // A waiter or cashier can add a guest or a booking, but never touch the menu, prices, tables,
        // taxes or settings: those are kept exactly as the owner or manager saved them.
        const records = { ...(stored.records || {}) }
        for (const key of STAFF_RECORDS) {
          if (sent.records && key in sent.records) records[key] = sent.records[key]
        }
        state.workspace = restorePhotos(stored, { ...stored, records })
      }
      return state.workspace
    })
    tell(req, {
      type: 'workspace:updated',
      actorName: actor.name,
      actorRole: actor.role,
      message: admin ? `${actor.name} updated the menu, tables or settings` : undefined,
    })
    res.json({ workspace: lightWorkspace(workspace) })
  } catch (error) {
    fail(res, error, 'Invalid workspace data.')
  }
})

// ---------------------------------------------------------------- orders

const placeOf = (order: { mode: string; table: string; id: string }) =>
  `${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()})`

ordersRouter.post(
  [
    '/orders',
    '/orders/:id/advance',
    '/orders/:id/toggle-item',
    '/orders/:id/call-waiter',
    '/orders/:id/cancel',
    '/orders/:id/request-bill',
    '/orders/:id/bill-printed',
    '/orders/:id/add-items',
    '/orders/:id/pay',
    '/orders/:id/refund',
  ],
  (req, res) => {
    try {
      const db = database(req)
      const actor = req.session.user!
      const id = String(req.params.id || '')
      // The order being worked on is always loaded, however old it is (a refund next month, a retried send).
      const target = id || (typeof req.body?.id === 'string' ? req.body.id : '')
      // One order, and the menu to look prices up in: nothing else is read or written for an order action.
      const run = <T>(work: (state: State) => T) => withState(db, { ids: [target], only: true, workspace: 'shared' }, work)
      const actorInfo = { actorName: actor.name, actorRole: actor.role }

      if (req.path.endsWith('/advance')) {
        const changes: StationChange[] = []
        const order = run(state => advanceOrder(state, id, req.body, actor, changes))
        const place = placeOf(order)
        const tickets = Object.values(order.stations || {})
        // With one kitchen the wording stays as before; with several stations each one is named.
        const who = tickets.length > 1 ? changes.map(change => change.name).join(' + ') : 'Kitchen'
        const waiting = tickets.filter(ticket => ticket.status !== 'Ready').map(ticket => ticket.name)
        const change = changes[0]
        const serveNow = changes.some(item => item.serveNow)
        tell(req, {
          type: 'order:advanced',
          orderId: order.id,
          table: order.table,
          status: order.status,
          stations: changes.map(item => item.station),
          stationStatus: change?.status,
          serveNow: change?.status === 'Ready' && serveNow,
          ...actorInfo,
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
        res.json(order)
      } else if (req.path.endsWith('/toggle-item')) {
        const order = run(state => toggleOrderItemReady(state, id, req.body, actor))
        tell(req, { type: 'order:item-toggled', orderId: order.id, table: order.table, status: order.status, ...actorInfo })
        res.json(order)
      } else if (req.path.endsWith('/call-waiter')) {
        const { order, line } = run(state => callWaiterForItem(state, id, req.body, actor))
        tell(req, {
          type: 'order:waiter-called',
          // The waiter must act; owner and manager see it too so a missed call is noticed.
          audience: ['waiter', 'owner', 'manager'],
          orderId: order.id,
          itemId: line.id,
          table: order.table,
          status: order.status,
          ...actorInfo,
          message: `PICK UP NOW: ${line.qty}× ${line.name} for ${placeOf(order)}${order.waiterName ? ' — ' + order.waiterName : ''}`,
        })
        res.json(order)
      } else if (req.path.endsWith('/cancel')) {
        const record = run(state => cancelOrder(state, id, req.body, actor))
        const order = record.order
        tell(req, {
          type: 'order:cancelled',
          orderId: order.id,
          table: order.table,
          status: record.stage,
          stations: Object.keys(order.stations || {}),
          ...actorInfo,
          message: `CANCELLED: ${placeOf(order)} by ${actor.name} — ${record.reason}. Stop cooking it.`,
        })
        res.json(record)
      } else if (req.path.endsWith('/request-bill')) {
        const order = run(state => requestOrderBill(state, id, req.body, actor))
        tell(req, {
          type: 'order:bill-requested',
          orderId: order.id,
          table: order.table,
          status: order.status,
          ...actorInfo,
          message: `Bill requested for ${placeOf(order)} by ${actor.name}`,
        })
        res.json(order)
      } else if (req.path.endsWith('/bill-printed')) {
        // Saved on the order, so every screen shows the bill is out with the waiter and the money is awaited.
        const order = run(state => markBillPrinted(state, id, actor))
        tell(req, {
          type: 'order:bill-printed',
          orderId: order.id,
          table: order.table,
          status: order.status,
          audience: ['waiter', 'manager', 'owner'],
          forUser: order.waiterId || undefined,
          ...actorInfo,
          message: `Bill printed for ${placeOf(order)}${order.waiterName ? ' — ' + order.waiterName + ',' : ':'} collect it from the counter.`,
        })
        res.json(order)
      } else if (req.path.endsWith('/add-items')) {
        const soldOut: Availability[] = []
        const touched: string[] = []
        const order = run(state => addItemsToOrder(state, id, req.body, actor, soldOut, touched))
        tell(req, {
          type: 'order:items-added',
          orderId: order.id,
          table: order.table,
          status: order.status,
          stations: touched,
          ...actorInfo,
          message: `Additional items sent to kitchen for ${placeOf(order)}`,
        })
        announceSoldOut(req, soldOut)
        res.json(order)
      } else if (req.path.endsWith('/pay')) {
        const payment = run(state => payOrder(state, id, req.body, actor))
        tell(req, {
          type: 'order:paid',
          orderId: payment.orderId,
          table: payment.order.table,
          status: payment.order.status,
          ...actorInfo,
          message: `Bill paid (${payment.method}) for ${placeOf({ ...payment.order, id: payment.orderId })}`,
        })
        res.json(payment)
      } else if (req.path.endsWith('/refund')) {
        const refund = run(state => refundPayment(state, id, req.body, actor, cashInHandCents(db)))
        tell(req, {
          type: 'order:refunded',
          audience: ['owner', 'manager', 'cashier'],
          orderId: refund.orderId,
          ...actorInfo,
          message: `Refund of ${(refund.amountCents / 100).toFixed(2)} (${refund.method}) on #${refund.orderId.slice(0, 6).toUpperCase()} by ${actor.name}: ${refund.reason}`,
        })
        res.json(refund)
      } else {
        const soldOut: Availability[] = []
        const order = run(state => createOrder(state, req.body, actor, soldOut))
        tell(req, {
          type: 'order:created',
          orderId: order.id,
          table: order.table,
          status: order.status,
          stations: Object.keys(order.stations || {}),
          ...actorInfo,
          message: `New order sent to kitchen: ${placeOf(order)} by ${actor.name}`,
        })
        announceSoldOut(req, soldOut)
        res.json(order)
      }
    } catch (error) {
      fail(res, error, 'Invalid order or payment data.')
    }
  }
)

/** One branch's figures for the head-office view: money in since `since`, what is open now, and the drawer. */
export function branchFigures(branch: string, since: string) {
  const db = orderDatabase(branch)
  return { ...periodTotals(db, since), openOrders: openOrderCount(db), cashInHandCents: cashInHandCents(db) }
}

/** What the head-office view needs to know about a branch besides its money: its clock and its logo. */
export function branchProfile(branch: string): { timeZone: string; logo: string } {
  const workspace = loadState(orderDatabase(branch), { only: true, workspace: 'shared' }).state.workspace as { settings?: { timeZone?: unknown; logo?: unknown } } | undefined
  const settings = workspace?.settings
  return {
    timeZone: typeof settings?.timeZone === 'string' ? settings.timeZone : 'Asia/Karachi',
    logo: typeof settings?.logo === 'string' ? settings.logo : '',
  }
}
