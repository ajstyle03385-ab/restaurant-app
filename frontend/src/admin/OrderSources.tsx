import { useState } from 'react'
import { MonitorSmartphone } from 'lucide-react'
import { money, restaurantTimeZone, type Order } from './model'
import './OrderSources.css'

const ROLE: Record<string, string> = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', waiter: 'Waiter', kitchen: 'Kitchen', store: 'Store' }
const placeOf = (order: Order) => (order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway')

/**
 * Who sent each order and from which device: for the owner and managers, to settle "who punched this?".
 * The user comes from the sign-in; the device name is the one given to that tablet or PC (bell menu → This device).
 */
export default function OrderSources({ orders }: { orders: Order[] }) {
  const [filter, setFilter] = useState('')
  const [all, setAll] = useState(false)
  const newest = [...orders].sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
  const wanted = filter.trim().toLowerCase()
  const matching = wanted
    ? newest.filter(order => [placeOf(order), order.id.slice(0, 6), order.waiterName || '', order.device || ''].join(' ').toLowerCase().includes(wanted))
    : newest
  const shown = all ? matching : matching.slice(0, 10)
  const when = (iso: string) =>
    new Date(iso).toLocaleString('en-US', { timeZone: restaurantTimeZone(), month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

  return (
    <div className="exec-panel order-sources">
      <div className="exec-panel-header">
        <div>
          <h2>Who sent each order</h2>
          <p>The user and the device every order came from. Name a tablet in its bell menu, under "This device".</p>
        </div>
        <input className="order-sources-search" aria-label="Search by table, user or device" placeholder="Table, user or device…" value={filter} onChange={event => setFilter(event.target.value)} />
      </div>
      {!matching.length ? (
        <p className="empty-subtext">{orders.length ? 'No order matches.' : 'No orders yet.'}</p>
      ) : (
        <div className="order-sources-wrap">
          <table className="order-sources-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Table / order</th>
                <th>Sent by</th>
                <th>Device</th>
                <th>Status</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(order => (
                <tr key={order.id}>
                  <td>{when(order.created)}</td>
                  <td>
                    <strong>{placeOf(order)}</strong> <span className="order-sources-id">#{order.id.slice(0, 6).toUpperCase()}</span>
                  </td>
                  <td>
                    {order.waiterName || 'Unknown'}
                    {order.waiterRole && <span className="order-sources-role">{ROLE[order.waiterRole] || order.waiterRole}</span>}
                  </td>
                  <td>
                    {order.device ? (
                      <span className="order-sources-device">
                        <MonitorSmartphone size={14} /> {order.device}
                      </span>
                    ) : (
                      <span className="order-sources-none">Not recorded</span>
                    )}
                  </td>
                  <td>{order.status === 'Completed' ? 'Served' : order.status}</td>
                  <td className="num">{money(order.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {matching.length > 10 && (
        <button type="button" className="top-dishes-more" onClick={() => setAll(!all)}>
          {all ? 'Show latest 10 only' : `Show all ${matching.length}`}
        </button>
      )}
    </div>
  )
}
