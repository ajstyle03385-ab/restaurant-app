import { useEffect, useMemo, useState } from 'react'
import Pager from './Pager'
import { usePage } from './usePage'
import { needHistoryFrom } from './service'
import { Banknote, Check, CreditCard, Download, Minus, Plus, Search, Smartphone, X } from 'lucide-react'
import { getCashBook, getShift, moveCash, refundList, subscribeRealtime, type CashMovement, type MethodTotals, type Shift, type ShiftTotals } from './service'
import { usePayments } from './usePayments'
import { localDate, money } from './model'
import { brandsOf } from './brands'
import { loadDemoWorkspace } from './demo-data'
import type { Payment, Refund } from './payments'
import { downloadCsv } from '../store/api'
import '../Store.css'
import './PaymentsCash.css'

type CashBook = { movements: CashMovement[]; cashInHandCents: number }
type Method = Payment['method']
type Period = 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom'
/** One restaurant's part of the period, when several share the place. */
type BrandRow = { id: string; name: string; logo?: string; bills: number; salesCents: number; refundsCents: number }

const CUSTOM_REASON = 'Custom reason…'

const ADD_REASONS = ['Opening cash (float)', 'Change added to drawer', 'Correction', CUSTOM_REASON]
const REMOVE_REASONS = ['Bank deposit', 'Paid a supplier', 'Staff advance or salary', 'Small expense', 'Taken by the owner', CUSTOM_REASON]
const QUICK_AMOUNTS = [500, 1000, 5000, 10000]
const METHODS: { id: Method; label: string; icon: typeof Banknote }[] = [
  { id: 'Cash', label: 'Cash', icon: Banknote },
  { id: 'Card', label: 'Card', icon: CreditCard },
  { id: 'Online', label: 'Online', icon: Smartphone },
]
const rs = (cents: number) => money(cents / 100)
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const sumMethods = (totals: MethodTotals) => totals.Cash + totals.Card + totals.Online
/** How the counted cash compared with what the drawer should have held. */
const differenceChip = (cents: number) =>
  cents === 0 ? { tone: 'ok', text: 'Matches' } : cents < 0 ? { tone: 'danger', text: 'Short by ' + rs(-cents) } : { tone: 'warn', text: 'Over by ' + rs(cents) }

function dayOffset(days: number) {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return localDate(d.toISOString())
}

function range(period: Period, from: string, to: string): [string, string] {
  const today = dayOffset(0)
  if (period === 'today') return [today, today]
  if (period === 'yesterday') return [dayOffset(-1), dayOffset(-1)]
  if (period === 'week') return [dayOffset(-6), today]
  if (period === 'month') return [today.slice(0, 8) + '01', today]
  // "Last 3 months": everything this screen receives from the server.
  if (period === 'all') return ['0000-00-00', '9999-99-99']
  return [from || today, to || today]
}

/** Refunds as of the last refresh; follows the same refresh signal as payments. */
function useRefunds(): Refund[] {
  const [list, setList] = useState<Refund[]>(refundList)
  useEffect(() => {
    const load = () => setList(refundList())
    window.addEventListener('restaurant-payments-changed', load)
    return () => window.removeEventListener('restaurant-payments-changed', load)
  }, [])
  return list
}

/**
 * Admin → Payments & Cash: how much came in by Cash, Card and Online (less refunds), every payment in one
 * list, the cash drawer with every movement in and out, and the closed shifts. For the owner and managers.
 */
