import { useState } from 'react'
import { Undo2, X } from 'lucide-react'
import { money } from './admin/model'
import type { Payment } from './admin/payments'
import { refundOrder } from './admin/service'
import './Billing.css'

const QUICK_REASONS = ['Wrong item', 'Cold / bad food', 'Customer complaint', 'Charged twice', 'Other']
const AMOUNT = /^\d+(\.\d{1,2})?$/
const rs = (cents: number) => money(cents / 100)

/**
 * Gives money back on a paid bill: all of it or a part, always with a reason.
 * Only the owner and managers get here; the server checks the role, the amount and the cash in the drawer.
 */
export default function RefundDialog({
  payment,
  refundedCents,
  place,
  onClose,
  onRefunded,
}: {
  payment: Payment
  /** Already given back on this bill. */
  refundedCents: number
  /** "Table 4 · #1A2B3C", for the heading. */
  place: string
  onClose: () => void
  onRefunded: (amountCents: number) => void
}) {
  // One id for this dialog: a request sent twice on a weak network is one refund, not two.
  const [id] = useState(() => crypto.randomUUID())
  const [amount, setAmount] = useState('')
  const [picked, setPicked] = useState('')
  const [detail, setDetail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const leftCents = Math.max(0, payment.amountCents - refundedCents)
  const typed = amount.trim()
  const cents = AMOUNT.test(typed) ? Math.round(Number(typed) * 100) : null
  const tooMuch = cents !== null && cents > leftCents
  const needsDetail = picked === '' || picked === 'Other'
  const reason = needsDetail ? detail.trim() : picked + (detail.trim() ? ': ' + detail.trim() : '')

  async function confirm(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (cents === null || cents <= 0) return setError('Enter the amount to refund, e.g. 500 or 500.50.')
    if (tooMuch) return setError(`Only ${rs(leftCents)} of this bill can still be refunded.`)
    if (reason.length < 3) return setError(picked === 'Other' ? 'Type the reason for the refund.' : 'Choose or type a reason first.')
    setBusy(true)
    setError('')
    try {
      await refundOrder(payment.orderId, typed, reason.slice(0, 200), undefined, id)
      onRefunded(cents)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The refund could not be saved.')
      setBusy(false)
    }
  }

  return (
    <div className="sheet-overlay" role="dialog" aria-modal="true" aria-label={'Refund ' + place}>
      <form className="sheet-dialog" onSubmit={confirm}>
        <header>
          <div>
            <h2>Refund this bill</h2>
            <p>
              {place} · paid by {payment.method.toLowerCase()}
            </p>
          </div>
          <button type="button" className="sheet-close" aria-label="Close without refunding" onClick={onClose} disabled={busy}>
            <X size={20} />
          </button>
        </header>

        <dl className="sheet-figures">
          <div>
            <dt>Paid</dt>
            <dd>{rs(payment.amountCents)}</dd>
          </div>
          <div>
            <dt>Already refunded</dt>
            <dd>{refundedCents ? '−' + rs(refundedCents) : rs(0)}</dd>
          </div>
          <div className="strong">
            <dt>Can still be refunded</dt>
            <dd>{rs(leftCents)}</dd>
          </div>
        </dl>

        <label className="sheet-field">
          <span>Amount to refund</span>
          <input
            autoFocus
            inputMode="decimal"
            className={'sheet-money' + (tooMuch ? ' invalid' : '')}
            value={amount}
            placeholder="0"
            onChange={event => setAmount(event.target.value)}
            disabled={busy}
          />
        </label>
        <div className="sheet-chips">
          <button
            type="button"
            className={cents === leftCents && leftCents > 0 ? 'on' : ''}
            disabled={busy || leftCents <= 0}
            onClick={() => setAmount((leftCents / 100).toFixed(leftCents % 100 ? 2 : 0))}
          >
            Full refund ({rs(leftCents)})
          </button>
        </div>
        {tooMuch ? (
          <p className="sheet-hint danger">Only {rs(leftCents)} of this bill can still be refunded.</p>
        ) : (
          <p className="sheet-hint">
            {payment.method === 'Cash'
              ? 'The cash is taken out of the drawer.'
              : `This records the refund. Send the money back through the ${payment.method === 'Card' ? 'card machine' : 'bank or wallet app'}.`}
            {cents !== null && cents > 0 ? ` Left on the bill after this: ${rs(leftCents - cents)}.` : ''}
          </p>
        )}

        <span className="sheet-label">Why is it refunded?</span>
        <div className="sheet-chips">
          {QUICK_REASONS.map(text => (
            <button key={text} type="button" className={picked === text ? 'on' : ''} aria-pressed={picked === text} disabled={busy} onClick={() => setPicked(picked === text ? '' : text)}>
              {text}
            </button>
          ))}
        </div>
        <textarea
          aria-label="Reason for the refund"
          placeholder={needsDetail ? 'Type the reason…' : 'Add a detail (optional)…'}
          maxLength={160}
          value={detail}
          onChange={event => setDetail(event.target.value)}
          disabled={busy}
        />

        {error && (
          <p className="sheet-error" role="alert">
            {error}
          </p>
        )}
        <div className="sheet-actions">
          <button type="button" onClick={onClose} disabled={busy}>
            Keep the bill
          </button>
          <button type="submit" className="danger" disabled={busy}>
            <Undo2 size={17} /> {busy ? 'Refunding…' : cents !== null && cents > 0 && !tooMuch ? `Refund ${rs(cents)}` : 'Refund'}
          </button>
        </div>
      </form>
    </div>
  )
}
