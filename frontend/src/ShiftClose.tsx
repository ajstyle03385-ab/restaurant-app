import { Fragment, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Printer, TriangleAlert, X } from 'lucide-react'
import { money, restaurantTimeZone } from './admin/model'
import { closeShift, getShift, subscribeRealtime, type BrandTotals, type MethodTotals, type Shift, type ShiftTotals } from './admin/service'
import { brandsOf } from './admin/brands'
import { loadDemoWorkspace } from './admin/demo-data'
import './Billing.css'
import './Cashier.css'

const AMOUNT = /^\d+(\.\d{1,2})?$/
const rs = (cents: number) => money(cents / 100)
const sum = (totals: MethodTotals) => totals.Cash + totals.Card + totals.Online
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: restaurantTimeZone(), month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** "Matches", "Short by Rs 200" or "Over by Rs 50", with the colour that goes with it. */
function difference(cents: number): { tone: 'ok' | 'danger' | 'warn'; text: string } {
  if (cents === 0) return { tone: 'ok', text: 'Matches' }
  return cents < 0 ? { tone: 'danger', text: 'Short by ' + rs(-cents) } : { tone: 'warn', text: 'Over by ' + rs(cents) }
}

/** Sales, refunds and cash moves of a shift: the same rows before and after it is closed. */
function ShiftFigures({ shift }: { shift: ShiftTotals }) {
  const refunds = sum(shift.refundsCents)
  return (
    <dl className="sheet-figures">
      <div>
        <dt>Opened</dt>
        <dd>{when(shift.openedAt)}</dd>
      </div>
      <div>
        <dt>Bills</dt>
        <dd>{shift.orders}</dd>
      </div>
      <div>
        <dt>Cash sales</dt>
        <dd>{rs(shift.salesCents.Cash)}</dd>
      </div>
      <div>
        <dt>Card sales</dt>
        <dd>{rs(shift.salesCents.Card)}</dd>
      </div>
      <div>
        <dt>Online sales</dt>
        <dd>{rs(shift.salesCents.Online)}</dd>
      </div>
      <div className={refunds ? 'money-out' : ''}>
        <dt>
          Refunds
          {refunds > 0 && (
            <small>
              Cash {rs(shift.refundsCents.Cash)} · Card {rs(shift.refundsCents.Card)} · Online {rs(shift.refundsCents.Online)}
            </small>
          )}
        </dt>
        <dd>{refunds ? '−' + rs(refunds) : rs(0)}</dd>
      </div>
      <div className={shift.cashAddedCents ? 'money-in' : ''}>
        <dt>Cash added to the drawer</dt>
        <dd>{shift.cashAddedCents ? '+' + rs(shift.cashAddedCents) : rs(0)}</dd>
      </div>
      <div className={shift.cashRemovedCents ? 'money-out' : ''}>
        <dt>Cash removed from the drawer</dt>
        <dd>{shift.cashRemovedCents ? '−' + rs(shift.cashRemovedCents) : rs(0)}</dd>
      </div>
      <div>
        <dt>Cancelled orders</dt>
        <dd>{shift.cancelledOrders ? `${shift.cancelledOrders} · ${rs(shift.cancelledValueCents)}` : '0'}</dd>
      </div>
    </dl>
  )
}

/** Restaurants sharing the place use one drawer; said under their figures so nobody looks for two cash counts. */
const oneDrawer = (count: number) => `One cash drawer for ${count > 2 ? 'all' : 'both'}: cash is counted together.`

/**
 * The shift's sales per restaurant, when several share the place: the same bills as above, divided between them.
 * Shows nothing for a single restaurant.
 */
function ShiftBrands({ rows }: { rows: BrandTotals[] }) {
  if (!rows.length) return null
  return (
    <section className="shift-brands" aria-label="By restaurant">
      <h3>By restaurant</h3>
      <div className="shift-brands-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Restaurant</th>
              <th scope="col">Bills</th>
              <th scope="col">Sales</th>
              <th scope="col">Refunds</th>
              <th scope="col">Net</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.id}>
                <th scope="row">{row.name}</th>
                <td>{row.bills}</td>
                <td>{rs(row.salesCents)}</td>
                <td className={row.refundsCents ? 'money-out' : ''}>{row.refundsCents ? '−' + rs(row.refundsCents) : rs(0)}</td>
                <td>
                  <strong>{rs(row.netCents)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>{oneDrawer(rows.length)}</p>
    </section>
  )
}

