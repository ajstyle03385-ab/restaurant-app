import { useEffect, useState } from 'react'

/** After this many minutes with the bill at the table and no payment, the bill is shown as late. */
export const BILL_LATE_MINUTES = 15

export type BillOut = { minutes: number; late: boolean; label: string }

/**
 * A bill that was printed and is out with the waiter while the money has not reached the counter yet.
 * Null when the order is paid, or its bill was never printed (or went out of date because dishes were added).
 */
export function billOut(order: { billPrintedAt?: string }, paid: boolean, now: number): BillOut | null {
  if (paid || !order.billPrintedAt) return null
  const at = Date.parse(order.billPrintedAt)
  if (!Number.isFinite(at)) return null
  const minutes = Math.max(0, Math.floor((now - at) / 60000))
  const late = minutes >= BILL_LATE_MINUTES
  return { minutes, late, label: minutes < 1 ? 'just now' : minutes + ' min' }
}

/** The time now, refreshed every half minute, so "12 min" labels keep counting without anyone touching the screen. */
export function useNow(everyMs = 30000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs)
    return () => window.clearInterval(timer)
  }, [everyMs])
  return now
}
