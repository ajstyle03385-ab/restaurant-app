import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { branchPath } from './branches.js'
import {
  ServiceError,
  parseMoney,
  type Actor,
  type CancelledOrder,
  type CashMovement,
  type Order,
  type Payment,
  type Refund,
  type Shift,
  type State,
} from './order-service.js'

/**
 * Where orders live. Each branch has its own orders database with real tables: one row per order, payment,
 * cancelled order, refund, cash movement and shift.
 *
 * The rules in order-service.ts still work on a plain State object. `loadState` builds one from the rows a
 * request needs (everything still open, plus the last few days) and `saveState` writes back only the rows that
 * changed. So a busy year of history costs nothing on each tap, and nothing is ever rewritten wholesale.
 */

/** Finished orders of the last N days travel with the open ones to every screen. Older ones are asked for by date. */
export const LIVE_DAYS = 2

const handles = new Map<string, DatabaseSync>()

export function orderDatabase(branch: string): DatabaseSync {
  let db = handles.get(branch)
  if (!db) {
    const path = branchPath(branch, 'ORDER_DATABASE_PATH', 'orders.sqlite')
    mkdirSync(dirname(path), { recursive: true })
    db = new DatabaseSync(path)
    migrateOrderStore(db)
    handles.set(branch, db)
  }
  return db
}

export function closeOrderDatabases() {
  for (const db of handles.values()) db.close()
  handles.clear()
}