export default function PaymentsCash({ isOwner = false }: { isOwner?: boolean }) {
  const { payments, paymentError } = usePayments()
  const refunds = useRefunds()
  const [period, setPeriod] = useState<Period>('today')
  const [from, setFrom] = useState(() => dayOffset(0))
  const [to, setTo] = useState(() => dayOffset(0))
  const [method, setMethod] = useState<Method | 'All'>('All')
  const [query, setQuery] = useState('')
  const [cash, setCash] = useState<CashBook | null>(null)
  const [cashError, setCashError] = useState('')
  const [shiftData, setShiftData] = useState<{ current: ShiftTotals; shifts: Shift[] } | null>(null)
  const [shiftError, setShiftError] = useState('')
  const [form, setForm] = useState<'remove' | 'add' | null>(null)
  const [allMovements, setAllMovements] = useState(false)
  const [allShifts, setAllShifts] = useState(false)
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)
  // Restaurants sharing the place; empty for a single restaurant, and then nothing about them shows.
  const [places] = useState(() => brandsOf(loadDemoWorkspace().data.settings))

  useEffect(() => {
    let alive = true
    getCashBook()
      .then(data => {
        if (alive) {
          setCash(data)
          setCashError('')
        }
      })
      .catch(problem => {
        if (alive) setCashError(problem instanceof Error ? problem.message : 'Could not load the cash drawer.')
      })
    getShift()
      .then(data => {
        if (alive) {
          setShiftData(data)
          setShiftError('')
        }
      })
      .catch(problem => {
        if (alive) setShiftError(problem instanceof Error ? problem.message : 'Could not load the shifts.')
      })
    return () => {
      alive = false
    }
  }, [version, payments.length, refunds.length])

  useEffect(
    () =>
      subscribeRealtime(event => {
        if (event.type === 'cash:updated' || event.type === 'order:paid' || event.type === 'order:refunded') setVersion(v => v + 1)
      }),
    []
  )

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  const [start, end] = range(period, from, to)
  const inRange = (iso: string) => {
    const day = localDate(iso)
    return day >= start && day <= end
  }
  const inPeriod = useMemo(
    () =>
      payments
        .filter(p => {
          const day = localDate(p.created)
          return day >= start && day <= end
        })
        .sort((a, b) => b.created.localeCompare(a.created)),
    [payments, start, end]
  )
  // A refund counts in the period it was given back in: that is when the money left.
  const refundsInPeriod = refunds.filter(refund => inRange(refund.created))
  const totals = Object.fromEntries(
    METHODS.map(m => {
      const list = inPeriod.filter(p => p.method === m.id)
      const salesCents = list.reduce((sum, p) => sum + p.amountCents, 0)
      const refundCents = refundsInPeriod.filter(refund => refund.method === m.id).reduce((sum, refund) => sum + refund.amountCents, 0)
      return [m.id, { count: list.length, salesCents, refundCents, cents: salesCents - refundCents }]
    })
  ) as Record<Method, { count: number; salesCents: number; refundCents: number; cents: number }>
  const salesCents = inPeriod.reduce((sum, p) => sum + p.amountCents, 0)
  const refundCents = refundsInPeriod.reduce((sum, refund) => sum + refund.amountCents, 0)
  const totalCents = salesCents - refundCents
  // Given back on each payment so far (whenever it was refunded), for the list and the CSV.
  const refundedByPayment = new Map<string, number>()
  for (const refund of refunds) refundedByPayment.set(refund.paymentId, (refundedByPayment.get(refund.paymentId) || 0) + refund.amountCents)
  // Tax collected in the period, per tax name (GST, service charge…), for tax returns.
  const taxByName = new Map<string, number>()
  for (const p of inPeriod) {
    const lines = p.taxLines ?? (p.taxCents ? [{ name: 'Tax', cents: p.taxCents }] : [])
    for (const line of lines) taxByName.set(line.name, (taxByName.get(line.name) || 0) + line.cents)
  }
  const taxTotal = [...taxByName.values()].reduce((sum, cents) => sum + cents, 0)

  // Sales by restaurant: every payment carries how it divides between the restaurants on the bill, and a
  // refund says which restaurant it came from. Bills paid before the restaurants were set up have neither.
  const brandRows = new Map<string, BrandRow>(places.map(place => [place.id, { id: place.id, name: place.name, logo: place.logo, bills: 0, salesCents: 0, refundsCents: 0 }]))
  const notAssigned: BrandRow = { id: '', name: 'Not assigned', bills: 0, salesCents: 0, refundsCents: 0 }
  const brandRow = (id: string, name: string) => {
    const row = brandRows.get(id) || { id, name, bills: 0, salesCents: 0, refundsCents: 0 }
    brandRows.set(id, row)
    return row
  }
  if (places.length) {
    for (const p of inPeriod) {
      for (const part of p.brands || []) {
        const row = brandRow(part.id, part.name)
        row.bills += 1
        row.salesCents += part.amountCents
      }
      if (!p.brands?.length) {
        notAssigned.bills += 1
        notAssigned.salesCents += p.amountCents
      }
    }
    for (const refund of refundsInPeriod) {
      const paid = payments.find(p => p.id === refund.paymentId)?.brands || []
      const id = refund.brand || (paid.length === 1 ? paid[0].id : '')
      const row = id ? brandRow(id, paid.find(part => part.id === id)?.name || id) : notAssigned
      row.refundsCents += refund.amountCents
    }
  }
  const brandList = [...brandRows.values(), ...(notAssigned.bills || notAssigned.refundsCents ? [notAssigned] : [])]
  // In the CSV: one column per restaurant, with its part of each bill.
  const csvBrands = places.length ? [...brandRows.values()] : []

  const rows = inPeriod.filter(p => {
    if (method !== 'All' && p.method !== method) return false
    const text = `${p.order.mode === 'Dine-in' ? 'table ' + p.order.table : 'takeaway'} ${p.orderId.slice(0, 6)} ${p.cashier} ${p.reference}`.toLowerCase()
    return text.includes(query.trim().toLowerCase())
  })
  const paymentPage = usePage(rows, 30, [period, from, to, method, query].join('|'))
  // Picked dates older than what is loaded are fetched from the server.
  useEffect(() => {
    if (period === 'custom' && from) needHistoryFrom(from)
  }, [period, from])

  // Every cash movement of the period, in and out, newest first.
  const movements = (cash?.movements || []).filter(m => inRange(m.at)).sort((a, b) => b.at.localeCompare(a.at))
  const added = movements.filter(m => m.type === 'add').reduce((sum, m) => sum + m.amountCents, 0)
  const removed = movements.filter(m => m.type === 'remove').reduce((sum, m) => sum + m.amountCents, 0)
  const shownMovements = allMovements ? movements : movements.slice(0, 8)
  const shifts = [...(shiftData?.shifts || [])].sort((a, b) => b.closedAt.localeCompare(a.closedAt))
  const shownShifts = allShifts ? shifts : shifts.slice(0, 5)
  const running = shiftData?.current

  return (
    <section className="store-shell embedded payments-cash">
      <div className="module-header-bar">
        <div className="module-caption">
          <h1>Payments & Cash</h1>
          <p>How much came in by cash, card and online, the cash drawer and the shifts.</p>
        </div>
        <div className="pc-periods store-segment">
          {(
            [
              ['today', 'Today'],
              ['yesterday', 'Yesterday'],
              ['week', 'Last 7 days'],
              ['month', 'This month'],
              ['all', 'Last 3 months'],
              ['custom', 'Pick dates'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} className={period === id ? 'active' : ''} onClick={() => setPeriod(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {period === 'custom' && (
        <div className="store-toolbar">
          <label className="store-field inline">
            <span>From</span>
            <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} />
          </label>
          <label className="store-field inline">
            <span>To</span>
            <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} />
          </label>
        </div>
      )}

      {paymentError && <div className="store-alert">{paymentError}</div>}
      {notice && (
        <div className="store-notice" role="status">
          <Check size={15} /> {notice}
        </div>
      )}

      <div className="pc-methods">
        {METHODS.map(m => {
          const Icon = m.icon
          const total = totals[m.id]
          return (
            <button key={m.id} className={'pc-method ' + m.id.toLowerCase() + (method === m.id ? ' active' : '')} onClick={() => setMethod(method === m.id ? 'All' : m.id)}>
              <span className="pc-method-head">
                <Icon size={18} /> {m.label}
              </span>
              <strong>{rs(total.cents)}</strong>
              <small>
                {total.count} payment{total.count === 1 ? '' : 's'}
                {totalCents > 0 ? ` · ${Math.round((Math.max(0, total.cents) / totalCents) * 100)}%` : ''}
              </small>
              {total.refundCents > 0 && (
                <small className="pc-refund-line">
                  Refunds −{rs(total.refundCents)} · sales {rs(total.salesCents)}
                </small>
              )}
            </button>
          )
        })}
        <div className="pc-method total">
          <span className="pc-method-head">{refundCents > 0 ? 'Total received, after refunds' : 'Total received'}</span>
          <strong>{rs(totalCents)}</strong>
          <small>
            {inPeriod.length} payment{inPeriod.length === 1 ? '' : 's'} · sales {rs(salesCents)}
          </small>
          <small className={refundCents > 0 ? 'pc-refund-line' : ''}>
            Refunds {refundCents > 0 ? '−' + rs(refundCents) : rs(0)}
            {refundsInPeriod.length > 0 ? ` (${refundsInPeriod.length})` : ''}
          </small>
        </div>
      </div>

      {places.length > 0 && (
        <div className="store-card pc-brands">
          <div className="store-card-head">
            <div>
              <h2>Sales by restaurant</h2>
              <small className="store-muted">
                A bill is paid once and its money is divided between the restaurants whose dishes are on it. One cash drawer for {places.length > 2 ? 'all' : 'both'}.
              </small>
            </div>
          </div>
          <ul className="pc-brand-list">
            {brandList.map(row => {
              const netCents = row.salesCents - row.refundsCents
              const share = totalCents > 0 ? Math.round((Math.max(0, netCents) / totalCents) * 100) : 0
              return (
                <li key={row.id || 'not-assigned'}>
                  <div className="pc-brand-name">
                    {row.logo && <img src={row.logo} alt="" />}
                    <span>
                      <strong>{row.name}</strong>
                      {!row.id && <small>Bills paid before the restaurants were set up</small>}
                    </span>
                  </div>
                  <dl className="pc-brand-figures">
                    <div>
                      <dt>Bills</dt>
                      <dd>{row.bills}</dd>
                    </div>
                    <div>
                      <dt>Sales</dt>
                      <dd>{rs(row.salesCents)}</dd>
                    </div>
                    <div>
                      <dt>Refunds</dt>
                      <dd className={row.refundsCents ? 'minus' : ''}>{row.refundsCents ? '−' + rs(row.refundsCents) : rs(0)}</dd>
                    </div>
                    <div className="net">
                      <dt>Net</dt>
                      <dd>{rs(netCents)}</dd>
                    </div>
                  </dl>
                  <div className="pc-brand-share">
                    <span className="pc-brand-bar" role="img" aria-label={`${share}% of the total`}>
                      <i style={{ width: share + '%' }} />
                    </span>
                    <b>{share}%</b>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="store-card pc-taxes">
        <div className="pc-taxes-head">
          <strong>Tax collected</strong>
          <span>{rs(taxTotal)}</span>
        </div>
        {taxByName.size === 0 ? (
          <small className="store-muted">No tax on bills in this period. Set up GST and other taxes in Settings → Taxes on bills.</small>
        ) : (
          <div className="pc-tax-list">
            {[...taxByName].map(([name, cents]) => (
              <span key={name}>
                {name}: <b>{rs(cents)}</b>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="store-card pc-drawer">
        <div className="store-card-head">
          <div>
            <h2>Cash drawer</h2>
            <small className="store-muted">
              Every time cash is put in or taken out it is recorded here: who, when and why{isOwner ? '' : ' (the owner sees this record too)'}. Card and online money is not part of the drawer.
            </small>
          </div>
          <div className="pc-drawer-actions">
            <button className="store-btn ghost" onClick={() => setForm(form === 'add' ? null : 'add')} disabled={!cash}>
              <Plus size={14} /> Add cash
            </button>
            <button className="store-btn" onClick={() => setForm(form === 'remove' ? null : 'remove')} disabled={!cash || cash.cashInHandCents <= 0}>
              <Minus size={14} /> Remove cash
            </button>
          </div>
        </div>
        {cashError ? (
          <p className="store-error">{cashError}</p>
        ) : (
          <div className="pc-drawer-numbers">
            <div className="pc-in-hand">
              <span>Cash in drawer now</span>
              <strong>{cash ? rs(cash.cashInHandCents) : '…'}</strong>
            </div>
            <div>
              <span>Cash sales in this period</span>
              <strong>{rs(totals.Cash.salesCents)}</strong>
            </div>
            <div>
              <span>Cash refunds in this period</span>
              <strong className={totals.Cash.refundCents ? 'minus' : ''}>{totals.Cash.refundCents ? '−' + rs(totals.Cash.refundCents) : rs(0)}</strong>
            </div>
            <div>
              <span>Added in this period</span>
              <strong className={added ? 'plus' : ''}>{added ? '+' + rs(added) : rs(0)}</strong>
            </div>
            <div>
              <span>Removed in this period</span>
              <strong className={removed ? 'minus' : ''}>{removed ? '−' + rs(removed) : rs(0)}</strong>
            </div>
          </div>
        )}
        {form && cash && (
          <CashForm
            key={form}
            type={form}
            inHandCents={cash.cashInHandCents}
            onCancel={() => setForm(null)}
            onSaved={(next, message) => {
              setCash(next)
              setForm(null)
              setNotice(message)
              setVersion(v => v + 1)
            }}
          />
        )}
        {cash && !cashError && (
          <>
            <h3 className="pc-subtitle">
              Cash put in and taken out <span>{movements.length}</span>
            </h3>
            {movements.length === 0 ? (
              <p className="store-muted pc-none">No cash was added or removed in this period.</p>
            ) : (
              <ul className="pc-moves">
                {shownMovements.map(m => (
                  <li key={m.id}>
                    <div className="pc-move-main">
                      <strong>{m.reason || (m.type === 'add' ? 'Cash added' : 'Cash removed')}</strong>
                      {m.note && <p>{m.note}</p>}
                      <small>
                        {when(m.at)} · {m.by} ({m.byRole})
                      </small>
                    </div>
                    <b className={m.type === 'add' ? 'plus' : 'minus'}>
                      {m.type === 'add' ? '+' : '−'}
                      {rs(m.amountCents)}
                    </b>
                  </li>
                ))}
              </ul>
            )}
            {movements.length > 8 && (
              <button type="button" className="pc-more" onClick={() => setAllMovements(!allMovements)}>
                {allMovements ? 'Show latest 8 only' : `Show all ${movements.length}`}
              </button>
            )}
          </>
        )}
      </div>

      <div className="store-card pc-shifts">
        <div className="store-card-head">
          <div>
            <h2>Shifts</h2>
            <small className="store-muted">
              {running
                ? `Running shift: opened ${when(running.openedAt)} · ${running.orders} bill${running.orders === 1 ? '' : 's'} · the drawer should hold ${rs(running.expectedCashCents)}. Shifts are closed on the cashier screen.`
                : 'Each closed shift with its sales, the cash counted and the difference.'}
            </small>
          </div>
        </div>
        {shiftError ? (
          <p className="store-error">{shiftError}</p>
        ) : shifts.length === 0 ? (
          <p className="store-muted pc-none">{shiftData ? 'No shift has been closed yet.' : 'Loading the shifts…'}</p>
        ) : (
          <ul className="pc-shift-list">
            {shownShifts.map(shift => {
              const chip = differenceChip(shift.differenceCents)
              const shiftRefunds = sumMethods(shift.refundsCents)
              return (
                <li key={shift.id}>
                  <div className="pc-shift-head">
                    <div>
                      <strong>Closed {when(shift.closedAt)}</strong>
                      <small>
                        By {shift.closedBy} ({shift.closedByRole}) · opened {when(shift.openedAt)}
                      </small>
                    </div>
                    <span className={'pc-diff ' + chip.tone}>{chip.text}</span>
                  </div>
                  <dl className="pc-shift-figures">
                    <div>
                      <dt>Bills</dt>
                      <dd>{shift.orders}</dd>
                    </div>
                    <div>
                      <dt>Cash</dt>
                      <dd>{rs(shift.salesCents.Cash)}</dd>
                    </div>
                    <div>
                      <dt>Card</dt>
                      <dd>{rs(shift.salesCents.Card)}</dd>
                    </div>
                    <div>
                      <dt>Online</dt>
                      <dd>{rs(shift.salesCents.Online)}</dd>
                    </div>
                    <div>
                      <dt>Refunds</dt>
                      <dd className={shiftRefunds ? 'minus' : ''}>{shiftRefunds ? '−' + rs(shiftRefunds) : rs(0)}</dd>
                    </div>
                    <div>
                      <dt>Expected cash</dt>
                      <dd>{rs(shift.expectedCashCents)}</dd>
                    </div>
                    <div>
                      <dt>Counted cash</dt>
                      <dd>{rs(shift.countedCashCents)}</dd>
                    </div>
                  </dl>
                  {shift.note && <p className="pc-shift-note">Note: {shift.note}</p>}
                </li>
              )
            })}
          </ul>
        )}
        {shifts.length > 5 && (
          <button type="button" className="pc-more" onClick={() => setAllShifts(!allShifts)}>
            {allShifts ? 'Show latest 5 only' : `Show all ${shifts.length}`}
          </button>
        )}
      </div>

      <div className="store-card">
        <div className="store-toolbar">
          <h2 className="pc-title">All payments</h2>
          <div className="store-segment">
            {(['All', 'Cash', 'Card', 'Online'] as const).map(id => (
              <button key={id} className={method === id ? 'active' : ''} onClick={() => setMethod(id)}>
                {id}
              </button>
            ))}
          </div>
          <label className="store-search">
            <Search size={14} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Table, bill no. or cashier" aria-label="Search payments" />
          </label>
          <span className="spacer" />
          <button
            className="store-btn ghost"
            disabled={!rows.length}
            onClick={() =>
              downloadCsv(`payments-${period === 'all' ? 'last-3-months' : start + '-to-' + end}.csv`, [
                ['Date', 'Bill', 'Table / takeaway', 'Method', 'Amount', 'Refunded', 'Discount', 'Tax', 'Tax details', 'Cash received', 'Change', 'Reference', 'Cashier', ...csvBrands.map(brand => brand.name + ' part')],
                ...rows.map(p => [
                  p.created,
                  p.orderId.slice(0, 6).toUpperCase(),
                  p.order.mode === 'Dine-in' ? 'Table ' + p.order.table : 'Takeaway',
                  p.method,
                  p.amountCents / 100,
                  (refundedByPayment.get(p.id) || 0) / 100,
                  (p.discountCents || 0) / 100,
                  (p.taxCents || 0) / 100,
                  (p.taxLines || []).map(line => `${line.name} ${line.cents / 100}`).join('; '),
                  p.method === 'Cash' ? p.tenderedCents / 100 : '',
                  p.method === 'Cash' ? p.changeCents / 100 : '',
                  p.reference,
                  p.cashier,
                  ...csvBrands.map(brand => {
                    const part = p.brands?.find(item => item.id === brand.id)
                    return part ? part.amountCents / 100 : ''
                  }),
                ]),
              ])
            }
          >
            <Download size={14} /> CSV
          </button>
        </div>
        {rows.length === 0 ? (
          <p className="store-muted pad">No payments in this period{method !== 'All' ? ` by ${method.toLowerCase()}` : ''}.</p>
        ) : (
          <div className="store-table-wrap">
            <table className="store-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Bill</th>
                  <th>Table</th>
                  <th>Method</th>
                  <th className="num">Amount</th>
                  <th>Cashier</th>
                </tr>
              </thead>
              <tbody>
                {paymentPage.rows.map(p => {
                  const refunded = refundedByPayment.get(p.id) || 0
                  return (
                    <tr key={p.id}>
                      <td>{when(p.created)}</td>
                      <td>#{p.orderId.slice(0, 6).toUpperCase()}</td>
                      <td>{p.order.mode === 'Dine-in' ? 'Table ' + p.order.table : 'Takeaway'}</td>
                      <td>
                        <span className={'pc-badge ' + p.method.toLowerCase()}>{p.method}</span>
                        {refunded > 0 && <span className="pc-badge refunded">{refunded >= p.amountCents ? 'Refunded' : 'Part refunded'}</span>}
                      </td>
                      <td className="num">
                        <strong>{rs(p.amountCents)}</strong>
                        {p.discountCents ? <small> · disc. {rs(p.discountCents)}</small> : null}
                        {refunded > 0 && <span className="pc-refunded-amount">−{rs(refunded)} refunded</span>}
                      </td>
                      <td>{p.cashier}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <Pager view={paymentPage} noun="payments" />
          </div>
        )}
      </div>
    </section>
  )
}

function CashForm({
  type,
  inHandCents,
  onCancel,
  onSaved,
}: {
  type: 'remove' | 'add'
  inHandCents: number
  onCancel: () => void
  onSaved: (next: CashBook, message: string) => void
}) {
  const reasons = type === 'remove' ? REMOVE_REASONS : ADD_REASONS
  // One id for this form: a request sent twice on a weak network moves the cash once.
  const [id] = useState(() => crypto.randomUUID())
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState(reasons[0])
  const [customReason, setCustomReason] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cents = Math.round((Number(amount) || 0) * 100)
  const tooMuch = type === 'remove' && cents > inHandCents
  const isCustomReason = reason === CUSTOM_REASON
  // Quick amounts that fit in the drawer, plus "all cash" for removals.
  const quick = QUICK_AMOUNTS.filter(value => type === 'add' || value * 100 <= inHandCents)
  const pick = (cents: number) => setAmount(String(cents / 100))

  async function save() {
    if (busy) return
    if (!(cents > 0)) return setError('Enter the amount.')
    if (!/^\d+(\.\d{1,2})?$/.test(amount.trim())) return setError('Use numbers only, with up to 2 decimals.')
    if (tooMuch) return setError(`Only ${rs(inHandCents)} is in the drawer.`)
    const why = isCustomReason ? customReason.trim() : reason
    if (why.length < 2) return setError(type === 'remove' ? 'Write why the cash is taken out.' : 'Write why the cash is put in.')
    setBusy(true)
    setError('')
    try {
      const result = await moveCash(type, amount.trim(), why, note.trim(), id)
      onSaved({ movements: result.movements, cashInHandCents: result.cashInHandCents }, `${rs(cents)} ${type === 'remove' ? 'removed from' : 'added to'} the cash drawer.`)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={'pc-form ' + type}
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="store-card-head">
        <strong>{type === 'remove' ? 'Remove cash from the drawer' : 'Add cash to the drawer'}</strong>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onCancel}>
          <X size={16} />
        </button>
      </div>
      <div className="pc-quick">
        <span className="store-label">Quick amount</span>
        <div className="pc-quick-row">
          {quick.map(value => (
            <button key={value} type="button" className={'pc-chip' + (cents === value * 100 ? ' on' : '')} onClick={() => pick(value * 100)}>
              {rs(value * 100)}
            </button>
          ))}
          {type === 'remove' && inHandCents > 0 && (
            <button type="button" className={'pc-chip all' + (cents === inHandCents ? ' on' : '')} onClick={() => pick(inHandCents)}>
              All cash ({rs(inHandCents)})
            </button>
          )}
        </div>
      </div>
      <div className="store-fields">
        <label className="store-field">
          <span>Custom amount{type === 'remove' ? ` (in drawer: ${rs(inHandCents)})` : ''}</span>
          <input autoFocus type="number" min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} className={tooMuch ? 'invalid' : ''} placeholder="Type any amount, e.g. 3750" />
        </label>
        <label className="store-field">
          <span>Reason</span>
          <select value={reason} onChange={e => setReason(e.target.value)}>
            {reasons.map(name => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        {isCustomReason && (
          <label className="store-field">
            <span>Your reason</span>
            <input autoFocus maxLength={80} value={customReason} onChange={e => setCustomReason(e.target.value)} placeholder={type === 'remove' ? 'e.g. Gas cylinder' : 'e.g. Change from bank'} />
          </label>
        )}
        <label className="store-field">
          <span>Note (optional)</span>
          <input maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder={type === 'remove' ? 'e.g. Slip no. or who took it' : ''} />
        </label>
      </div>
      <p className="store-muted">
        {type === 'remove' && cents > 0 && !tooMuch ? `Cash left in drawer after this: ${rs(inHandCents - cents)}. ` : ''}
        This is saved in the cash record with your name and the time.
      </p>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button type="button" className="store-btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button className={'store-btn' + (type === 'remove' ? ' danger-solid' : '')} disabled={busy}>
          {busy ? 'Saving…' : type === 'remove' ? 'Remove cash' : 'Add cash'}
        </button>
      </div>
    </form>
  )
}
