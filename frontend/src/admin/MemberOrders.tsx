import { useState, type ReactNode } from 'react'
import { History } from 'lucide-react'
import { money, type Order } from './model'

const PREVIEW = 3

/** A member's saved order history: the latest few orders, with the full list one tap away. */
export default function MemberOrders({
  orders,
  empty = 'No previous orders recorded yet.',
  action,
}: {
  /** Newest first (see memberOrders). */
  orders: Order[]
  empty?: string
  /** Extra button beside the heading, e.g. "Repeat Last Order". */
  action?: ReactNode
}) {
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? orders : orders.slice(0, PREVIEW)
  const spent = orders.reduce((sum, o) => sum + o.total, 0)

  return (
    <div className="crm-past-orders">
      <div className="crm-past-head">
        <strong>
          <History size={13} /> Recent Orders ({orders.length}
          {orders.length ? ` · ${money(spent)}` : ''})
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
      {!orders.length && <small className="crm-no-orders">{empty}</small>}
      {orders.length > PREVIEW && (
        <button type="button" className="crm-show-all" onClick={() => setShowAll(v => !v)}>
          {showAll ? 'Show less' : `Show all ${orders.length} orders`}
        </button>
      )}
    </div>
  )
}
