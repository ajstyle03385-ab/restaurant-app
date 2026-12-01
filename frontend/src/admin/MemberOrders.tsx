import { useEffect, useState, type ReactNode } from 'react'
import { History, Utensils } from 'lucide-react'
import { money, type Entry, type Order } from './model'
import { mergeOrders, memberOrders, usualDishes } from './members'
import { fetchMemberOrders } from './service'

const PREVIEW = 3

/**
 * A member's saved order history: what they usually eat, the latest few orders, and the full list one tap away.
 * With `customer` the card also asks the server for older orders, since the screen itself only holds the last
 * few days; it asks again whenever the screen's own orders change, so a new order shows up at once.
 */
export default function MemberOrders({
  orders,
  customer,
  empty = 'No previous orders recorded yet.',
  action,
}: {
  /** Newest first (see memberOrders): the orders this screen already has. */
  orders: Order[]
  /** The member, to load their older orders from the server. */
  customer?: Entry
  empty?: string
  /** Extra button beside the heading, e.g. "Repeat Last Order". */
  action?: ReactNode
}) {
  const [showAll, setShowAll] = useState(false)
  const [older, setOlder] = useState<Order[]>([])
  const memberId = customer ? customer.values.memberId || customer.id : ''
  const phone = customer?.values.phone || ''
  const name = customer?.values.name || ''
  // Refetch when an order is added or changes on this screen (a new order for this member, for one).
  const localKey = orders.map(order => order.id + order.lines.length).join()

  useEffect(() => {
    if (!memberId) return
    let current = true
    fetchMemberOrders({ memberId, phone, name })
      .then(found => {
        if (current) setOlder(found)
      })
      // Offline or an older server: the card simply shows the orders this screen has.
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [memberId, phone, name, localKey])

  const all = customer && older.length ? mergeOrders(orders, memberOrders(older, customer)) : orders
  const usual = usualDishes(all)
  const shown = showAll ? all : all.slice(0, PREVIEW)
  const spent = all.reduce((sum, o) => sum + o.total, 0)

  return (
    <div className="crm-past-orders">
      {usual.length > 0 && (
        <div className="crm-usual" aria-label="Usually orders">
          <strong>
            <Utensils size={13} /> Usually orders
          </strong>
          <div className="crm-usual-list">
            {usual.map(dish => (
              <span key={dish.name} className="crm-usual-dish" title={`${dish.qty} ordered over ${dish.times} ${dish.times === 1 ? 'visit' : 'visits'}`}>
                {dish.name} <b>×{dish.qty}</b>
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="crm-past-head">
        <strong>
          <History size={13} /> Recent Orders ({all.length}
          {all.length ? ` · ${money(spent)}` : ''})
        </strong>
        {action}
      </div>
      <div className={'crm-past-list' + (showAll ? ' all' : '')}>
        {shown.map(po => (
          <div key={po.id} className="crm-past-row">
            <div>
              <span>
                <b>#{po.id.slice(0, 6).toUpperCase()}</b> ·{' '}
                {new Date(po.created).toLocaleString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                · {po.mode === 'Dine-in' ? 'Table ' + po.table : 'Takeaway'}
              </span>
              <p>{po.lines.map(l => `${l.qty}× ${l.name}`).join(', ')}</p>
            </div>
            <strong>{money(po.total)}</strong>
          </div>
        ))}
      </div>
      {!all.length && <small className="crm-no-orders">{empty}</small>}
      {all.length > PREVIEW && (
        <button type="button" className="crm-show-all" onClick={() => setShowAll(v => !v)}>
          {showAll ? 'Show less' : `Show all ${all.length} orders`}
        </button>
      )}
    </div>
  )
}
