import type { Order } from './model'

export type TableTimerState = {
  /** When the first order for the seated table was sent to the kitchen. */
  startedAt: number
  /** Set once the bill has been sent to the cashier; the timer stops here. */
  stoppedAt?: number
  /** waiting = food not yet at the table (red), served = guests have their food (green). */
  phase: 'waiting' | 'served'
}

/**
 * Timer for a dine-in table: starts when the order goes to the kitchen, is red until every order is
 * served, then green, and stops when the bill is sent to the cashier. Pass only unpaid orders.
 */
export function tableTimerState(tableOrders: Order[]): TableTimerState | null {
  if (!tableOrders.length) return null
  const startedAt = Math.min(...tableOrders.map(o => Date.parse(o.created)))
  const phase = tableOrders.every(o => o.status === 'Completed') ? 'served' : 'waiting'
  const billSent = tableOrders.every(o => o.billRequested)
  const stoppedAt = billSent
    ? Math.max(...tableOrders.map(o => Date.parse(o.billRequestedAt || o.created)))
    : undefined
  return { startedAt, stoppedAt, phase }
}

export function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(h ? 2 : 1, '0')
  return `${h ? h + ':' : ''}${mm}:${String(s).padStart(2, '0')}`
}
