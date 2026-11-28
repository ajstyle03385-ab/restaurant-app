import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { normalizeWhatsAppNumber } from './whatsapp.js'

/**
 * Store (stock room) management.
 *
 * Rules that keep the stock honest:
 *  - Stock never goes UP without an owner/manager approval: a delivery (with invoice photos) waits as "pending".
 *  - Wastage and physical stock-count corrections also wait for approval.
 *  - Issuing stock to the kitchen/bar is immediate, but can never take more than is on hand.
 *  - Quantities can not be typed in directly: every change is a ledger movement with who, when and why.
 * Quantities are stored as integer thousandths (milli-units) and money as integer cents to avoid float drift.
 */

export class StoreError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

export type Actor = { id: string; name: string; role: string }
export const STORE_ROLES = ['owner', 'manager', 'store'] as const
export const APPROVER_ROLES = ['owner', 'manager'] as const
export const CURRENCIES = ['PKR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'QAR', 'KWD', 'OMR', 'BHD', 'INR', 'BDT', 'CAD', 'AUD', 'MYR', 'SGD', 'TRY', 'ZAR', 'NGN', 'KES', 'EGP', 'CNY', 'JPY'] as const
export const PHOTO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/

const MAX_QTY = 1_000_000
const now = () => new Date().toISOString()
const milli = (n: number) => Math.round(n * 1000)
const fromMilli = (n: number) => Math.round(n) / 1000
const cents = (n: number) => Math.round(n * 100)

export function canUseStore(actor?: Actor): actor is Actor {
  return Boolean(actor && (STORE_ROLES as readonly string[]).includes(actor.role))
}
export function canApprove(actor?: Actor): actor is Actor {
  return Boolean(actor && (APPROVER_ROLES as readonly string[]).includes(actor.role))
}

export function migrateStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS store_items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sku TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'General',
      unit TEXT NOT NULL,
      qty_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_milli >= 0),
      min_milli INTEGER NOT NULL DEFAULT 0 CHECK (min_milli >= 0),
      last_cost_cents INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS store_items_active_name ON store_items (lower(name)) WHERE archived = 0;
    CREATE TABLE IF NOT EXISTS store_requests (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('receive', 'waste', 'count')),
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      supplier TEXT NOT NULL DEFAULT '',
      invoice_no TEXT NOT NULL DEFAULT '',
      invoice_date TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      lines TEXT NOT NULL,
      photos TEXT NOT NULL DEFAULT '[]',
      total_cents INTEGER NOT NULL DEFAULT 0,
      submitted_by_id TEXT NOT NULL,
      submitted_by_name TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      reviewed_by_id TEXT,
      reviewed_by_name TEXT,
      reviewed_at TEXT,
      review_note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS store_requests_status ON store_requests (status, submitted_at);
    CREATE TABLE IF NOT EXISTS store_movements (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      item_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('receive', 'issue', 'waste', 'count')),
      qty_milli INTEGER NOT NULL,
      balance_milli INTEGER NOT NULL,
      ref TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS store_movements_item ON store_movements (item_id, at);
    CREATE INDEX IF NOT EXISTS store_movements_at ON store_movements (at);
    CREATE TABLE IF NOT EXISTS store_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS store_notifications (
      id TEXT PRIMARY KEY,
      at TEXT NOT NULL,
      event TEXT NOT NULL,
      recipient TEXT NOT NULL,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      message TEXT NOT NULL,
      error TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS store_notifications_at ON store_notifications (at);
  `)
}

/** Runs fn inside one write transaction; any thrown error rolls everything back. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    const where = issue?.path.length ? issue.path.join('.') + ': ' : ''
    throw new StoreError(400, 'Invalid data — ' + where + (issue?.message || 'check the form'))
  }
  return result.data
}

const text = (max: number) => z.string().trim().max(max)
const required = (max: number) => z.string().trim().min(1, 'required').max(max)
const qty = z.number().finite().positive('must be more than 0').max(MAX_QTY)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD')

// ---------------------------------------------------------------- items

type ItemRow = {
  id: string
  name: string
  sku: string
  category: string
  unit: string
  qty_milli: number
  min_milli: number
  last_cost_cents: number
  archived: number
  created_at: string
  updated_at: string
}

export type StoreItem = {
  id: string
  name: string
  sku: string
  category: string
  unit: string
  quantity: number
  minLevel: number
  lastCostCents: number
  archived: boolean
  updatedAt: string
}

const toItem = (row: ItemRow): StoreItem => ({
  id: row.id,
  name: row.name,
  sku: row.sku,
  category: row.category,
  unit: row.unit,
  quantity: fromMilli(row.qty_milli),
  minLevel: fromMilli(row.min_milli),
  lastCostCents: row.last_cost_cents,
  archived: Boolean(row.archived),
  updatedAt: row.updated_at,
})

function itemRow(db: DatabaseSync, id: string) {
  return db.prepare('SELECT * FROM store_items WHERE id = ?').get(id) as ItemRow | undefined
}

export function listItems(db: DatabaseSync): StoreItem[] {
  return (db.prepare('SELECT * FROM store_items ORDER BY archived, category, name COLLATE NOCASE').all() as ItemRow[]).map(toItem)
}

const itemSchema = z.object({
  name: required(120),
  sku: text(40).default(''),
  category: required(60).default('General'),
  unit: required(20).refine(unit => /[a-z]/i.test(unit), 'choose a unit like kg, l or piece (the quantity goes in "How much is in the store")'),
  minLevel: z.number().finite().min(0).max(MAX_QTY).default(0),
  archived: z.boolean().optional(),
})

export function saveItem(db: DatabaseSync, actor: Actor, id: string | undefined, input: unknown): StoreItem {
  if (!canUseStore(actor)) throw new StoreError(403, 'Store access required.')
  const data = parse(itemSchema, input)
  const duplicate = db
    .prepare('SELECT id FROM store_items WHERE lower(name) = lower(?) AND archived = 0 AND id != ?')
    .get(data.name, id || '') as { id: string } | undefined
  if (duplicate && !data.archived) throw new StoreError(409, `"${data.name}" already exists in the store list.`)
  const at = now()
  if (!id) {
    const newId = randomUUID()
    db.prepare(
      'INSERT INTO store_items (id, name, sku, category, unit, min_milli, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(newId, data.name, data.sku, data.category, data.unit, milli(data.minLevel), at, at)
    return toItem(itemRow(db, newId)!)
  }
  const current = itemRow(db, id)
  if (!current) throw new StoreError(404, 'Item not found.')
  const archived = data.archived ?? Boolean(current.archived)
  if (archived && !current.archived && current.qty_milli > 0) {
    throw new StoreError(409, 'Issue, waste or count this item to zero before archiving it.')
  }
  if (!archived && current.archived && duplicate) throw new StoreError(409, `"${data.name}" already exists in the store list.`)
  db.prepare(
    'UPDATE store_items SET name = ?, sku = ?, category = ?, unit = ?, min_milli = ?, archived = ?, updated_at = ? WHERE id = ?'
  ).run(data.name, data.sku, data.category, data.unit, milli(data.minLevel), archived ? 1 : 0, at, id)
  return toItem(itemRow(db, id)!)
}

// ---------------------------------------------------------------- requests (need approval)

export type RequestLine = {
  itemId: string
  itemName: string
  unit: string
  qty?: number
  unitCostCents?: number
  expiry?: string
  counted?: number
  expected?: number
}

type RequestRow = {
  id: string
  kind: 'receive' | 'waste' | 'count'
  status: 'pending' | 'approved' | 'rejected'
  supplier: string
  invoice_no: string
  invoice_date: string
  note: string
  lines: string
  photos: string
  total_cents: number
  submitted_by_id: string
  submitted_by_name: string
  submitted_at: string
  reviewed_by_id: string | null
  reviewed_by_name: string | null
  reviewed_at: string | null
  review_note: string
}

export type StoreRequest = {
  id: string
  kind: RequestRow['kind']
  status: RequestRow['status']
  supplier: string
  invoiceNo: string
  invoiceDate: string
  note: string
  lines: RequestLine[]
  photos: string[]
  totalCents: number
  submittedBy: { id: string; name: string }
  submittedAt: string
  reviewedBy?: { id: string; name: string }
  reviewedAt?: string
  reviewNote: string
}

const toRequest = (row: RequestRow): StoreRequest => ({
  id: row.id,
  kind: row.kind,
  status: row.status,
  supplier: row.supplier,
  invoiceNo: row.invoice_no,
  invoiceDate: row.invoice_date,
  note: row.note,
  lines: JSON.parse(row.lines),
  photos: JSON.parse(row.photos),
  totalCents: row.total_cents,
  submittedBy: { id: row.submitted_by_id, name: row.submitted_by_name },
  submittedAt: row.submitted_at,
  reviewedBy: row.reviewed_by_id ? { id: row.reviewed_by_id, name: row.reviewed_by_name || '' } : undefined,
  reviewedAt: row.reviewed_at || undefined,
  reviewNote: row.review_note,
})

export function getRequest(db: DatabaseSync, id: string): StoreRequest | undefined {
  const row = db.prepare('SELECT * FROM store_requests WHERE id = ?').get(id) as RequestRow | undefined
  return row && toRequest(row)
}

export function listRequests(db: DatabaseSync, filter: { status?: string; limit?: number } = {}): StoreRequest[] {
  const limit = Math.min(Math.max(Number(filter.limit) || 200, 1), 1000)
  const rows = (
    filter.status && ['pending', 'approved', 'rejected'].includes(filter.status)
      ? db.prepare('SELECT * FROM store_requests WHERE status = ? ORDER BY submitted_at DESC LIMIT ?').all(filter.status, limit)
      : db.prepare("SELECT * FROM store_requests ORDER BY status = 'pending' DESC, submitted_at DESC LIMIT ?").all(limit)
  ) as RequestRow[]
  return rows.map(toRequest)
}

const requestId = z.string().uuid().optional()
const receiveSchema = z.object({
  id: requestId,
  kind: z.literal('receive'),
  supplier: required(120),
  invoiceNo: required(60),
  invoiceDate: isoDate,
  note: text(500).default(''),
  photos: z.array(z.string().regex(PHOTO_ID, 'invalid photo')).min(1, 'attach at least one invoice photo').max(6),
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        qty,
        unitCost: z.number().finite().min(0).max(1e9),
        expiry: isoDate.optional().or(z.literal('').transform(() => undefined)),
      })
    )
    .min(1, 'add at least one item')
    .max(100),
})
const wasteSchema = z.object({
  id: requestId,
  kind: z.literal('waste'),
  note: required(500),
  photos: z.array(z.string().regex(PHOTO_ID, 'invalid photo')).max(6).default([]),
  lines: z.array(z.object({ itemId: z.string().min(1), qty })).min(1, 'add at least one item').max(100),
})
const countSchema = z.object({
  id: requestId,
  kind: z.literal('count'),
  note: text(500).default(''),
  lines: z
    .array(z.object({ itemId: z.string().min(1), counted: z.number().finite().min(0).max(MAX_QTY) }))
    .min(1, 'add at least one item')
    .max(500),
})
const submitSchema = z.discriminatedUnion('kind', [receiveSchema, wasteSchema, countSchema])

function activeItem(db: DatabaseSync, itemId: string) {
  const row = itemRow(db, itemId)
  if (!row || row.archived) throw new StoreError(400, 'One of the items is not in the active store list.')
  return row
}

function assertUnique(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new StoreError(400, 'Each item may appear only once — combine the quantities.')
}

/**
 * Store keeper sends a delivery (with invoice photos), wastage or stock count for approval.
 * Re-sending the same request id (e.g. after a dropped connection) returns the stored request instead of a duplicate.
 */
export function submitRequest(db: DatabaseSync, actor: Actor, input: unknown, photoExists: (id: string) => boolean = () => true) {
  if (!canUseStore(actor)) throw new StoreError(403, 'Store access required.')
  const data = parse(submitSchema, input)
  const id = data.id || randomUUID()
  const existing = getRequest(db, id)
  if (existing) {
    if (existing.submittedBy.id !== actor.id) throw new StoreError(409, 'Request id already used.')
    return { request: existing, created: false }
  }
  assertUnique(data.lines.map(line => line.itemId))

  let lines: RequestLine[]
  let total = 0
  let supplier = ''
  let invoiceNo = ''
  let invoiceDate = ''
  let photos: string[] = []

  if (data.kind === 'receive') {
    supplier = data.supplier
    invoiceNo = data.invoiceNo
    invoiceDate = data.invoiceDate
    photos = data.photos
    const duplicate = db
      .prepare(
        "SELECT id FROM store_requests WHERE kind = 'receive' AND status != 'rejected' AND lower(supplier) = lower(?) AND lower(invoice_no) = lower(?)"
      )
      .get(supplier, invoiceNo)
    if (duplicate) throw new StoreError(409, `Invoice ${invoiceNo} from ${supplier} was already submitted.`)
    lines = data.lines.map(line => {
      const item = activeItem(db, line.itemId)
      const unitCostCents = cents(line.unitCost)
      total += Math.round(line.qty * unitCostCents)
      return { itemId: item.id, itemName: item.name, unit: item.unit, qty: fromMilli(milli(line.qty)), unitCostCents, expiry: line.expiry }
    })
  } else if (data.kind === 'waste') {
    photos = data.photos
    lines = data.lines.map(line => {
      const item = activeItem(db, line.itemId)
      if (milli(line.qty) > item.qty_milli) {
        throw new StoreError(409, `Only ${fromMilli(item.qty_milli)} ${item.unit} of ${item.name} is in stock.`)
      }
      total += Math.round(line.qty * item.last_cost_cents)
      return { itemId: item.id, itemName: item.name, unit: item.unit, qty: fromMilli(milli(line.qty)), unitCostCents: item.last_cost_cents }
    })
  } else {
    lines = data.lines.map(line => {
      const item = activeItem(db, line.itemId)
      return { itemId: item.id, itemName: item.name, unit: item.unit, counted: fromMilli(milli(line.counted)), expected: fromMilli(item.qty_milli) }
    })
  }
  for (const photo of photos) if (!photoExists(photo)) throw new StoreError(400, 'An invoice photo did not finish uploading. Attach it again.')

  db.prepare(
    `INSERT INTO store_requests (id, kind, status, supplier, invoice_no, invoice_date, note, lines, photos, total_cents,
      submitted_by_id, submitted_by_name, submitted_at) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, data.kind, supplier, invoiceNo, invoiceDate, data.note, JSON.stringify(lines), JSON.stringify(photos), total, actor.id, actor.name, now())
  return { request: getRequest(db, id)!, created: true }
}

