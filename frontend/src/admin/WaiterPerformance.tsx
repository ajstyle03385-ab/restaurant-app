import { useEffect, useState } from 'react'
import DateRange from './DateRange'
import type { Dates } from './dates'
import { Trophy } from 'lucide-react'
import { localDate, money, type Order } from './model'
import { cancelledOrders, refundList } from './service'
import { usePayments } from './usePayments'
import { PERIODS, periodStart, type Period } from './top-dishes'
import { SLOW_MINUTES, waiterPerformance, type WaiterRow } from './waiter-performance'
import './WaiterPerformance.css'

type SortKey = 'salesCents' | 'orders' | 'averageBillCents' | 'averageServeMinutes' | 'cancelled'
const SORTS: { id: SortKey; label: string }[] = [
  { id: 'salesCents', label: 'Sales' },
  { id: 'orders', label: 'Orders' },
  { id: 'averageBillCents', label: 'Average bill' },
  { id: 'averageServeMinutes', label: 'Fastest serving' },
  { id: 'cancelled', label: 'Most cancelled' },
]

/** Refunds and cancelled orders as of the last refresh; they follow the same refresh signal as payments. */
function useRecords() {
  const [records, setRecords] = useState(() => ({ refunds: refundList(), cancelled: cancelledOrders() }))
  useEffect(() => {
    const load = () => setRecords({ refunds: refundList(), cancelled: cancelledOrders() })
    window.addEventListener('restaurant-payments-changed', load)
    return () => window.removeEventListener('restaurant-payments-changed', load)
  }, [])
  return records
}

function sortRows(rows: WaiterRow[], by: SortKey): WaiterRow[] {
  if (by === 'averageServeMinutes') {
    // Fastest first; waiters with nothing served yet go last.
    return [...rows].sort((a, b) => (a.averageServeMinutes ?? Infinity) - (b.averageServeMinutes ?? Infinity))
  }
  return [...rows].sort((a, b) => b[by] - a[by] || b.salesCents - a.salesCents)
}

/**
 * Waiter performance for the owner and managers: who sold how much, how many orders and guests they looked
 * after, how quickly they served ready food, and how many of their orders were cancelled.
 */
export default function WaiterPerformance({ orders }: { orders: Order[] }) {
  const { payments } = usePayments()
  const { refunds, cancelled } = useRecords()
  const [period, setPeriod] = useState<Period>('today')
  /** "Pick dates": a From–To range chosen on the calendar, instead of one of the fixed periods. */
  const [dates, setDates] = useState<Dates | null>(null)
  const [by, setBy] = useState<SortKey>('salesCents')

  const today = localDate(new Date().toISOString())
  // Picked dates: the period starts on the first day and everything after the last day is left out.
  const from = dates ? dates.from || null : periodStart(period, today)
  const until = <T,>(rows: T[], at: (row: T) => string) => (dates?.to ? rows.filter(row => localDate(at(row)) <= dates.to) : rows)
  const report = waiterPerformance(
    { orders: until(orders, o => o.created), payments: until(payments, p => p.created), refunds: until(refunds, r => r.created), cancelled: until(cancelled, c => c.cancelledAt) },
    from,
    localDate
  )
  const rows = sortRows(report.rows, by)
  const best = Math.max(1, ...report.rows.map(row => row.salesCents))
  const totals = {
    orders: report.rows.reduce((sum, row) => sum + row.orders, 0),
    guests: report.rows.reduce((sum, row) => sum + row.guests, 0),
    cancelled: report.rows.reduce((sum, row) => sum + row.cancelled, 0),
  }

  return (
    <section className="waiter-perf">
      <div className="module-header-bar">
        <div>
          <h2>Waiter performance</h2>
          <p>Sales, orders, serving speed and cancelled orders for each waiter. Serving time is from the kitchen marking an order ready to the waiter marking it served.</p>
        </div>
      </div>

      <div className="waiter-perf-filters">
        <div className="top-seg" role="group" aria-label="Period">
          {PERIODS.map(option => (
            <button key={option.id} type="button" className={!dates && period === option.id ? 'on' : ''} aria-pressed={!dates && period === option.id} onClick={() => { setDates(null); setPeriod(option.id) }}>
              {option.label}
            </button>
          ))}
          <button type="button" className={dates ? 'on' : ''} aria-pressed={Boolean(dates)} onClick={() => setDates(current => current || { from: today, to: today })}>
            Pick dates
          </button>
        </div>
        {dates && <DateRange value={dates} onChange={setDates} max={today} />}
        <label className="waiter-perf-sort">
          <span>Rank by</span>
          <select value={by} onChange={event => setBy(event.target.value as SortKey)}>
            {SORTS.map(option => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="waiter-perf-totals">
        <div>
          <span>Sales by all waiters</span>
          <strong>{money(report.totalSalesCents / 100)}</strong>
        </div>
        <div>
          <span>Orders</span>
          <strong>{totals.orders}</strong>
        </div>
        <div>
          <span>Guests</span>
          <strong>{totals.guests}</strong>
        </div>
        <div>
          <span>Cancelled orders</span>
          <strong>{totals.cancelled}</strong>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="waiter-perf-empty">No orders in this period yet.</p>
      ) : (
        <ol className="waiter-perf-list">
          {rows.map((row, index) => (
            <li key={row.id} className={index === 0 ? 'is-first' : ''}>
              <div className="waiter-perf-head">
                <span className="waiter-perf-rank">{index === 0 ? <Trophy size={15} /> : index + 1}</span>
                <div className="waiter-perf-name">
                  <strong>{row.name}</strong>
                  <small>
                    {row.orders} {row.orders === 1 ? 'order' : 'orders'} · {row.guests} guests · {row.items} dishes
                  </small>
                </div>
                <div className="waiter-perf-sales">
                  <strong>{money(row.salesCents / 100)}</strong>
                  <small>{row.share}% of sales</small>
                </div>
              </div>
              <div className="waiter-perf-bar" aria-hidden="true">
                <span style={{ width: `${Math.max(2, Math.round((row.salesCents / best) * 100))}%` }} />
              </div>
              <dl className="waiter-perf-facts">
                <div>
                  <dt>Average bill</dt>
                  <dd>{row.averageBillCents ? money(row.averageBillCents / 100) : '—'}</dd>
                </div>
                <div>
                  <dt>Serving time</dt>
                  <dd className={row.averageServeMinutes !== null && row.averageServeMinutes > SLOW_MINUTES ? 'is-warn' : ''}>
                    {row.averageServeMinutes === null ? '—' : `${row.averageServeMinutes} min`}
                  </dd>
                </div>
                <div>
                  <dt>Slow serves (over {SLOW_MINUTES} min)</dt>
                  <dd className={row.slowServes ? 'is-warn' : ''}>{row.slowServes}</dd>
                </div>
                <div>
                  <dt>Cancelled</dt>
                  <dd className={row.cancelled ? 'is-bad' : ''}>{row.cancelled ? `${row.cancelled} · ${money(row.cancelledCents / 100)}` : '0'}</dd>
                </div>
                <div>
                  <dt>Not paid yet</dt>
                  <dd>{row.unpaidCents ? money(row.unpaidCents / 100) : '—'}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
