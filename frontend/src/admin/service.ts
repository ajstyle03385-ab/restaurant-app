import { io, type Socket } from 'socket.io-client'
import { z } from 'zod'
import { orderListSchema, cancelledOrderSchema, orderKey, dataSchema, workspaceRaw, putWorkspaceRaw, forgetWorkspace, ensurePkrWorkspace, keepOrders, forgetOrders, forgetTimeZone, type Order, type AdminData, type CancelledOrder, type Entry } from './model'
import { paymentKey, refundSchema, keepPayments, forgetPayments, type Refund } from './payments'

export type RealtimeEvent = {
  type:
    | 'order:created'
    | 'order:advanced'
    | 'order:item-toggled'
    | 'order:waiter-called'
    | 'order:cancelled'
    | 'order:refunded'
    | 'order:bill-requested'
    | 'order:bill-printed'
    | 'order:items-added'
    | 'order:paid'
    | 'workspace:updated'
    | 'store:submitted'
    | 'store:reviewed'
    | 'store:updated'
    | 'menu:availability'
    | 'cash:updated'
    | 'hr:updated'
    /** Made on the device itself, from the clock: a booking is about to start, is due, or the guest is late. */
    | 'booking:reminder'
  /** For alerts with their own heading (booking reminders). */
  title?: string
  itemId?: number
  /** The restaurant it happened in; screens of another branch never get it. */
  branch?: string
  /** Roles that should see a toast for this event; everyone when omitted. */
  audience?: string[]
  /** The one waiter this alert is for; other waiters do not get it. Managers still do. */
  forUser?: string
  orderId?: string
  /** Kitchen stations this event is about (new work for them, or the station that changed). */
  stations?: string[]
  /** What happened at that station: Preparing, Ready or PickedUp. */
  stationStatus?: string
  /** The station's dishes should be served now, without waiting for the rest of the order. */
  serveNow?: boolean
  table?: string
  status?: string
  actorName?: string
  actorRole?: string
  message?: string
  timestamp: string
}

let socket: Socket | null = null
const listeners = new Set<(event: RealtimeEvent) => void>()

function ensureSocket() {
  if (typeof window === 'undefined') return null
  if (!socket) {
    socket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      withCredentials: true,
    })
    socket.on('restaurant:event', (payload: RealtimeEvent) => {
      // Every restaurant of the company shares one server; a screen only reacts to its own branch.
      if (payload.branch && session.branch && payload.branch !== session.branch) return
      for (const listener of listeners) {
        try {
          listener(payload)
        } catch {
          // ignore listener errors
        }
      }
      window.dispatchEvent(new CustomEvent('restaurant-realtime-event', { detail: payload }))
    })
    // The server refuses a socket that is not signed in (opened on the sign-in page, or the sign-in ended).
    // Socket.IO does not retry a refusal by itself, so try again shortly; screens keep polling meanwhile.
    socket.on('connect_error', () => {
      const current = socket
      if (current && !current.active) window.setTimeout(() => current.connect(), 5000)
    })
  }
  return socket
}

export function subscribeRealtime(callback: (event: RealtimeEvent) => void): () => void {
  ensureSocket()
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
  }
}