/** The closed shift on the 80 mm roll, printed with the same rules as a bill. */
function ShiftReport({ shift, restaurant, brands }: { shift: Shift; restaurant: string; brands: BrandTotals[] }) {
  // Money that went out is printed with a minus; nothing out is a plain zero.
  const out = (cents: number) => (cents ? '-' + rs(cents) : rs(0))
  const rows: [string, string][] = [
    ['Bills', String(shift.orders)],
    ['Cash sales', rs(shift.salesCents.Cash)],
    ['Card sales', rs(shift.salesCents.Card)],
    ['Online sales', rs(shift.salesCents.Online)],
    ['Refunds (cash)', out(shift.refundsCents.Cash)],
    ['Refunds (card)', out(shift.refundsCents.Card)],
    ['Refunds (online)', out(shift.refundsCents.Online)],
    ['Net sales', rs(sum(shift.salesCents) - sum(shift.refundsCents))],
    ['Cash added', rs(shift.cashAddedCents)],
    ['Cash removed', out(shift.cashRemovedCents)],
    ['Cancelled orders', `${shift.cancelledOrders} (${rs(shift.cancelledValueCents)})`],
    ['Cash expected', rs(shift.expectedCashCents)],
    ['Cash counted', rs(shift.countedCashCents)],
  ]
  return (
    <section className="print-receipt">
      <h2>{restaurant}</h2>
      <h3>SHIFT REPORT</h3>
      <p>Opened: {when(shift.openedAt)}</p>
      <p>Closed: {when(shift.closedAt)}</p>
      <p>
        Closed by: {shift.closedBy} ({shift.closedByRole})
      </p>
      <table className="receipt-rows">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {brands.length > 0 && (
        <>
          <h3>BY RESTAURANT</h3>
          <table className="receipt-rows">
            <tbody>
              {brands.map(row => (
                <Fragment key={row.id}>
                  <tr className="receipt-group">
                    <th colSpan={2}>{row.name}</th>
                  </tr>
                  <tr>
                    <td>Bills</td>
                    <td>{row.bills}</td>
                  </tr>
                  <tr>
                    <td>Sales</td>
                    <td>{rs(row.salesCents)}</td>
                  </tr>
                  <tr>
                    <td>Refunds</td>
                    <td>{out(row.refundsCents)}</td>
                  </tr>
                  <tr className="receipt-group-sum">
                    <td>Net</td>
                    <td>{rs(row.netCents)}</td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
          <p>{oneDrawer(brands.length)}</p>
        </>
      )}
      <h3>Cash: {difference(shift.differenceCents).text}</h3>
      {shift.note && <p>Note: {shift.note}</p>}
      <p>Signature: ______________________</p>
    </section>
  )
}

/**
 * Closing a shift: the cashier sees what the shift took, counts the drawer and types the amount.
 * The server freezes the figures and the next shift starts from the counted cash.
 */
export default function ShiftClose({ restaurant, onClose }: { restaurant: string; onClose: () => void }) {
  // One id for this dialog: a request sent twice on a weak network closes the shift once.
  const [id] = useState(() => crypto.randomUUID())
  const [current, setCurrent] = useState<ShiftTotals | null>(null)
  const [loadError, setLoadError] = useState('')
  const [version, setVersion] = useState(0)
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [closed, setClosed] = useState<Shift | null>(null)
  // Restaurants sharing the place (none for a single restaurant): each gets a row, also with no sale in the shift.
  const [places] = useState(() => brandsOf(loadDemoWorkspace().data.settings))
  const byRestaurant = (rows: BrandTotals[] = []): BrandTotals[] => [
    ...places.map(place => rows.find(row => row.id === place.id) || { id: place.id, name: place.name, bills: 0, salesCents: 0, refundsCents: 0, netCents: 0 }),
    ...rows.filter(row => !places.some(place => place.id === row.id)),
  ]

  useEffect(() => {
    let alive = true
    getShift()
      .then(data => {
        if (!alive) return
        setCurrent(data.current)
        setLoadError('')
      })
      .catch(problem => {
        if (alive) setLoadError(problem instanceof Error ? problem.message : 'The shift could not be loaded.')
      })
    return () => {
      alive = false
    }
  }, [version])

  // A bill paid or refunded at another till while the drawer is being counted changes the figures.
  useEffect(
    () =>
      subscribeRealtime(event => {
        if (['order:paid', 'order:refunded', 'order:cancelled', 'cash:updated'].includes(event.type)) setVersion(v => v + 1)
      }),
    []
  )

  const typed = counted.trim()
  const countedCents = AMOUNT.test(typed) ? Math.round(Number(typed) * 100) : null
  const live = current && countedCents !== null ? difference(countedCents - current.expectedCashCents) : null

  async function confirm(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !current) return
    if (countedCents === null) return setError('Type the cash you counted in the drawer, e.g. 12500 or 12500.50.')
    setBusy(true)
    setError('')
    try {
      const result = await closeShift(typed, note.trim(), id)
      setClosed(result.shift)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The shift could not be closed.')
    } finally {
      setBusy(false)
    }
  }

  const result = closed ? difference(closed.differenceCents) : null

  return createPortal(
    <>
      <div className="sheet-overlay" role="dialog" aria-modal="true" aria-label={closed ? 'Shift closed' : 'Close shift'}>
        {closed && result ? (
          <div className="sheet-dialog shift-dialog">
            <header>
              <div>
                <h2>Shift closed</h2>
                <p>
                  {when(closed.closedAt)} · {closed.closedBy}
                </p>
              </div>
              <button type="button" className="sheet-close" aria-label="Close" onClick={onClose}>
                <X size={20} />
              </button>
            </header>
            <div className={'shift-result ' + result.tone} role="status">
              {result.tone === 'ok' ? <Check size={20} /> : <TriangleAlert size={20} />}
              <span>
                <strong>{result.tone === 'ok' ? 'The cash matches' : result.text}</strong>
                <small>
                  Counted {rs(closed.countedCashCents)} · should be {rs(closed.expectedCashCents)}
                </small>
              </span>
            </div>
            <ShiftFigures shift={closed} />
            <ShiftBrands rows={byRestaurant(closed.brands)} />
            {closed.note && <p className="shift-note">Note: {closed.note}</p>}
            <p className="sheet-hint shift-after">The next shift starts with {rs(closed.countedCashCents)} in the drawer.</p>
            <div className="sheet-actions">
              <button type="button" onClick={() => window.print()}>
                <Printer size={17} /> Print shift report
              </button>
              <button type="button" className="main" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <form className="sheet-dialog shift-dialog" onSubmit={confirm}>
            <header>
              <div>
                <h2>Close shift</h2>
                <p>Count the cash in the drawer, then type the amount.</p>
              </div>
              <button type="button" className="sheet-close" aria-label="Keep the shift open" onClick={onClose} disabled={busy}>
                <X size={20} />
              </button>
            </header>

            {loadError && !current && (
              <p className="sheet-error" role="alert">
                {loadError}
              </p>
            )}
            {!current && !loadError && <p className="sheet-hint shift-after">Loading the shift…</p>}

            {current && (
              <>
                <ShiftFigures shift={current} />
                <ShiftBrands rows={byRestaurant(current.brands)} />
                <div className="shift-expected">
                  <span>Cash that should be in the drawer</span>
                  <strong>{rs(current.expectedCashCents)}</strong>
                </div>

                <label className="sheet-field">
                  <span>Cash counted in the drawer</span>
                  <input autoFocus inputMode="decimal" className="sheet-money" value={counted} placeholder="0" onChange={event => setCounted(event.target.value)} disabled={busy} />
                </label>
                <div className="shift-diff" role="status" aria-live="polite">
                  <span>Difference</span>
                  {live ? <b className={'bill-chip ' + live.tone}>{live.text}</b> : <small>{typed ? 'Use numbers only, e.g. 12500.50' : 'Type the counted cash to see it'}</small>}
                </div>

                <label className="sheet-field">
                  <span>
                    Note <em>(optional)</em>
                  </span>
                  <textarea maxLength={200} value={note} placeholder="Anything the owner should know about this shift…" onChange={event => setNote(event.target.value)} disabled={busy} />
                </label>
                <p className="sheet-hint shift-after">After closing, the next shift starts from the cash you counted.</p>
              </>
            )}

            {error && (
              <p className="sheet-error" role="alert">
                {error}
              </p>
            )}
            <div className="sheet-actions">
              <button type="button" onClick={onClose} disabled={busy}>
                Not now
              </button>
              <button type="submit" className="main" disabled={busy || !current}>
                {busy ? 'Closing…' : 'Close shift'}
              </button>
            </div>
          </form>
        )}
      </div>
      {closed && (
        <div className="billing-print-only">
          <ShiftReport shift={closed} restaurant={restaurant} brands={byRestaurant(closed.brands)} />
        </div>
      )}
    </>,
    document.body
  )
}