function addMovement(
  db: DatabaseSync,
  actor: Actor,
  item: ItemRow,
  type: 'receive' | 'issue' | 'waste' | 'count',
  delta: number,
  ref: string,
  extra: { department?: string; note?: string; costCents?: number } = {},
  low?: LowStockAlert[]
) {
  const balance = item.qty_milli + delta
  if (balance < 0) throw new StoreError(409, `Only ${fromMilli(item.qty_milli)} ${item.unit} of ${item.name} is in stock.`)
  // Report an item only at the moment it drops to/below its minimum, not on every later issue.
  if (low && item.min_milli > 0 && item.qty_milli > item.min_milli && balance <= item.min_milli) {
    low.push({ itemId: item.id, name: item.name, unit: item.unit, quantity: fromMilli(balance), minLevel: fromMilli(item.min_milli) })
  }
  const at = now()
  if (type === 'receive' && extra.costCents && extra.costCents > 0) {
    db.prepare('UPDATE store_items SET qty_milli = ?, last_cost_cents = ?, updated_at = ? WHERE id = ?').run(balance, extra.costCents, at, item.id)
  } else {
    db.prepare('UPDATE store_items SET qty_milli = ?, updated_at = ? WHERE id = ?').run(balance, at, item.id)
  }
  db.prepare(
    `INSERT INTO store_movements (id, item_id, item_name, unit, type, qty_milli, balance_milli, ref, department, note, actor_id, actor_name, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(randomUUID(), item.id, item.name, item.unit, type, delta, balance, ref, extra.department || '', extra.note || '', actor.id, actor.name, at)
}

const reviewSchema = z.object({ note: text(500).default('') })

/** Owner/manager approves: stock is changed now, line by line, in one transaction (the caller wraps it). */
export type LowStockAlert = { itemId: string; name: string; unit: string; quantity: number; minLevel: number }

export function approveRequest(db: DatabaseSync, actor: Actor, id: string, input: unknown, low?: LowStockAlert[]): StoreRequest {
  if (!canApprove(actor)) throw new StoreError(403, 'Only the owner or a manager can approve stock.')
  const { note } = parse(reviewSchema, input ?? {})
  const request = getRequest(db, id)
  if (!request) throw new StoreError(404, 'Request not found.')
  if (request.status !== 'pending') throw new StoreError(409, `This request was already ${request.status}.`)
  if (request.submittedBy.id === actor.id && actor.role !== 'owner') {
    throw new StoreError(403, 'You can not approve your own request. Ask the owner or another manager.')
  }
  const ref = refLabel(request)
  for (const line of request.lines) {
    const item = itemRow(db, line.itemId)
    if (!item) throw new StoreError(409, `${line.itemName} was removed from the store list.`)
    if (request.kind === 'receive') {
      addMovement(db, actor, item, 'receive', milli(line.qty || 0), ref, { costCents: line.unitCostCents, note: request.supplier })
    } else if (request.kind === 'waste') {
      addMovement(db, actor, item, 'waste', -milli(line.qty || 0), ref, { note: request.note }, low)
    } else {
      const delta = milli(line.counted || 0) - item.qty_milli
      addMovement(db, actor, item, 'count', delta, ref, { note: request.note || 'Stock count' }, low)
    }
  }
  db.prepare("UPDATE store_requests SET status = 'approved', reviewed_by_id = ?, reviewed_by_name = ?, reviewed_at = ?, review_note = ? WHERE id = ?").run(
    actor.id,
    actor.name,
    now(),
    note,
    id
  )
  return getRequest(db, id)!
}

export function rejectRequest(db: DatabaseSync, actor: Actor, id: string, input: unknown): StoreRequest {
  if (!canApprove(actor)) throw new StoreError(403, 'Only the owner or a manager can reject stock.')
  const { note } = parse(z.object({ note: required(500) }), input ?? {})
  const request = getRequest(db, id)
  if (!request) throw new StoreError(404, 'Request not found.')
  if (request.status !== 'pending') throw new StoreError(409, `This request was already ${request.status}.`)
  db.prepare("UPDATE store_requests SET status = 'rejected', reviewed_by_id = ?, reviewed_by_name = ?, reviewed_at = ?, review_note = ? WHERE id = ?").run(
    actor.id,
    actor.name,
    now(),
    note,
    id
  )
  return getRequest(db, id)!
}

export function refLabel(request: Pick<StoreRequest, 'kind' | 'invoiceNo' | 'id'>) {
  if (request.kind === 'receive') return 'Invoice ' + request.invoiceNo
  return (request.kind === 'waste' ? 'Waste ' : 'Count ') + request.id.slice(0, 8).toUpperCase()
}

// ---------------------------------------------------------------- issue to kitchen (immediate)

const issueSchema = z.object({
  department: required(60),
  note: text(500).default(''),
  lines: z.array(z.object({ itemId: z.string().min(1), qty })).min(1, 'add at least one item').max(100),
})

export function issueStock(db: DatabaseSync, actor: Actor, input: unknown, low?: LowStockAlert[]) {
  if (!canUseStore(actor)) throw new StoreError(403, 'Store access required.')
  const data = parse(issueSchema, input)
  assertUnique(data.lines.map(line => line.itemId))
  const ref = 'Issue ' + randomUUID().slice(0, 8).toUpperCase()
  for (const line of data.lines) {
    const item = activeItem(db, line.itemId)
    addMovement(db, actor, item, 'issue', -milli(line.qty), ref, { department: data.department, note: data.note }, low)
  }
  return { ref, department: data.department, count: data.lines.length }
}

// ---------------------------------------------------------------- ledger, settings

export type Movement = {
  id: string
  itemId: string
  itemName: string
  unit: string
  type: string
  qty: number
  balance: number
  ref: string
  department: string
  note: string
  actorName: string
  at: string
}

export function listMovements(db: DatabaseSync, filter: { itemId?: string; from?: string; limit?: number } = {}): Movement[] {
  const limit = Math.min(Math.max(Number(filter.limit) || 300, 1), 5000)
  const from = filter.from && /^\d{4}-\d{2}-\d{2}/.test(filter.from) ? filter.from : '0000'
  const rows = (
    filter.itemId
      ? db.prepare('SELECT * FROM store_movements WHERE item_id = ? AND at >= ? ORDER BY at DESC LIMIT ?').all(filter.itemId, from, limit)
      : db.prepare('SELECT * FROM store_movements WHERE at >= ? ORDER BY at DESC LIMIT ?').all(from, limit)
  ) as Array<Record<string, string | number>>
  return rows.map(row => ({
    id: String(row.id),
    itemId: String(row.item_id),
    itemName: String(row.item_name),
    unit: String(row.unit),
    type: String(row.type),
    qty: fromMilli(Number(row.qty_milli)),
    balance: fromMilli(Number(row.balance_milli)),
    ref: String(row.ref),
    department: String(row.department),
    note: String(row.note),
    actorName: String(row.actor_name),
    at: String(row.at),
  }))
}

/**
 * Per-installation settings. Nothing here is hard-coded, so the same software can be installed at many
 * restaurants: each owner enters their own branch name and the admin WhatsApp numbers to alert.
 */
export type AlertSettings = { branch: string; numbers: string[]; approvals: boolean; lowStock: boolean }
export type StoreSettings = { currency: (typeof CURRENCIES)[number]; alerts: AlertSettings }
const defaultAlerts: AlertSettings = { branch: '', numbers: [], approvals: true, lowStock: true }

function setting(db: DatabaseSync, key: string) {
  return (db.prepare('SELECT value FROM store_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
}
function putSetting(db: DatabaseSync, key: string, value: string) {
  db.prepare('INSERT INTO store_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

export function getSettings(db: DatabaseSync): StoreSettings {
  const currencyValue = setting(db, 'currency')
  const currency = CURRENCIES.find(code => code === currencyValue) || 'PKR'
  let alerts = defaultAlerts
  try {
    alerts = { ...defaultAlerts, ...JSON.parse(setting(db, 'alerts') || '{}') }
  } catch {
    // keep defaults if the stored value is unreadable
  }
  return { currency, alerts }
}

/**
 * The restaurant's own WhatsApp number and, optionally, its WhatsApp Business (Meta Cloud API) connection.
 * With only the number saved, staff send by hand from that WhatsApp. Once the phone number id, access token and
 * an approved template are saved too, the server sends by itself, straight away.
 */
export type WhatsAppConnection = {
  restaurantNumber: string
  phoneNumberId: string
  accessToken: string
  offerTextTemplate: string
  offerImageTemplate: string
  alertTextTemplate: string
  alertImageTemplate: string
  language: string
}
const emptyConnection: WhatsAppConnection = {
  restaurantNumber: '',
  phoneNumberId: '',
  accessToken: '',
  offerTextTemplate: '',
  offerImageTemplate: '',
  alertTextTemplate: '',
  alertImageTemplate: '',
  language: '',
}

/** Full connection including the access token. Server-side only: never send this to a browser. */
export function getWhatsAppConnection(db: DatabaseSync): WhatsAppConnection {
  try {
    return { ...emptyConnection, ...JSON.parse(setting(db, 'whatsapp') || '{}') }
  } catch {
    return emptyConnection
  }
}

/** What the owner's settings screen may see: everything except the token itself. */
export function publicWhatsAppConnection(db: DatabaseSync) {
  const { accessToken, ...rest } = getWhatsAppConnection(db)
  return { ...rest, hasToken: Boolean(accessToken) }
}

const templateName = z
  .string()
  .trim()
  .max(120)
  .regex(/^[a-z0-9_]*$/, 'template names use small letters, numbers and _ only')
  .default('')

const settingsSchema = z.object({
  whatsapp: z
    .object({
      restaurantNumber: z.string().trim().max(40).default(''),
      phoneNumberId: z.string().trim().max(40).regex(/^\d*$/, 'the phone number ID is digits only').default(''),
      /** Empty keeps the saved token; `clearToken` removes it. */
      accessToken: z.string().trim().max(600).default(''),
      clearToken: z.boolean().default(false),
      offerTextTemplate: templateName,
      offerImageTemplate: templateName,
      alertTextTemplate: templateName,
      alertImageTemplate: templateName,
      language: z.string().trim().max(12).regex(/^[A-Za-z_]*$/, 'language is a code such as en or en_US').default(''),
    })
    .optional(),
  currency: z.enum(CURRENCIES).optional(),
  alerts: z
    .object({
      branch: text(80).default(''),
      numbers: z.array(z.string().trim().max(40)).max(5, 'at most 5 numbers').default([]),
      approvals: z.boolean().default(true),
      lowStock: z.boolean().default(true),
    })
    .optional(),
})

export function saveSettings(db: DatabaseSync, actor: Actor, input: unknown): StoreSettings {
  if (actor.role !== 'owner') throw new StoreError(403, 'Only the owner can change store settings.')
  const data = parse(settingsSchema, input)
  if (data.currency) putSetting(db, 'currency', data.currency)
  if (data.alerts) {
    const numbers: string[] = []
    for (const raw of data.alerts.numbers.filter(Boolean)) {
      const number = normalizeWhatsAppNumber(raw)
      if (!number) throw new StoreError(400, `"${raw}" is not a valid WhatsApp number. Use the full number with country code, e.g. +92 300 1234567.`)
      if (!numbers.includes(number)) numbers.push(number)
    }
    putSetting(db, 'alerts', JSON.stringify({ ...data.alerts, numbers }))
  }
  if (data.whatsapp) {
    const { clearToken, accessToken, restaurantNumber: rawNumber, ...rest } = data.whatsapp
    const restaurantNumber = rawNumber ? normalizeWhatsAppNumber(rawNumber) : ''
    if (restaurantNumber === null) {
      throw new StoreError(400, `"${rawNumber}" is not a valid WhatsApp number. Use the full number with country code, e.g. +92 300 1234567.`)
    }
    const token = clearToken ? '' : accessToken || getWhatsAppConnection(db).accessToken
    putSetting(db, 'whatsapp', JSON.stringify({ ...rest, restaurantNumber, accessToken: token }))
  }
  return getSettings(db)
}

export type NotificationLog = { id: string; at: string; event: string; recipient: string; mode: string; status: string; message: string; error: string }

export function logNotification(db: DatabaseSync, entry: Omit<NotificationLog, 'id' | 'at'>) {
  db.prepare('INSERT INTO store_notifications (id, at, event, recipient, mode, status, message, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    randomUUID(),
    now(),
    entry.event,
    entry.recipient,
    entry.mode,
    entry.status,
    entry.message.slice(0, 1000),
    entry.error.slice(0, 300)
  )
  // Keep the log small.
  db.prepare('DELETE FROM store_notifications WHERE id NOT IN (SELECT id FROM store_notifications ORDER BY at DESC LIMIT 500)').run()
}

export function listNotifications(db: DatabaseSync, limit = 30): NotificationLog[] {
  return db.prepare('SELECT * FROM store_notifications ORDER BY at DESC LIMIT ?').all(limit) as NotificationLog[]
}

/**
 * Item screen in one step: save the item and, if the user typed how much is really in the store, send that as a
 * stock count. The owner's count applies at once; anyone else's waits for approval like every other count.
 */
export function saveItemWithQuantity(db: DatabaseSync, actor: Actor, id: string | undefined, input: unknown) {
  const item = saveItem(db, actor, id, input)
  const raw = (input as { actualQty?: unknown } | null)?.actualQty
  if (raw === undefined || raw === null || raw === '') return { item }
  const actualQty = parse(z.number().finite().min(0).max(MAX_QTY), raw)
  if (milli(actualQty) === milli(item.quantity)) return { item }
  const { request } = submitRequest(db, actor, {
    kind: 'count',
    note: id ? 'Quantity corrected from the item screen' : 'Opening stock',
    lines: [{ itemId: item.id, counted: actualQty }],
  })
  if (actor.role === 'owner') {
    approveRequest(db, actor, request.id, { note: 'Entered by owner' })
    return { item: toItem(itemRow(db, item.id)!), request: getRequest(db, request.id)!, applied: true }
  }
  return { item, request, applied: false }
}
