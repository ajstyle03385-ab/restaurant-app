import { useEffect, useMemo, useState } from 'react'
import { Banknote, Check, CreditCard, Download, Minus, Plus, Search, Smartphone, X } from 'lucide-react'
import { serviceRequest, subscribeRealtime } from './service'
import { usePayments } from './usePayments'
import { localDate, money } from './model'
import type { Payment } from './payments'
import { downloadCsv } from '../store/api'
import '../Store.css'
import './PaymentsCash.css'

type CashMovement = { id: string; type: 'remove' | 'add'; amountCents: number; reason: string; note: string; by: string; byRole: string; at: string }
type Method = Payment['method']
type Period = 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom'

const CUSTOM_REASON = 'Custom reason…'

const ADD_REASONS = ['Opening cash (float)', 'Change added to drawer', 'Correction', CUSTOM_REASON]
const QUICK_AMOUNTS = [500, 1000, 5000, 10000]
const METHODS: { id: Method; label: string; icon: typeof Banknote }[] = [
  { id: 'Cash', label: 'Cash', icon: Banknote },
  { id: 'Card', label: 'Card', icon: CreditCard },
  { id: 'Online', label: 'Online', icon: Smartphone },
]
const rs = (cents: number) => money(cents / 100)
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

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
  if (period === 'all') return ['0000-00-00', '9999-99-99']
  return [from || today, to || today]
}

/**
 * Admin → Payments & Cash: how much came in by Cash, Card and Online, every payment in one list,
 * and the cash drawer, where the owner/manager can remove cash (card and online can not be touched).
 */
