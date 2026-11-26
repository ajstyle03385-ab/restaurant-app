import { useEffect, useState } from 'react'
import { Timer } from 'lucide-react'
import type { Order } from './model'
import { formatElapsed, tableTimerState } from './table-timer'
import './bookings.css'

/** Live-ticking table timer badge. Renders nothing for a free table. */
export default function TableTimer({ orders, compact = false }: { orders: Order[]; compact?: boolean }) {
  const state = tableTimerState(orders)
  const [now, setNow] = useState(() => Date.now())
  const running = Boolean(state && !state.stoppedAt)

  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [running])

  if (!state) return null
  const elapsed = (state.stoppedAt ?? now) - state.startedAt
  const label = state.stoppedAt ? 'Bill sent' : state.phase === 'waiting' ? 'Waiting for food' : 'Food served'
  return (
    <span
      className={'table-timer ' + (state.stoppedAt ? 'stopped ' : '') + state.phase}
      title={`Table occupied since ${new Date(state.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
      role="timer"
      aria-label={`${label}, ${formatElapsed(elapsed)} at table`}
    >
      <Timer size={compact ? 11 : 13} aria-hidden="true" />
      <b>{formatElapsed(elapsed)}</b>
      {!compact && <small>{label}</small>}
    </span>
  )
}