export function migrateOrderStore(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, created TEXT NOT NULL, open INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS orders_created ON orders (created);
    CREATE INDEX IF NOT EXISTS orders_open ON orders (open);
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, created TEXT NOT NULL, method TEXT NOT NULL, amount_cents INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payments_created ON payments (created);
    CREATE INDEX IF NOT EXISTS payments_order ON payments (order_id);
    CREATE TABLE IF NOT EXISTS cancelled (id TEXT PRIMARY KEY, at TEXT NOT NULL, value_cents INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS cancelled_at ON cancelled (at);
    CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY, payment_id TEXT NOT NULL, created TEXT NOT NULL, method TEXT NOT NULL, amount_cents INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS refunds_created ON refunds (created);
    CREATE TABLE IF NOT EXISTS cash_movements (id TEXT PRIMARY KEY, at TEXT NOT NULL, type TEXT NOT NULL, amount_cents INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS shifts (id TEXT PRIMARY KEY, closed TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS payment_brands (
      payment_id TEXT NOT NULL, brand TEXT NOT NULL, name TEXT NOT NULL, amount_cents INTEGER NOT NULL, created TEXT NOT NULL,
      PRIMARY KEY (payment_id, brand)
    );
    CREATE INDEX IF NOT EXISTS payment_brands_created ON payment_brands (created);
  `)
  const refundColumns = (db.prepare('PRAGMA table_info(refunds)').all() as { name: string }[]).map(column => column.name)
  if (!refundColumns.includes('brand')) db.exec("ALTER TABLE refunds ADD COLUMN brand TEXT NOT NULL DEFAULT ''")
  // Each row remembers the state version it was last written at, so a screen can ask for "what changed since
  // version N" and receive a handful of rows instead of the whole day.
  for (const table of CHANGE_TABLES) {
    const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(column => column.name)
    if (!columns.includes('v')) db.exec(`ALTER TABLE ${table} ADD COLUMN v INTEGER NOT NULL DEFAULT 0`)
    db.exec(`CREATE INDEX IF NOT EXISTS ${table}_v ON ${table} (v)`)
  }
  importLegacyState(db)
}

const CHANGE_TABLES = ['orders', 'payments', 'cancelled', 'refunds'] as const
const stamp = (db: DatabaseSync, table: (typeof CHANGE_TABLES)[number], id: string, version: number) =>
  db.prepare(`UPDATE ${table} SET v = ? WHERE id = ?`).run(version, id)

/**
 * Everything written after state version `after`: the few orders, payments, refunds and cancellations a screen
 * that already holds version `after` is missing. A cancelled order is no longer among the orders; its
 * cancellation record tells the screen to drop it.
 */
export function loadChanges(db: DatabaseSync, after: number): State {
  const rows = (table: string, order: string) => db.prepare(`SELECT data FROM ${table} WHERE v > ? ORDER BY ${order}`).all(after)
  const state: State = {
    orders: parseRows<Order>(rows('orders', 'created, rowid')),
    payments: parseRows<Payment>(rows('payments', 'created, rowid')),
    refunds: parseRows<Refund>(rows('refunds', 'created, rowid')),
    cancelled: parseRows<CancelledOrder>(rows('cancelled', 'at DESC')),
  }
  const availability = getKv(db, 'availability') || ''
  if (availability) state.availability = JSON.parse(availability)
  return state
}

const getKv = (db: DatabaseSync, key: string) => (db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined)?.value
const putKv = (db: DatabaseSync, key: string, value: string) =>
  db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)

/** An order needs no more work once it is served and paid; until then every screen keeps seeing it. */
const isOpen = (order: Order) => !(order.status === 'Completed' && order.paidAt)

const putOrder = (db: DatabaseSync, order: Order, json = JSON.stringify(order)) =>
  db
    .prepare('INSERT INTO orders (id, created, open, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET open = excluded.open, data = excluded.data')
    .run(order.id, order.created, isOpen(order) ? 1 : 0, json)
function putPayment(db: DatabaseSync, payment: Payment, json = JSON.stringify(payment)) {
  db.prepare('INSERT INTO payments (id, order_id, created, method, amount_cents, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(
    payment.id,
    payment.orderId,
    payment.created,
    payment.method,
    payment.amountCents,
    json
  )
  // Each restaurant's part of the bill, in its own rows, so "sales per restaurant" is a plain sum.
  for (const part of payment.brands || []) {
    db.prepare('INSERT OR REPLACE INTO payment_brands (payment_id, brand, name, amount_cents, created) VALUES (?, ?, ?, ?, ?)').run(payment.id, part.id, part.name, part.amountCents, payment.created)
  }
}
const putCancelled = (db: DatabaseSync, record: CancelledOrder) =>
  db
    .prepare('INSERT OR IGNORE INTO cancelled (id, at, value_cents, data) VALUES (?, ?, ?, ?)')
    .run(record.order.id, record.cancelledAt, Math.round(record.order.total * 100), JSON.stringify(record))
const putRefund = (db: DatabaseSync, refund: Refund) =>
  db
    .prepare('INSERT OR IGNORE INTO refunds (id, payment_id, created, method, amount_cents, brand, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(refund.id, refund.paymentId, refund.created, refund.method, refund.amountCents, refund.brand || '', JSON.stringify(refund))
const putCash = (db: DatabaseSync, movement: CashMovement) =>
  db
    .prepare('INSERT OR IGNORE INTO cash_movements (id, at, type, amount_cents, data) VALUES (?, ?, ?, ?, ?)')
    .run(movement.id, movement.at, movement.type, movement.amountCents, JSON.stringify(movement))

/**
 * One-time move from the first storage format (everything in one JSON value) into the tables.
 * The old value is left in place, untouched, as a safety copy.
 */
function importLegacyState(db: DatabaseSync) {
  if (getKv(db, 'legacy_imported')) return
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'service_state'").get()
  db.exec('BEGIN IMMEDIATE')
  try {
    if (table) {
      const row = db.prepare('SELECT data FROM service_state WHERE id = 1').get() as { data: string } | undefined
      const old = row ? (JSON.parse(row.data) as State & { cash?: CashMovement[]; cashRemovedCents?: number }) : undefined
      if (old) {
        for (const order of old.orders || []) putOrder(db, order)
        for (const payment of old.payments || []) putPayment(db, payment)
        for (const record of old.cancelled || []) putCancelled(db, record)
        for (const movement of old.cash || []) putCash(db, movement)
        // The earlier build kept no entries for cash taken out, only their total.
        if (old.cashRemovedCents) putKv(db, 'legacy_cash_removed_cents', String(old.cashRemovedCents))
        if (old.workspace) putKv(db, 'workspace', JSON.stringify(old.workspace))
        if (old.availability) putKv(db, 'availability', JSON.stringify(old.availability))
      }
    }
    putKv(db, 'legacy_imported', new Date().toISOString())
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Goes up by one on every saved change, so a screen can ask "anything new since version N?". */
export const stateVersion = (db: DatabaseSync) => Number(getKv(db, 'version') || 0)

export type Loaded = {
  state: State
  /** What each row looked like when it was read, to write back only what changed. */
  seen: {
    orders: Map<string, string>
    payments: Map<string, string>
    cancelled: Set<string>
    refunds: Set<string>
    /** null: the workspace was only looked at (or not read at all), so it is never written back. */
    workspace: string | null
    availability: string
  }
}

export type LoadOptions = {
  since?: string
  ids?: string[]
  /** Read the orders named in `ids` and no others: an action on one order needs nothing else. */
  only?: boolean
  /**
   * 'own' (default): a fresh copy the caller may change, written back if it did.
   * 'shared': the menu and settings to look at only, kept in memory between requests. With dish photos the
   *   workspace is several megabytes; reading it anew for every order made the whole restaurant wait.
   * 'none': not read.
   */
  workspace?: 'own' | 'shared' | 'none'
}

/** Goes up by one each time the menu, tables, members or settings are saved. */
export const workspaceVersion = (db: DatabaseSync) => Number(getKv(db, 'workspace_v') || 0)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value as object)) deepFreeze(inner)
  }
  return value
}

const sharedWorkspaces = new WeakMap<DatabaseSync, { stamp: string; value: unknown }>()

/** The saved workspace, read and parsed once per change. Frozen: a caller that tries to change it gets an error. */
function sharedWorkspace(db: DatabaseSync): unknown {
  const row = db.prepare("SELECT length(CAST(value AS BLOB)) AS bytes FROM kv WHERE key = 'workspace'").get() as { bytes: number } | undefined
  if (!row?.bytes) return undefined
  const stamp = workspaceVersion(db) + ':' + row.bytes
  const kept = sharedWorkspaces.get(db)
  if (kept?.stamp === stamp) return kept.value
  const value = deepFreeze(JSON.parse(getKv(db, 'workspace') || 'null'))
  sharedWorkspaces.set(db, { stamp, value })
  return value ?? undefined
}

const parseRows = <T>(rows: unknown[]): T[] => (rows as { data: string }[]).map(row => JSON.parse(row.data) as T)

/**
 * Reads the orders a request works with: every open order, everything since `since` (default: the last
 * LIVE_DAYS days), and any order named in `ids` however old it is.
 */
export function loadState(db: DatabaseSync, options: LoadOptions = {}): Loaded {
  const since = options.only ? '9999' : options.since ?? new Date(Date.now() - LIVE_DAYS * 86_400_000).toISOString()
  const ids = JSON.stringify((options.ids || []).filter(Boolean))
  const orders = parseRows<Order>(
    options.only
      ? db.prepare('SELECT data FROM orders WHERE id IN (SELECT value FROM json_each(?)) ORDER BY created, rowid').all(ids)
      : db.prepare('SELECT data FROM orders WHERE open = 1 OR created >= ? OR id IN (SELECT value FROM json_each(?)) ORDER BY created, rowid').all(since, ids)
  )
  const orderIds = JSON.stringify(orders.map(order => order.id))
  const payments = parseRows<Payment>(
    db.prepare('SELECT data FROM payments WHERE created >= ? OR order_id IN (SELECT value FROM json_each(?)) ORDER BY created, rowid').all(since, orderIds)
  )
  const paymentIds = JSON.stringify(payments.map(payment => payment.id))
  const refunds = parseRows<Refund>(
    db.prepare('SELECT data FROM refunds WHERE created >= ? OR payment_id IN (SELECT value FROM json_each(?)) ORDER BY created, rowid').all(since, paymentIds)
  )
  const cancelled = parseRows<CancelledOrder>(
    db.prepare('SELECT data FROM cancelled WHERE at >= ? OR id IN (SELECT value FROM json_each(?)) ORDER BY at DESC').all(since, ids)
  )
  const mode = options.workspace || 'own'
  const workspace = mode === 'own' ? getKv(db, 'workspace') || '' : null
  const availability = getKv(db, 'availability') || ''
  const state: State = { orders, payments, cancelled, refunds }
  if (workspace) state.workspace = JSON.parse(workspace)
  else if (mode === 'shared') {
    const shared = sharedWorkspace(db)
    if (shared) state.workspace = shared as State['workspace']
  }
  if (availability) state.availability = JSON.parse(availability)
  return {
    state,
    seen: {
      orders: new Map(orders.map(order => [order.id, JSON.stringify(order)])),
      payments: new Map(payments.map(payment => [payment.id, JSON.stringify(payment)])),
      cancelled: new Set(cancelled.map(record => record.order.id)),
      refunds: new Set(refunds.map(refund => refund.id)),
      workspace,
      availability,
    },
  }
}

/** Writes back the rows that differ from what `loadState` read. Call inside the caller's transaction. */
export function saveState(db: DatabaseSync, { state, seen }: Loaded) {
  let changed = false
  /** The version this save becomes: every row it writes is stamped with it. */
  const next = stateVersion(db) + 1
  const kept = new Set<string>()
  for (const order of state.orders) {
    kept.add(order.id)
    const json = JSON.stringify(order)
    if (seen.orders.get(order.id) !== json) {
      putOrder(db, order, json)
      stamp(db, 'orders', order.id, next)
      changed = true
    }
  }
  // An order that left the list was cancelled: its record is in `cancelled`, the live row goes.
  for (const id of seen.orders.keys()) {
    if (!kept.has(id)) {
      db.prepare('DELETE FROM orders WHERE id = ?').run(id)
      changed = true
    }
  }
  for (const payment of state.payments) {
    const json = JSON.stringify(payment)
    if (seen.payments.get(payment.id) !== json) {
      putPayment(db, payment, json)
      stamp(db, 'payments', payment.id, next)
      changed = true
    }
  }
  for (const record of state.cancelled || []) {
    if (!seen.cancelled.has(record.order.id)) {
      putCancelled(db, record)
      stamp(db, 'cancelled', record.order.id, next)
      changed = true
    }
  }
  for (const refund of state.refunds || []) {
    if (!seen.refunds.has(refund.id)) {
      putRefund(db, refund)
      stamp(db, 'refunds', refund.id, next)
      changed = true
    }
  }
  if (seen.workspace !== null) {
    const workspace = state.workspace ? JSON.stringify(state.workspace) : ''
    if (workspace !== seen.workspace) {
      putKv(db, 'workspace', workspace)
      putKv(db, 'workspace_v', String(workspaceVersion(db) + 1))
      changed = true
    }
  }
  const availability = state.availability ? JSON.stringify(state.availability) : ''
  if (availability !== seen.availability) {
    putKv(db, 'availability', availability)
    changed = true
  }
  if (changed) bumpVersion(db)
}

export const bumpVersion = (db: DatabaseSync) => putKv(db, 'version', String(stateVersion(db) + 1))

/** Loads, lets `work` change the state, and saves, all in one transaction. A thrown error changes nothing. */
export function withState<T>(db: DatabaseSync, options: LoadOptions, work: (state: State) => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const loaded = loadState(db, options)
    const result = work(loaded.state)
    saveState(db, loaded)
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const sum = (db: DatabaseSync, sql: string, ...params: (string | number)[]) => Number((db.prepare(sql).get(...params) as { total: number | null }).total || 0)

/** Cash the drawer should hold: cash sales − cash refunds + cash added − cash removed, over all time. */
export function cashInHandCents(db: DatabaseSync): number {
  return (
    sum(db, "SELECT SUM(amount_cents) AS total FROM payments WHERE method = 'Cash'") -
    sum(db, "SELECT SUM(amount_cents) AS total FROM refunds WHERE method = 'Cash'") +
    sum(db, "SELECT SUM(amount_cents) AS total FROM cash_movements WHERE type = 'add'") -
    sum(db, "SELECT SUM(amount_cents) AS total FROM cash_movements WHERE type = 'remove'") -
    Number(getKv(db, 'legacy_cash_removed_cents') || 0)
  )
}

export function addCashMovement(db: DatabaseSync, movement: CashMovement) {
  putCash(db, movement)
  bumpVersion(db)
}

export const cashMovementById = (db: DatabaseSync, id: string) => {
  const row = db.prepare('SELECT data FROM cash_movements WHERE id = ?').get(id) as { data: string } | undefined
  return row ? (JSON.parse(row.data) as CashMovement) : undefined
}

export const listCashMovements = (db: DatabaseSync, limit = 300) =>
  parseRows<CashMovement>(db.prepare('SELECT data FROM cash_movements ORDER BY at DESC LIMIT ?').all(limit))

export const listShifts = (db: DatabaseSync, limit = 60) => parseRows<Shift>(db.prepare('SELECT data FROM shifts ORDER BY closed DESC LIMIT ?').all(limit))

const byMethod = (db: DatabaseSync, table: 'payments' | 'refunds', since: string, until = '9999') => {
  const totals: Record<Payment['method'], number> = { Cash: 0, Card: 0, Online: 0 }
  const rows = db.prepare(`SELECT method, SUM(amount_cents) AS total FROM ${table} WHERE created > ? AND created <= ? GROUP BY method`).all(since, until) as {
    method: Payment['method']
    total: number
  }[]
  for (const row of rows) if (row.method in totals) totals[row.method] = Number(row.total || 0)
  return totals
}

/**
 * Everything that happened in the drawer between two moments. Used for the shift that is running now,
 * for closing it, and for the head-office view of each branch.
 */
/** Sales, refunds and net per restaurant between two moments, for places where several restaurants share the floor. */
export function brandTotals(db: DatabaseSync, since: string, until = '9999') {
  const sales = db
    .prepare('SELECT brand, MAX(name) AS name, COUNT(*) AS bills, SUM(amount_cents) AS total FROM payment_brands WHERE created > ? AND created <= ? GROUP BY brand')
    .all(since, until) as { brand: string; name: string; bills: number; total: number }[]
  const refunds = db.prepare("SELECT brand, SUM(amount_cents) AS total FROM refunds WHERE brand <> '' AND created > ? AND created <= ? GROUP BY brand").all(since, until) as {
    brand: string
    total: number
  }[]
  const back = new Map(refunds.map(row => [row.brand, Number(row.total || 0)]))
  const rows = sales.map(row => {
    const salesCents = Number(row.total || 0)
    const refundsCents = back.get(row.brand) || 0
    back.delete(row.brand)
    return { id: row.brand, name: row.name, bills: Number(row.bills), salesCents, refundsCents, netCents: salesCents - refundsCents }
  })
  // A refund in this period for a bill paid in an earlier one still shows, against its restaurant.
  for (const [id, refundsCents] of back) rows.push({ id, name: id, bills: 0, salesCents: 0, refundsCents, netCents: -refundsCents })
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

export function periodTotals(db: DatabaseSync, since: string, until = '9999') {
  const cancelled = db.prepare('SELECT COUNT(*) AS n, SUM(value_cents) AS total FROM cancelled WHERE at > ? AND at <= ?').get(since, until) as { n: number; total: number | null }
  return {
    orders: Number((db.prepare('SELECT COUNT(*) AS n FROM payments WHERE created > ? AND created <= ?').get(since, until) as { n: number }).n),
    salesCents: byMethod(db, 'payments', since, until),
    refundsCents: byMethod(db, 'refunds', since, until),
    brands: brandTotals(db, since, until),
    cashAddedCents: sum(db, "SELECT SUM(amount_cents) AS total FROM cash_movements WHERE type = 'add' AND at > ? AND at <= ?", since, until),
    cashRemovedCents: sum(db, "SELECT SUM(amount_cents) AS total FROM cash_movements WHERE type = 'remove' AND at > ? AND at <= ?", since, until),
    cancelledOrders: Number(cancelled.n),
    cancelledValueCents: Number(cancelled.total || 0),
  }
}

/** The running shift: from the last close (or the very first sale) until now. */
export function currentShift(db: DatabaseSync) {
  const last = listShifts(db, 1)[0]
  const first = db.prepare('SELECT MIN(created) AS at FROM payments').get() as { at: string | null }
  const openedAt = last?.closedAt || first.at || new Date().toISOString()
  return { openedAt, ...periodTotals(db, last?.closedAt || ''), expectedCashCents: cashInHandCents(db) }
}

const closeInput = z.object({ id: z.string().uuid(), counted: z.string(), note: z.string().trim().max(200).default('') })

/**
 * Closes the shift: the cashier counts the drawer, the totals since the last close are frozen into a record,
 * and any difference between counted and expected cash is written as a cash movement so the drawer
 * continues from what is really in it. Closing the same shift id twice returns the first record.
 */
export function closeShift(db: DatabaseSync, body: unknown, actor: Actor): Shift {
  if (!['owner', 'manager', 'cashier'].includes(actor.role)) throw new ServiceError(403, 'Only the cashier, a manager or the owner closes a shift.')
  const parsed = closeInput.safeParse(body)
  if (!parsed.success) throw new ServiceError(400, 'Enter the cash counted in the drawer.')
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = db.prepare('SELECT data FROM shifts WHERE id = ?').get(parsed.data.id) as { data: string } | undefined
    if (existing) {
      db.exec('COMMIT')
      return JSON.parse(existing.data) as Shift
    }
    const countedCashCents = parseMoney(parsed.data.counted, 'Enter the cash counted in the drawer.')
    const running = currentShift(db)
    const closedAt = new Date().toISOString()
    const shift: Shift = {
      id: parsed.data.id,
      ...running,
      closedAt,
      closedBy: actor.name,
      closedByRole: actor.role,
      note: parsed.data.note,
      countedCashCents,
      differenceCents: countedCashCents - running.expectedCashCents,
    }
    db.prepare('INSERT INTO shifts (id, closed, data) VALUES (?, ?, ?)').run(shift.id, closedAt, JSON.stringify(shift))
    if (shift.differenceCents !== 0) {
      putCash(db, {
        id: 'shift-' + shift.id,
        type: shift.differenceCents > 0 ? 'add' : 'remove',
        amountCents: Math.abs(shift.differenceCents),
        reason: shift.differenceCents > 0 ? 'Shift close: cash over' : 'Shift close: cash short',
        note: parsed.data.note,
        by: actor.name,
        byRole: actor.role,
        // Stamped at the close itself: the difference is on this shift's record, and the next shift starts clean.
        at: closedAt,
      })
    }
    bumpVersion(db)
    db.exec('COMMIT')
    return shift
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Orders still being cooked, served or waiting for payment. */
export const openOrderCount = (db: DatabaseSync) => Number((db.prepare('SELECT COUNT(*) AS n FROM orders WHERE open = 1').get() as { n: number }).n)

/** 0300 1234567 and +92 300 1234567 are the same phone (the screens use the same rule in admin/members.ts). */
const phoneKey = (phone?: string) => {
  const digits = (phone || '').replace(/\D/g, '')
  return digits.startsWith('0') && digits.length === 11 ? '92' + digits.slice(1) : digits
}

/**
 * Every order a member ever placed, newest first, however old: the screens only carry the last few days, so a
 * member card asks for this to show what the guest usually eats. An order that carries the Member ID belongs to
 * that member only; orders taken before the customer was linked are matched by phone or name.
 */
export function memberOrderHistory(db: DatabaseSync, member: { memberId: string; phone?: string; name?: string }, limit = 40): Order[] {
  const name = (member.name || '').trim().toLowerCase()
  const phone = phoneKey(member.phone)
  const rows = db
    .prepare(
      `SELECT data FROM orders
       WHERE json_extract(data, '$.customerId') = ?
          OR (COALESCE(json_extract(data, '$.customerId'), '') = ''
              AND (COALESCE(json_extract(data, '$.customerPhone'), '') <> '' OR LOWER(TRIM(COALESCE(json_extract(data, '$.customerName'), ''))) = ?))
       ORDER BY created DESC, rowid DESC`
    )
    .all(member.memberId, name || '\u0000')
  return parseRows<Order>(rows)
    .filter(order => {
      if (order.customerId) return order.customerId === member.memberId
      if (phone && phoneKey(order.customerPhone) === phone) return true
      return Boolean(name) && (order.customerName || '').trim().toLowerCase() === name
    })
    .slice(0, limit)
}
