import { useEffect, useState } from 'react'
import { Ban, X } from 'lucide-react'
import { money, restaurantTimeZone, type CancelledOrder, type Order } from './model'
import { cancelSharedOrder, cancelledOrders } from './service'
import './CancelOrder.css'

const QUICK_REASONS = ['Guest changed mind', 'Guest left', 'Wrong order punched', 'Dish not available', 'Too long a wait', 'Duplicate order']
const placeOf = (order: Order) => (order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway')
const shortId = (order: Order) => '#' + order.id.slice(0, 6).toUpperCase()

/**
 * Asks why an order is being cancelled, then cancels it. A reason is always required, because the order
 * is kept on record with it for the owner.
 */
export function CancelOrderDialog({
  order,
  onClose,
  onCancelled,
}: {
  order: Order
  onClose: () => void
  onCancelled: (orders: Order[], order: Order, reason: string) => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const started = order.status !== 'New'

  async function confirm(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (reason.trim().length < 3) {
      setError('Choose or type a reason first.')
      return
    }
    setBusy(true)
    setError('')
    try {
      onCancelled(await cancelSharedOrder(order.id, reason.trim()), order, reason.trim())
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The order could not be cancelled.')
      setBusy(false)
    }
  }

  return (
    <div className="cancel-overlay" role="dialog" aria-modal="true" aria-label={'Cancel order ' + shortId(order)}>
      <form className="cancel-dialog" onSubmit={confirm}>
        <header>
          <div>
            <h2>Cancel this order?</h2>
            <p>
              {placeOf(order)} · {shortId(order)} · {order.lines.reduce((sum, line) => sum + line.qty, 0)} items · {money(order.total)}
            </p>
          </div>
          <button type="button" className="cancel-close" aria-label="Keep the order" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {started && (
          <p className="cancel-warning">
            The kitchen has already {order.status === 'Preparing' ? 'started cooking' : 'cooked'} this order. They will be told to stop.
          </p>
        )}
        <span className="cancel-label">Why is it cancelled?</span>
        <div className="cancel-reasons">
          {QUICK_REASONS.map(text => (
            <button key={text} type="button" className={reason === text ? 'on' : ''} onClick={() => setReason(text)}>
              {text}
            </button>
          ))}
        </div>
        <textarea aria-label="Reason for cancelling" placeholder="Or type the reason…" maxLength={200} value={reason} onChange={event => setReason(event.target.value)} />
        {error && (
          <p className="cancel-error" role="alert">
            {error}
          </p>
        )}
        <div className="cancel-actions">
          <button type="button" onClick={onClose}>
            Keep order
          </button>
          <button type="submit" className="danger" disabled={busy}>
            <Ban size={17} /> {busy ? 'Cancelling…' : 'Cancel order'}
          </button>
        </div>
      </form>
    </div>
  )
}

/** Cancelled orders as of the last refresh; follows the same refresh signal as payments. */
function useCancelledOrders(): CancelledOrder[] {
  const [list, setList] = useState<CancelledOrder[]>(cancelledOrders)
  useEffect(() => {
    const load = () => setList(cancelledOrders())
    window.addEventListener('restaurant-payments-changed', load)
    return () => window.removeEventListener('restaurant-payments-changed', load)
  }, [])
  return list
}

/** The record of cancelled orders for the owner and managers: what, who, when, why, and the value lost. */
export function CancelledOrdersPanel() {
  const list = useCancelledOrders()
  const [open, setOpen] = useState(false)
  const shown = open ? list : list.slice(0, 5)
  const value = list.reduce((sum, record) => sum + record.order.total, 0)
  const when = (iso: string) =>
    new Date(iso).toLocaleString('en-US', { timeZone: restaurantTimeZone(), month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

  return (
    <div className="exec-panel cancelled-panel">
      <div className="exec-panel-header">
        <div>
          <h2>Cancelled orders</h2>
          <p>{list.length ? `${list.length} cancelled · ${money(value)} not billed` : 'Every cancelled order is recorded here with its reason.'}</p>
        </div>
      </div>
      {!list.length ? (
        <p className="empty-subtext">No order has been cancelled.</p>
      ) : (
        <ul className="cancelled-list">
          {shown.map(record => (
            <li key={record.order.id}>
              <div className="cancelled-main">
                <strong>
                  {placeOf(record.order)} <span>{shortId(record.order)}</span>
                </strong>
                <p>{record.order.lines.map(line => `${line.qty}× ${line.name}`).join(', ')}</p>
                <p className="cancelled-reason">
                  <Ban size={13} /> {record.reason}
                </p>
              </div>
              <div className="cancelled-side">
                <b>{money(record.order.total)}</b>
                <small>
                  {record.by} ({record.byRole})
                </small>
                <small>{when(record.cancelledAt)}</small>
                <span className={'cancelled-stage s-' + record.stage.toLowerCase()}>
                  {record.stage === 'New' ? 'Before cooking' : record.stage === 'Preparing' ? 'While cooking' : record.stage === 'Ready' ? 'After cooking' : 'After serving'}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.length > 5 && (
        <button type="button" className="top-dishes-more" onClick={() => setOpen(!open)}>
          {open ? 'Show latest 5 only' : `Show all ${list.length}`}
        </button>
      )}
    </div>
  )
}