export async function serviceRequest(path: string, body?: unknown) {
  const response = await fetch('/api/auth/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const data = await response.json().catch(() => ({ error: 'Server unavailable. Check your connection.' }))
  // The sign-in ended (8-hour limit, blocked login, or the server restarted in demo mode): Auth.tsx shows the
  // sign-in page instead of leaving the screen stuck on a "connection lost" message.
  if (response.status === 401) window.dispatchEvent(new Event('restaurant-signed-out'))
  if (!response.ok) throw new Error(data.error || 'Unable to reach the restaurant server.')
  return data
}

// ---------------------------------------------------------------- who is signed in, and where

const session = { branch: '', demo: false }
/** Set by Auth.tsx once the sign-in is known: the branch being worked in, and whether this is the demo. */
export function setSession(next: { branch: string; demo: boolean }) {
  if (next.branch !== session.branch) {
    latest = null
    forgetServerCopy()
  }
  session.branch = next.branch
  session.demo = next.demo
  // Just signed in: join the live updates now instead of waiting for the retry.
  if (socket && !socket.connected) socket.connect()
}
/** True on the demo install (sample data, one-click stations). A real restaurant never sees demo wording. */
export const isDemoMode = () => session.demo
export const activeBranch = () => session.branch

const branchKey = 'restaurant-branch'
/**
 * Menu, orders and payments are cached in this browser. They belong to one branch, so when the branch
 * changes (the owner switched, or another person signed in on this tablet) the cache is thrown away.
 * Returns true when it was cleared.
 */
export function claimBranchCache(branch: string): boolean {
  if (localStorage.getItem(branchKey) === branch) return false
  forgetWorkspace()
  for (const key of [orderKey, paymentKey, 'restaurant-kds-station-view']) localStorage.removeItem(key)
  localStorage.setItem(branchKey, branch)
  latest = null
  forgetOrders()
  forgetPayments()
  forgetServerCopy()
  return true
}

/**
 * How far back this screen needs orders. Order-taking screens need only today (0 = the server's live window);
 * the cashier and the admin ask for more. Changing it refetches.
 */
let historyDays = 0
export function setHistoryDays(days: number) {
  if (days === historyDays) return
  historyDays = days
  latest = null
}

/**
 * A report was asked for dates older than what this screen holds: fetch back to that day (13 months at most).
 * It never shortens the history a screen already asked for.
 */
export function needHistoryFrom(day: string) {
  const start = Date.parse(day + 'T00:00:00')
  if (!Number.isFinite(start)) return
  const days = Math.min(400, Math.ceil((Date.now() - start) / 86_400_000) + 1)
  if (days > historyDays) setHistoryDays(days)
}

/** The last full answer from the server, so "nothing changed" answers cost nothing. */
let latest: { version: number; orders: Order[]; payments: unknown[]; fullAt: number } | null = null
/** Which saved menu this device holds. The server sends the menu again only when its number moved on. */
let menuVersion: number | null = null
/** Now and then the whole list is fetched afresh, so a screen left open all week never drifts or grows. */
const FULL_EVERY_MS = 10 * 60_000

const idOf = (row: unknown) => String((row as { id?: unknown })?.id ?? '')
/** Rows already held, with the changed ones replaced or added. */
function mergeById<T>(held: T[], changed: T[], key: (row: T) => string): T[] {
  if (!changed.length) return held
  const all = new Map(held.map(row => [key(row), row]))
  for (const row of changed) all.set(key(row), row)
  return [...all.values()]
}

export async function refreshOrders(): Promise<Order[]> {
  ensureSocket()
  const asked = historyDays
  const base = latest && Date.now() - latest.fullAt < FULL_EVERY_MS ? latest : null
  const data = await serviceRequest(
    'orders?days=' + asked + (base ? '&d=1&v=' + base.version : '') + (menuVersion !== null && serverCopy.known ? '&w=' + menuVersion : '')
  )
  if (data.unchanged && latest) return latest.orders
  // A reply that crossed a branch switch or a longer history request is not kept as "the latest".
  const current = asked === historyDays && (!data.branch || !session.branch || data.branch === session.branch)
  let orders: Order[]
  if (data.delta) {
    // Only what changed since the version this screen holds. An answer that arrives after a newer one
    // (two refreshes crossed) is dropped: merging it would put older rows over newer ones.
    if (!base || latest !== base || !current || typeof data.version !== 'number') return latest ? latest.orders : []
    const changed = orderListSchema.parse(data.orders)
    const gone = z.array(cancelledOrderSchema).safeParse(data.cancelled ?? [])
    const goneIds = new Set(gone.success ? gone.data.map(record => record.order.id) : [])
    orders = base.orders
    if (changed.length || goneIds.size) {
      orders = mergeById(base.orders, changed, order => order.id).filter(order => !goneIds.has(order.id))
      if (changed.some(order => !base.orders.some(known => known.id === order.id))) orders.sort((a, b) => a.created.localeCompare(b.created))
    }
    const payments = mergeById(base.payments, Array.isArray(data.payments) ? (data.payments as unknown[]) : [], idOf)
    latest = { version: data.version, orders, payments, fullAt: base.fullAt }
    keepOrders(orders)
    if (payments !== base.payments) keepPayments(payments)
    if (gone.success && gone.data.length) cancelledCache = mergeById(cancelledCache, gone.data, record => record.order.id).sort((a, b) => b.cancelledAt.localeCompare(a.cancelledAt))
    const refunds = z.array(refundSchema).safeParse(data.refunds ?? [])
    if (refunds.success && refunds.data.length) refundCache = mergeById(refundCache, refunds.data, refund => refund.id)
  } else {
    if (latest && typeof data.version === 'number' && data.version < latest.version && current) return latest.orders
    orders = orderListSchema.parse(data.orders)
    const payments = Array.isArray(data.payments) ? (data.payments as unknown[]) : []
    if (current) latest = typeof data.version === 'number' ? { version: data.version, orders, payments, fullAt: Date.now() } : null
    keepOrders(orders)
    keepPayments(payments)
    const cancelled = z.array(cancelledOrderSchema).safeParse(data.cancelled ?? [])
    if (cancelled.success) cancelledCache = cancelled.data
    const refunds = z.array(refundSchema).safeParse(data.refunds ?? [])
    if (refunds.success) refundCache = refunds.data
  }
  if (data.workspaceSame) {
    // The menu this device holds is still the saved one: nothing to read or store.
  } else if (data.workspace) {
    const parsedWorkspace = dataSchema.safeParse(data.workspace)
    if (parsedWorkspace.success) {
      menuVersion = typeof data.workspaceVersion === 'number' ? data.workspaceVersion : null
      const workspace = ensurePkrWorkspace(parsedWorkspace.data)
      serverSent(parsedWorkspace.data)
      // Older dollar workspaces are converted once and pushed back so every station agrees.
      if (workspace !== parsedWorkspace.data) void syncWorkspaceToServer(workspace).catch(() => {})
      else storeWorkspace(workspace)
    }
  } else {
    // Nothing saved on the server yet: a new branch. The first save sends everything.
    serverSent(null)
  }
  window.dispatchEvent(new Event('restaurant-payments-changed'))
  return orders
}

/**
 * One member's orders however old, newest first (at most 40). The screens only hold the last few days, so the
 * member card asks for this to show everything the guest has had.
 */
export async function fetchMemberOrders(member: { memberId: string; phone?: string; name?: string }): Promise<Order[]> {
  const data = await serviceRequest('orders/member', member)
  return orderListSchema.parse(data.orders)
}

let refundCache: Refund[] = []
/** Refunds as of the last refresh. Changes are announced with the "restaurant-payments-changed" event. */
export const refundList = () => refundCache
/** How much of a payment has been given back so far, in cents. */
export const refundedCents = (paymentId: string) => refundCache.filter(refund => refund.paymentId === paymentId).reduce((sum, refund) => sum + refund.amountCents, 0)

/** Owner or manager gives money back on a paid bill (all of it or a part), with a reason. */
export async function refundOrder(orderId: string, amount: string, reason: string, brand?: string, id: string = crypto.randomUUID()) {
  // `brand`: on a bill shared by several restaurants, the one whose sale is given back (the server requires it).
  await serviceRequest('orders/' + encodeURIComponent(orderId) + '/refund', { id, amount, reason, ...(brand ? { brand } : {}) })
  latest = null
  return refreshOrders()
}

// ---------------------------------------------------------------- shifts and the cash drawer

export type MethodTotals = { Cash: number; Card: number; Online: number }
export type BrandTotals = { id: string; name: string; bills: number; salesCents: number; refundsCents: number; netCents: number }
export type ShiftTotals = {
  openedAt: string
  orders: number
  salesCents: MethodTotals
  refundsCents: MethodTotals
  /** The same money per restaurant when several share the place (empty otherwise). One drawer, separate accounts. */
  brands?: BrandTotals[]
  cashAddedCents: number
  cashRemovedCents: number
  cancelledOrders: number
  cancelledValueCents: number
  /** What the drawer should hold right now. */
  expectedCashCents: number
}
export type Shift = ShiftTotals & { id: string; closedAt: string; closedBy: string; closedByRole: string; note: string; countedCashCents: number; differenceCents: number }
export type CashMovement = { id: string; type: 'add' | 'remove'; amountCents: number; reason: string; note: string; by: string; byRole: string; at: string }

/** The shift running now and the closed ones (cashier: last 3; owner and manager: last 60). */
export const getShift = (): Promise<{ current: ShiftTotals; shifts: Shift[] }> => serviceRequest('shift')
/** Closes the shift with the cash counted in the drawer (e.g. "12500" or "12500.50"). */
export const closeShift = (counted: string, note = '', id: string = crypto.randomUUID()): Promise<{ shift: Shift; current: ShiftTotals }> =>
  serviceRequest('shift/close', { id, counted, note })
/** Owner and manager: every cash movement, newest first, and what the drawer holds. */
export const getCashBook = (): Promise<{ movements: CashMovement[]; cashInHandCents: number }> => serviceRequest('cash')
/** Owner or manager puts cash in or takes cash out, always with a reason. */
export const moveCash = (type: 'add' | 'remove', amount: string, reason: string, note = '', id: string = crypto.randomUUID()): Promise<{ movements: CashMovement[]; cashInHandCents: number }> =>
  serviceRequest('cash', { id, type, amount, reason, note })

// ---------------------------------------------------------------- branches

export type Branch = { id: string; name: string; active: boolean; createdAt: string }
export type BranchFigures = {
  id: string
  name: string
  logo: string
  orders: number
  salesCents: MethodTotals
  refundsCents: MethodTotals
  brands?: BrandTotals[]
  totalSalesCents: number
  totalRefundsCents: number
  netSalesCents: number
  cancelledOrders: number
  cancelledValueCents: number
  openOrders: number
  cashInHandCents: number
}
export type BranchSummary = {
  period: 'today' | '7d' | '30d'
  branches: BranchFigures[]
  total: { orders: number; totalSalesCents: number; totalRefundsCents: number; netSalesCents: number; cancelledOrders: number; cancelledValueCents: number; openOrders: number; cashInHandCents: number }
}
export const getBranches = (): Promise<{ branches: Branch[] }> => serviceRequest('branches')
/** Tells the top bar that the list of branches changed, so its switcher shows the new one at once. */
const branchesChanged = <T>(result: T) => {
  window.dispatchEvent(new Event('restaurant-branches-changed'))
  return result
}
export const createBranch = (name: string): Promise<{ branch: Branch }> => serviceRequest('branches', { name }).then(branchesChanged)
export const updateBranch = (id: string, change: { name?: string; active?: boolean }): Promise<{ branch: Branch }> =>
  serviceRequest('branches/' + encodeURIComponent(id), change).then(branchesChanged)
/** Owner only: every open branch's figures for today, 7 days or 30 days, and the company total. */
export const getBranchSummary = (period: BranchSummary['period']): Promise<BranchSummary> => serviceRequest('branches/summary?period=' + period)
/** Owner moves to another restaurant. The page reloads so every screen starts clean in that branch. */
export async function switchBranch(id: string) {
  await serviceRequest('branch', { branch: id })
  claimBranchCache(id)
  window.location.reload()
}

let cancelledCache: CancelledOrder[] = []
/** Cancelled orders as of the last refresh, newest first. Changes are announced with `restaurant-payments-changed`. */
export const cancelledOrders = () => cancelledCache

/** Cancels an order with a reason. It leaves the live orders and is kept in the cancelled-orders record. */
export async function cancelSharedOrder(orderId: string, reason: string) {
  await serviceRequest('orders/' + encodeURIComponent(orderId) + '/cancel', { reason })
  return refreshOrders()
}

// ---------------------------------------------------------------- saving the menu, settings, guests, bookings

/** The workspace as the server holds it, as far as this device knows. `known` is false until the first answer. */
let serverCopy: { known: boolean; data: AdminData | null } = { known: false, data: null }
/** Copies the server replaced in the last few seconds: a screen may still be showing one of them. */
let replaced: { data: AdminData | null; at: number }[] = []
const STALE_MS = 8000

function forgetServerCopy() {
  menuVersion = null
  serverCopy = { known: false, data: null }
  replaced = []
}
function serverSent(workspace: AdminData | null) {
  const now = Date.now()
  if (serverCopy.known) replaced = [...replaced.filter(copy => now - copy.at < STALE_MS), { data: serverCopy.data, at: now }].slice(-4)
  serverCopy = { known: true, data: workspace }
}
/** Puts a workspace in this browser's storage, where every screen reads it from. */
function storeWorkspace(workspace: AdminData) {
  try {
    const raw = JSON.stringify(workspace)
    if (workspaceRaw() === raw) return
    putWorkspaceRaw(raw)
    forgetTimeZone()
  } catch {
    // Storage is full or off: the screens keep what they have until the next refresh.
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
type ListChange = { upsert: (Entry & { after?: string })[]; remove: string[] }
export type WorkspaceChanges = { settings?: Record<string, unknown>; records?: Record<string, ListChange>; demoSeedVersion?: number }

/**
 * What this device changed: the records and settings in `next` that differ from the server's copy. A value that
 * equals a copy the server replaced a moment ago is not an edit, it is that older copy still on the screen
 * (another tablet saved in the meantime), and is left out so it does not undo the other tablet's work.
 */
export function workspaceChanges(next: AdminData, base: AdminData | null, older: (AdminData | null)[] = []): WorkspaceChanges {
  const changes: WorkspaceChanges = {}
  const records: Record<string, ListChange> = {}
  for (const list of new Set([...Object.keys(next.records), ...Object.keys(base?.records || {})])) {
    const mine = next.records[list] || []
    const before = new Map((base?.records[list] || []).map(entry => [entry.id, entry]))
    const was = (copy: AdminData | null, id: string) => copy?.records[list]?.find(entry => entry.id === id)
    const upsert = mine
      .map((entry, index) => ({ entry, after: mine[index - 1]?.id }))
      .filter(({ entry }) => !same(before.get(entry.id), entry) && !older.some(copy => same(was(copy, entry.id), entry)))
      .map(({ entry, after }) => (before.has(entry.id) || !after ? entry : { ...entry, after }))
    const kept = new Set(mine.map(entry => entry.id))
    const remove = [...before.keys()].filter(id => !kept.has(id) && !older.some(copy => !was(copy, id)))
    if (upsert.length || remove.length) records[list] = { upsert, remove }
  }
  if (Object.keys(records).length) changes.records = records
  const settings: Record<string, unknown> = {}
  const now = next.settings as Record<string, unknown>
  const then = (base?.settings || {}) as Record<string, unknown>
  for (const key of new Set([...Object.keys(now), ...Object.keys(then)])) {
    if (same(now[key], then[key])) continue
    if (older.some(copy => copy && same((copy.settings as Record<string, unknown>)[key], now[key]))) continue
    settings[key] = now[key] === undefined ? null : now[key]
  }
  if (Object.keys(settings).length) changes.settings = settings
  if (next.demoSeedVersion !== undefined && next.demoSeedVersion !== base?.demoSeedVersion) changes.demoSeedVersion = next.demoSeedVersion
  return changes
}

/**
 * Saves what this device changed in the workspace. Throws when it could not be saved, and then the screen goes
 * back to what the server really holds, so nothing looks saved that is not.
 */
export async function syncWorkspaceToServer(workspace: AdminData): Promise<void> {
  if (!serverCopy.known) {
    throw new Error('Not connected to the restaurant server yet. Wait a moment and save again.')
  }
  const now = Date.now()
  const changes = workspaceChanges(workspace, serverCopy.data, replaced.filter(copy => now - copy.at < STALE_MS).map(copy => copy.data))
  if (!changes.records && !changes.settings && changes.demoSeedVersion === undefined) return
  try {
    const data = await serviceRequest('workspace/changes', changes)
    const saved = dataSchema.safeParse(data.workspace)
    if (saved.success) {
      // This device now shows exactly what the server holds: nothing on it is an older copy any more.
      serverCopy = { known: true, data: saved.data }
      replaced = []
      storeWorkspace(saved.data)
    }
    // The next refresh takes the full answer, so every list on screen follows.
    latest = null
  } catch (error) {
    if (serverCopy.data) storeWorkspace(serverCopy.data)
    window.dispatchEvent(new Event('restaurant-workspace-changed'))
    throw new Error('Not saved: ' + (error instanceof Error ? error.message : 'the server could not be reached.') + ' Check the connection and do it again.', { cause: error })
  }
}

const deviceKey = 'restaurant-device-name'
/**
 * This tablet's or PC's own name ("Tablet 3", "Counter PC"), kept in this browser. It travels with every order
 * sent from here, so the owner can see which device an order came from. A new device names itself once.
 */
export function deviceName(): string {
  let name = localStorage.getItem(deviceKey) || ''
  if (!name) {
    name = 'Device-' + Math.random().toString(36).slice(2, 6).toUpperCase()
    localStorage.setItem(deviceKey, name)
  }
  return name
}
export function setDeviceName(name: string) {
  const clean = name.trim().slice(0, 40)
  if (clean) localStorage.setItem(deviceKey, clean)
}

export async function sendToKitchen(order: Order) {
  await serviceRequest('orders', { ...order, device: deviceName() })
  return refreshOrders()
}

/**
 * Moves an order forward. Kitchen screens pass their station ticket so only that station's part moves;
 * without it the whole order moves (waiter "served", admin, one-kitchen restaurants).
 */
export async function advanceSharedOrder(order: Order, ticket?: { id: string; status: string }) {
  await serviceRequest('orders/' + encodeURIComponent(order.id) + '/advance', {
    expected: ticket?.status ?? order.status,
    station: ticket?.id,
  })
  return refreshOrders()
}

/** Waiter collected one station's dishes (drinks from the bar) while the rest of the order is still cooking. */
export async function pickUpStation(orderId: string, stationId: string) {
  await serviceRequest('orders/' + encodeURIComponent(orderId) + '/advance', { expected: 'Ready', station: stationId })
  return refreshOrders()
}

/**
 * Asks once for permission to show notifications on this tablet. Must be called from a tap (a button).
 * Notifications need HTTPS or localhost; vibration works on Android tablets and phones.
 */
export async function enableDeviceAlerts(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  try {
    // Android only shows notifications through a service worker.
    await navigator.serviceWorker?.register('/alert-sw.js')
  } catch {
    // Without it desktop browsers still show notifications directly.
  }
  try {
    return Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  } catch {
    return 'unsupported'
  }
}

/** Buzzes the tablet and shows a notification (when allowed), so staff notice even when not looking at the screen. */
export function alertDevice(title: string, body: string, tag?: string) {
  // Three firm buzzes: felt in a pocket or on a tray stand. iPads and iPhones have no vibration for web pages.
  const buzz = [300, 120, 300, 120, 450]
  try {
    navigator.vibrate?.(buzz)
  } catch {
    // Not every device can vibrate.
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  // The same buzz rides on the notification, so an Android tablet shakes even when this tab is in the background.
  const options = { body, tag, renotify: Boolean(tag), icon: '/favicon.svg', vibrate: buzz, silent: false } as NotificationOptions
  const direct = () => {
    try {
      new Notification(title, options)
    } catch {
      // Android refuses notifications that do not come from a service worker.
    }
  }
  const worker = navigator.serviceWorker
  if (!worker) return direct()
  worker
    .getRegistration()
    .then(registration => (registration ? registration.showNotification(title, options) : direct()))
    .catch(direct)
}

export async function toggleSharedOrderItem(orderId: string, lineId: number) {
  await serviceRequest('orders/' + encodeURIComponent(orderId) + '/toggle-item', { lineId })
  return refreshOrders()
}

/** Kitchen rings the bell for one finished dish: the waiter is told to take it to the table now. */
export async function callWaiterForItem(orderId: string, lineId: number) {
  await serviceRequest('orders/' + encodeURIComponent(orderId) + '/call-waiter', { lineId })
  return refreshOrders()
}

export async function requestSharedOrderBill(orderId: string, requested = true) {
  await serviceRequest('orders/' + encodeURIComponent(orderId) + '/request-bill', { requested })
  return refreshOrders()
}

/** The counter printed a table's bill: its waiter is told to come and carry it. Never worth failing a print over. */
export function tellBillPrinted(orderId: string) {
  void serviceRequest('orders/' + encodeURIComponent(orderId) + '/bill-printed', {}).catch(() => undefined)
}

export async function appendItemsToOrder(orderId: string, lines: Order['lines'], note?: string) {
  await serviceRequest('orders/' + encodeURIComponent(orderId) + '/add-items', { lines, note })
  return refreshOrders()
}

let chimeChannel: AudioContext | null = null

export function playNotificationChime(type: 'ready' | 'new' | 'bill' = 'ready') {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    // One sound channel for the whole session. A new one for every chime was slow to open, and a browser
    // allows only a handful, after which the bell went silent.
    const ctx = (chimeChannel ??= new AudioCtx())
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)
    gain.gain.value = 0.14
    if (type === 'ready') {
      osc.frequency.setValueAtTime(880, ctx.currentTime)
      osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.16)
      osc.start()
      osc.stop(ctx.currentTime + 0.38)
    } else if (type === 'new') {
      osc.frequency.setValueAtTime(587.33, ctx.currentTime)
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15)
      osc.start()
      osc.stop(ctx.currentTime + 0.35)
    } else {
      osc.frequency.setValueAtTime(783.99, ctx.currentTime)
      osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.15)
      osc.start()
      osc.stop(ctx.currentTime + 0.35)
    }
  } catch {
    // Ignore audio context autoplay restrictions until user interaction
  }
}
