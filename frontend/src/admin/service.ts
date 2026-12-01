import { io, type Socket } from 'socket.io-client'
import { z } from 'zod'
import { orderListSchema, cancelledOrderSchema, orderKey, dataKey, dataSchema, ensurePkrWorkspace, type Order, type AdminData, type CancelledOrder } from './model'
import { paymentKey, refundSchema, type Refund } from './payments'

export type RealtimeEvent = {
  type:
    | 'order:created'
    | 'order:advanced'
    | 'order:item-toggled'
    | 'order:waiter-called'
    | 'order:cancelled'
    | 'order:refunded'
    | 'order:bill-requested'
    | 'order:items-added'
    | 'order:paid'
    | 'workspace:updated'
    | 'store:submitted'
    | 'store:reviewed'
    | 'store:updated'
    | 'menu:availability'
    | 'cash:updated'
  itemId?: number
  /** The restaurant it happened in; screens of another branch never get it. */
  branch?: string
  /** Roles that should see a toast for this event; everyone when omitted. */
  audience?: string[]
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
  if (next.branch !== session.branch) latest = null
  session.branch = next.branch
  session.demo = next.demo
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
  for (const key of [dataKey, orderKey, paymentKey, 'restaurant-kds-station-view']) localStorage.removeItem(key)
  localStorage.setItem(branchKey, branch)
  latest = null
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

/** The last full answer from the server, so "nothing changed" answers cost nothing. */
let latest: { version: number; orders: Order[] } | null = null

export async function refreshOrders(): Promise<Order[]> {
  ensureSocket()
  const asked = historyDays
  const data = await serviceRequest('orders?days=' + asked + (latest ? '&v=' + latest.version : ''))
  if (data.unchanged && latest) return latest.orders
  const orders = orderListSchema.parse(data.orders)
  // A reply that crossed a branch switch or a longer history request is not kept as "the latest".
  if (asked === historyDays && (!data.branch || !session.branch || data.branch === session.branch)) {
    latest = typeof data.version === 'number' ? { version: data.version, orders } : null
  }
  localStorage.setItem(orderKey, JSON.stringify(orders))
  localStorage.setItem(paymentKey, JSON.stringify(data.payments))
  const cancelled = z.array(cancelledOrderSchema).safeParse(data.cancelled ?? [])
  if (cancelled.success) cancelledCache = cancelled.data
  const refunds = z.array(refundSchema).safeParse(data.refunds ?? [])
  if (refunds.success) refundCache = refunds.data
  if (data.workspace) {
    const parsedWorkspace = dataSchema.safeParse(data.workspace)
    if (parsedWorkspace.success) {
      const workspace = ensurePkrWorkspace(parsedWorkspace.data)
      // Older dollar workspaces are converted once and pushed back so every station agrees.
      if (workspace !== parsedWorkspace.data) void syncWorkspaceToServer(workspace)
      const nextRaw = JSON.stringify(workspace)
      if (localStorage.getItem(dataKey) !== nextRaw) {
        localStorage.setItem(dataKey, nextRaw)
      }
    }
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

export async function syncWorkspaceToServer(workspace: AdminData): Promise<void> {
  try {
    await serviceRequest('workspace', workspace)
  } catch {
    // Keep local storage working even if current role is not owner/manager or offline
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
  try {
    navigator.vibrate?.([220, 90, 220])
  } catch {
    // Not every device can vibrate.
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const options = { body, tag, renotify: Boolean(tag), icon: '/favicon.svg' } as NotificationOptions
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

export async function appendItemsToOrder(orderId: string, lines: Order['lines'], note?: string) {
  await serviceRequest('orders/' + encodeURIComponent(orderId) + '/add-items', { lines, note })
  return refreshOrders()
}

export function playNotificationChime(type: 'ready' | 'new' | 'bill' = 'ready') {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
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
