import type { CancelledOrder, Order } from './model'
import type { Payment, Refund } from './payments'

/**
 * How each waiter did in a period: orders taken, guests, what their tables paid, how fast they carried
 * ready food to the table, and how many of their orders were cancelled. Worked out from the same orders,
 * payments, refunds and cancelled-order records the other reports use.
 */
export type WaiterRow = {
  id: string
  name: string
  /** Orders taken in the period (cancelled ones are counted separately). */
  orders: number
  guests: number
  /** Dishes punched. */
  items: number
  /** Paid bills of this waiter's orders, after refunds, in cents. */
  salesCents: number
  /** Net sales ÷ paid orders. */
  averageBillCents: number
  /** Value of orders not paid yet, in cents. */
  unpaidCents: number
  /** Minutes from "kitchen says ready" to "served", averaged over served orders; null when none. */
  averageServeMinutes: number | null
  /** Orders that waited more than SLOW_MINUTES at the pass. */
  slowServes: number
  cancelled: number
  cancelledCents: number
  /** Part of all waiters' net sales, 0–100. */
  share: number
}

/** Ready food waiting longer than this is counted as a slow serve. */
export const SLOW_MINUTES = 5

const minutesBetween = (from?: string, to?: string) => {
  if (!from || !to) return null
  const gap = (Date.parse(to) - Date.parse(from)) / 60000
  return Number.isFinite(gap) && gap >= 0 ? gap : null
}

export function waiterPerformance(
  input: { orders: Order[]; payments: Payment[]; refunds: Refund[]; cancelled: CancelledOrder[] },
  /** First day of the period (YYYY-MM-DD, restaurant local) or null for everything loaded. */
  from: string | null,
  dayOf: (iso: string) => string
): { rows: WaiterRow[]; totalSalesCents: number } {
  const rows = new Map<string, WaiterRow & { served: number; serveMinutes: number; paid: number }>()
  const rowOf = (order: Order) => {
    // Orders punched at the counter have no waiter; they are grouped so nothing is left out of the totals.
    const id = order.waiterId || 'counter'
    let row = rows.get(id)
    if (!row) {
      row = { id, name: order.waiterName || 'Counter / POS', orders: 0, guests: 0, items: 0, salesCents: 0, averageBillCents: 0, unpaidCents: 0, averageServeMinutes: null, slowServes: 0, cancelled: 0, cancelledCents: 0, share: 0, served: 0, serveMinutes: 0, paid: 0 }
      rows.set(id, row)
    }
    // The newest name wins, so a corrected name shows on the whole row.
    if (order.waiterName) row.name = order.waiterName
    return row
  }
  const inPeriod = (iso: string) => !from || dayOf(iso) >= from

  const paymentOf = new Map(input.payments.map(payment => [payment.orderId, payment]))
  const refunded = new Map<string, number>()
  for (const refund of input.refunds) refunded.set(refund.paymentId, (refunded.get(refund.paymentId) || 0) + refund.amountCents)

  for (const order of input.orders) {
    if (!inPeriod(order.created)) continue
    const row = rowOf(order)
    row.orders++
    row.guests += order.guests || 0
    row.items += order.lines.reduce((sum, line) => sum + line.qty, 0)
    const payment = paymentOf.get(order.id)
    if (payment) {
      row.salesCents += payment.amountCents - (refunded.get(payment.id) || 0)
      row.paid++
    } else {
      row.unpaidCents += Math.round(order.total * 100)
    }
    const wait = minutesBetween(order.readyAt, order.servedAt)
    if (wait !== null) {
      row.served++
      row.serveMinutes += wait
      if (wait > SLOW_MINUTES) row.slowServes++
    }
  }
  for (const record of input.cancelled) {
    if (!inPeriod(record.cancelledAt)) continue
    const row = rowOf(record.order)
    row.cancelled++
    row.cancelledCents += Math.round(record.order.total * 100)
  }

  const totalSalesCents = [...rows.values()].reduce((sum, row) => sum + row.salesCents, 0)
  return {
    totalSalesCents,
    rows: [...rows.values()]
      .map(({ served, serveMinutes, paid, ...row }) => ({
        ...row,
        averageBillCents: paid ? Math.round(row.salesCents / paid) : 0,
        averageServeMinutes: served ? Math.round((serveMinutes / served) * 10) / 10 : null,
        share: totalSalesCents > 0 ? Math.round((row.salesCents / totalSalesCents) * 100) : 0,
      }))
      .sort((a, b) => b.salesCents - a.salesCents || b.orders - a.orders || a.name.localeCompare(b.name)),
  }
}