export default function PaymentsCash({ isOwner = false }: { isOwner?: boolean }) {
  const { payments, paymentError } = usePayments()
  const [period, setPeriod] = useState<Period>('today')
  const [from, setFrom] = useState(() => dayOffset(0))
  const [to, setTo] = useState(() => dayOffset(0))
  const [method, setMethod] = useState<Method | 'All'>('All')
  const [query, setQuery] = useState('')
  const [cash, setCash] = useState<{ movements: CashMovement[]; cashInHandCents: number } | null>(null)
  const [cashError, setCashError] = useState('')
  const [form, setForm] = useState<'remove' | 'add' | null>(null)
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    // The cash drawer and its removals are private to the owner.
    if (!isOwner) return
    let alive = true
    serviceRequest('cash')
      .then(data => {
        if (alive) {
          setCash(data)
          setCashError('')
        }
      })
      .catch(problem => {
        if (alive) setCashError(problem instanceof Error ? problem.message : 'Could not load the cash drawer.')
      })
    return () => {
      alive = false
    }
  }, [version, payments.length, isOwner])

  useEffect(
    () =>
      subscribeRealtime(event => {
        if (event.type === 'cash:updated' || event.type === 'order:paid') setVersion(v => v + 1)
      }),
    []
  )

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  const [start, end] = range(period, from, to)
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
  const totals = Object.fromEntries(
    METHODS.map(m => {
      const list = inPeriod.filter(p => p.method === m.id)
      return [m.id, { count: list.length, cents: list.reduce((sum, p) => sum + p.amountCents, 0) }]
    })
  ) as Record<Method, { count: number; cents: number }>
  const totalCents = inPeriod.reduce((sum, p) => sum + p.amountCents, 0)
  // Tax collected in the period, per tax name (GST, service charge…), for tax returns.
  const taxByName = new Map<string, number>()
  for (const p of inPeriod) {
    const lines = p.taxLines ?? (p.taxCents ? [{ name: 'Tax', cents: p.taxCents }] : [])
    for (const line of lines) taxByName.set(line.name, (taxByName.get(line.name) || 0) + line.cents)
  }
  const taxTotal = [...taxByName.values()].reduce((sum, cents) => sum + cents, 0)

  const rows = inPeriod.filter(p => {
    if (method !== 'All' && p.method !== method) return false
    const text = `${p.order.mode === 'Dine-in' ? 'table ' + p.order.table : 'takeaway'} ${p.orderId.slice(0, 6)} ${p.cashier} ${p.reference}`.toLowerCase()
    return text.includes(query.trim().toLowerCase())
  })

  // Only cash the owner ADDED is listed; removals are not saved or shown anywhere.
  const movements = (cash?.movements || []).filter(m => {
    const day = localDate(m.at)
    return m.type === 'add' && day >= start && day <= end
  })
  const added = movements.reduce((sum, m) => sum + m.amountCents, 0)

  return (
    <section className="store-shell embedded payments-cash">
      <div className="module-header-bar">
        <div className="module-caption">
          <h1>Payments & Cash</h1>
          <p>How much came in by cash, card and online{isOwner ? ' — and the cash drawer' : ''}.</p>
        </div>
        <div className="pc-periods store-segment">
          {(
            [
              ['today', 'Today'],
              ['yesterday', 'Yesterday'],
              ['week', 'Last 7 days'],
              ['month', 'This month'],
              ['all', 'All time'],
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
          return (
            <button key={m.id} className={'pc-method ' + m.id.toLowerCase() + (method === m.id ? ' active' : '')} onClick={() => setMethod(method === m.id ? 'All' : m.id)}>
              <span className="pc-method-head">
                <Icon size={18} /> {m.label}
              </span>
              <strong>{rs(totals[m.id].cents)}</strong>
              <small>
                {totals[m.id].count} payment{totals[m.id].count === 1 ? '' : 's'}
                {totalCents ? ` · ${Math.round((totals[m.id].cents / totalCents) * 100)}%` : ''}
              </small>
            </button>
          )
        })}
        <div className="pc-method total">
          <span className="pc-method-head">Total received</span>
          <strong>{rs(totalCents)}</strong>
          <small>{inPeriod.length} payments</small>
        </div>
      </div>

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

      {isOwner && (
      <div className="store-card pc-drawer">
        <div className="store-card-head">
          <div>
            <h2>Cash drawer</h2>
            <small className="store-muted">Only you (the owner) can see this. Removed cash is not saved or shown anywhere — only the drawer amount goes down. Card and online money is not part of the drawer.</small>
          </div>
          <div className="pc-drawer-actions">
            <button className="store-btn ghost small" onClick={() => setForm(form === 'add' ? null : 'add')}>
              <Plus size={13} /> Add cash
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
              <strong>{rs(totals.Cash.cents)}</strong>
            </div>
            <div>
              <span>Added in this period</span>
              <strong className="plus">{added ? '+' + rs(added) : rs(0)}</strong>
            </div>
          </div>
        )}
        {form && cash && (
          <CashForm
            type={form}
            inHandCents={cash.cashInHandCents}
            onCancel={() => setForm(null)}
            onSaved={(next, message) => {
              setCash(next)
              setForm(null)
              setNotice(message)
            }}
          />
        )}
        {movements.length > 0 && (
          <div className="store-table-wrap">
            <table className="store-table compact">
              <thead>
                <tr>
                  <th>Cash added</th>
                  <th className="num">Amount</th>
                  <th>Reason</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {movements.map(m => (
                  <tr key={m.id}>
                    <td>{when(m.at)}</td>
                    <td className="num plus">+{rs(m.amountCents)}</td>
                    <td>
                      {m.reason}
                      {m.note && <small> · {m.note}</small>}
                    </td>
                    <td>{m.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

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
              downloadCsv(`payments-${start === '0000-00-00' ? 'all' : start}-to-${end === '9999-99-99' ? 'now' : end}.csv`, [
                ['Date', 'Bill', 'Table / takeaway', 'Method', 'Amount', 'Discount', 'Tax', 'Tax details', 'Cash received', 'Change', 'Reference', 'Cashier'],
                ...rows.map(p => [
                  p.created,
                  p.orderId.slice(0, 6).toUpperCase(),
                  p.order.mode === 'Dine-in' ? 'Table ' + p.order.table : 'Takeaway',
                  p.method,
                  p.amountCents / 100,
                  (p.discountCents || 0) / 100,
                  (p.taxCents || 0) / 100,
                  (p.taxLines || []).map(line => `${line.name} ${line.cents / 100}`).join('; '),
                  p.method === 'Cash' ? p.tenderedCents / 100 : '',
                  p.method === 'Cash' ? p.changeCents / 100 : '',
                  p.reference,
                  p.cashier,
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
                {rows.map(p => (
                  <tr key={p.id}>
                    <td>{when(p.created)}</td>
                    <td>#{p.orderId.slice(0, 6).toUpperCase()}</td>
                    <td>{p.order.mode === 'Dine-in' ? 'Table ' + p.order.table : 'Takeaway'}</td>
                    <td>
                      <span className={'pc-badge ' + p.method.toLowerCase()}>{p.method}</span>
                    </td>
                    <td className="num">
                      <strong>{rs(p.amountCents)}</strong>
                      {p.discountCents ? <small> · disc. {rs(p.discountCents)}</small> : null}
                    </td>
                    <td>{p.cashier}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
  onSaved: (next: { movements: CashMovement[]; cashInHandCents: number }, message: string) => void
}) {
  const reasons = ADD_REASONS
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
    if (!(cents > 0)) return setError('Enter the amount.')
    if (!/^\d+(\.\d{1,2})?$/.test(amount.trim())) return setError('Use numbers only, with up to 2 decimals.')
    if (tooMuch) return setError(`Only ${rs(inHandCents)} is in the drawer.`)
    if (type === 'add' && isCustomReason && !customReason.trim()) return setError('Write the reason.')
    setBusy(true)
    setError('')
    try {
      // Removals send only the amount: nothing else about them is stored.
      const body = type === 'remove' ? { id, type, amount: amount.trim() } : { id, type, amount: amount.trim(), reason: isCustomReason ? customReason.trim() : reason, note: note.trim() }
      const result = await serviceRequest('cash', body)
      onSaved(result, `${rs(cents)} ${type === 'remove' ? 'removed from' : 'added to'} the cash drawer.`)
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
        {type === 'add' && (
          <>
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
                <input autoFocus maxLength={80} value={customReason} onChange={e => setCustomReason(e.target.value)} placeholder="e.g. Change from bank" />
              </label>
            )}
            <label className="store-field">
              <span>Note (optional)</span>
              <input maxLength={200} value={note} onChange={e => setNote(e.target.value)} />
            </label>
          </>
        )}
      </div>
      {type === 'remove' && cents > 0 && !tooMuch && <p className="store-muted">Cash left in drawer after this: {rs(inHandCents - cents)}</p>}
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
