import { io, type Socket } from 'socket.io-client'
import { z } from 'zod'
import { orderListSchema, cancelledOrderSchema, orderKey, dataKey, dataSchema, ensurePkrWorkspace, type Order, type AdminData, type CancelledOrder } from './model'
import { paymentKey } from './payments'

export type RealtimeEvent = {
  type:
    | 'order:created'
    | 'order:advanced'
    | 'order:item-toggled'
    | 'order:waiter-called'
    | 'order:cancelled'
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

export async function refreshOrders(): Promise<Order[]> {
  ensureSocket()
  const data = await serviceRequest('orders')
  const orders = orderListSchema.parse(data.orders)
  localStorage.setItem(orderKey, JSON.stringify(orders))
  localStorage.setItem(paymentKey, JSON.stringify(data.payments))
  const cancelled = z.array(cancelledOrderSchema).safeParse(data.cancelled ?? [])
  if (cancelled.success) cancelledCache = cancelled.data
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

export async function sendToKitchen(order: Order) {
  await serviceRequest('orders', order)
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
