import { logoFor } from './admin/brand-logos'
import { serviceRequest, refreshOrders, syncWorkspaceToServer, isDemoMode, refundList, tellBillPrinted } from './admin/service'
import { Fragment, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Banknote, CreditCard, Smartphone, Undo2 } from 'lucide-react'
import {
  buildWhatsAppUrl,
  putWorkspaceRaw,
  dataSchema,
  money,
  restaurantTimeZone,
  type Brand,
  type Order,
} from './admin/model'
import { brandsOf, brandsOnOrder } from './admin/brands'
import { loadDemoWorkspace } from './admin/demo-data'
import { loadPayments, toCents, type Payment, type Refund } from './admin/payments'
import { appliesTo, computeTaxLines, taxLabel, type BillTax, type TaxLine } from './admin/taxes'
import RefundDialog from './RefundDialog'
import './Billing.css'

const GST_RATES = [5, 13, 16, 17, 18]
const messageId = () => 'msg-bill-' + Date.now()
// Only a tax named exactly "GST" goes in the GST section; e.g. "Card GST" stays an other tax.
const isGst = (name: string) => name.trim().toLowerCase() === 'gst'
const shortDate = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: restaurantTimeZone(), month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

type BillLine = Order['lines'][number]
/** One restaurant's part of a bill shared by several: its dishes, and its part of the discount and the taxes. */
type BrandPart = NonNullable<Payment['brands']>[number]
const lineCents = (line: BillLine) => Math.round(line.price * 100) * line.qty

/** Splits `total` over the parts in proportion to `weights`, in whole cents. The server's rule (backend/src/brands.ts). */
function splitCents(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!sum) return weights.map((_, index) => (index === 0 ? total : 0))
  const parts = weights.map(weight => Math.floor((total * weight) / sum))
  let left = total - parts.reduce((a, b) => a + b, 0)
  // Leftover cents go to the largest parts first; ties go to the restaurant that comes first on the bill.
  const order = weights.map((weight, index) => ({ weight, index })).sort((a, b) => b.weight - a.weight || a.index - b.index)
  for (let i = 0; left > 0; i = (i + 1) % order.length, left--) parts[order[i].index]++
  return parts
}

/**
 * How an unpaid bill will divide between its restaurants once it is paid: a preview worked out the way the
 * server does it. A paid bill never uses this; it shows the parts the server saved with the payment.
 */
function previewParts(lines: BillLine[], brandOf: (line: BillLine) => Brand, discountCents: number, taxCents: number): BrandPart[] {
  const found = new Map<string, { name: string; cents: number }>()
  for (const line of lines) {
    const brand = brandOf(line)
    found.set(brand.id, { name: brand.name, cents: (found.get(brand.id)?.cents || 0) + lineCents(line) })
  }
  const ids = [...found.keys()]
  const subtotals = ids.map(id => found.get(id)!.cents)
  const discounts = splitCents(discountCents, subtotals)
  const taxable = subtotals.map((cents, index) => cents - discounts[index])
  const taxes = splitCents(taxCents, taxable)
  return ids.map((id, index) => ({
    id,
    name: found.get(id)!.name,
    subtotalCents: subtotals[index],
    discountCents: discounts[index],
    taxCents: taxes[index],
    amountCents: taxable[index] + taxes[index],
  }))
}

/** Money given back on one payment, oldest first. Follows the same refresh signal as payments. */
function useRefunds(paymentId?: string): Refund[] {
  const [all, setAll] = useState<Refund[]>(refundList)
  useEffect(() => {
    const load = () => setAll(refundList())
    window.addEventListener('restaurant-payments-changed', load)
    return () => window.removeEventListener('restaurant-payments-changed', load)
  }, [])
  if (!paymentId) return []
  return all.filter(refund => refund.paymentId === paymentId).sort((a, b) => a.created.localeCompare(b.created))
}

export default function Billing({
  order,
  cashier,
  canRefund = false,
  onClose,
  onPaid,
}: {
  order: Order
  cashier: string
  /** Owner and manager may give money back on a paid bill. The server refuses everyone else. */
  canRefund?: boolean
  onClose: () => void
  onPaid: () => void
}) {
  const [method, setMethod] = useState<Payment['method']>('Cash')
  const [received, setReceived] = useState('')
  const [reference, setReference] = useState('')
  const [refunding, setRefunding] = useState(false)
  const [refundNotice, setRefundNotice] = useState('')
  const [discountPercent, setDiscountPercent] = useState(0)
  const [pendingDiscountPct, setPendingDiscountPct] = useState<number | null>(
    order.membershipDiscount && order.membershipDiscount > 0 ? order.membershipDiscount : null
  )
  const [printMode, setPrintMode] = useState<'receipt' | 'kot'>('receipt')
  // Which bill the preview shows and the print button prints: 'all' (the whole order) or one restaurant's id.
  const [billOf, setBillOf] = useState('all')
  const [error, setError] = useState('')
  const [discountMsgSent, setDiscountMsgSent] = useState('')
  const [busy, setBusy] = useState(false)
  const [payment, setPayment] = useState(() => {
    try {
      return loadPayments().find(p => p.orderId === order.id)
    } catch {
      return undefined
    }
  })
  const [settings] = useState(() => loadDemoWorkspace().data.settings)
  // Taxes set up by the admin; "auto" ones start ticked. The cashier can untick any and add one-off custom taxes.
  const allPresets = settings.taxes || []
  // GST has its own section with a custom rate; every other tax (service charge, card fee…) is under "Other taxes".
  const gstPreset = allPresets.find(tax => isGst(tax.name) && tax.kind === 'percent')
  const presets = allPresets.filter(tax => !isGst(tax.name))
  const [gstOn, setGstOn] = useState(() => Boolean(gstPreset?.auto && appliesTo(gstPreset, 'Cash')))
  const [gstRate, setGstRate] = useState(() => String(gstPreset?.value ?? 16))
  const [gstCustom, setGstCustom] = useState(() => Boolean(gstPreset && !GST_RATES.includes(gstPreset.value)))
  const [untickedTaxes, setUntickedTaxes] = useState(() => new Set(presets.filter(tax => !tax.auto).map(tax => tax.id)))
  const [customTaxes, setCustomTaxes] = useState<(BillTax & { id: string })[]>([])
  const [customForm, setCustomForm] = useState<{ name: string; kind: BillTax['kind']; value: string } | null>(null)

  const bill = payment?.order || order
  const subtotalCents = payment?.subtotalCents ?? Math.round(bill.total * 100)
  const discountCents =
    payment?.discountCents ?? (discountPercent ? Math.round((subtotalCents * discountPercent) / 100) : 0)
  const taxableCents = Math.max(0, subtotalCents - discountCents)
  const gstValue = Number(gstRate)
  const gstValid = gstValue > 0 && gstValue <= 100
  const gstTax: BillTax | null = gstOn && gstValid ? { name: gstPreset?.name || 'GST', kind: 'percent', value: Math.round(gstValue * 100) / 100 } : null
  const appliedTaxes: BillTax[] = [
    ...(gstTax ? [gstTax] : []),
    ...presets.filter(tax => appliesTo(tax, method) && !untickedTaxes.has(tax.id)),
    ...customTaxes,
  ].map(({ name, kind, value }) => ({ name, kind, value }))
  const taxLines: TaxLine[] = payment
    ? payment.taxLines ?? (payment.taxCents ? [{ name: 'Tax', kind: 'fixed', value: payment.taxCents / 100, cents: payment.taxCents }] : [])
    : computeTaxLines(taxableCents, appliedTaxes)
  const taxCents = payment?.taxCents ?? taxLines.reduce((sum, line) => sum + line.cents, 0)
  const payableCents = payment?.amountCents ?? taxableCents + taxCents
  // A bill can be given back in parts; what is left of it is what the guest really paid.
  const refunds = useRefunds(payment?.id)
  const refundedTotal = refunds.reduce((sum, refund) => sum + refund.amountCents, 0)
  const netPaidCents = Math.max(0, payableCents - refundedTotal)
  // The discount is always a percentage of the subtotal; a reopened receipt works it out from the saved amounts.
  const discountShown = payment ? (subtotalCents ? Math.round((discountCents * 1000) / subtotalCents) / 10 : 0) : discountPercent

  // Restaurants sharing the place. `shared` is empty for a single restaurant, and then nothing below changes.
  const brands = brandsOf(settings)
  // The restaurants with dishes on this bill. A paid bill keeps the division saved with its payment.
  const shared: Brand[] = !brands.length
    ? []
    : payment
      ? (payment.brands || []).map(part => brands.find(brand => brand.id === part.id) || { id: part.id, name: part.name })
      : brandsOnOrder(brands, bill.lines)
  const brandOfLine = (line: BillLine) => shared.find(brand => brand.id === line.brand) || shared[0]
  const parts: BrandPart[] = shared.length < 2 ? [] : payment ? payment.brands || [] : previewParts(bill.lines, brandOfLine, discountCents, taxCents)
  // One restaurant's own bill: the one chosen on a shared bill, or the only restaurant on the order.
  const picked = shared.length >= 2 ? shared.find(brand => brand.id === billOf) : undefined
  const pickedPart = picked ? parts.find(part => part.id === picked.id) : undefined
  const headBrand = picked || (shared.length === 1 ? shared[0] : undefined)
  const head = headBrand
    ? {
        logo: headBrand.logo,
        name: headBrand.name,
        // They share one building: a restaurant without its own address or phone prints the place's.
        address: headBrand.address?.trim() || settings.address,
        phone: headBrand.phone?.trim() || settings.phone,
        footer: headBrand.receiptFooter?.trim() || settings.receiptFooter?.trim(),
      }
    : { logo: logoFor(settings.name, settings.logo), name: settings.name, address: settings.address, phone: settings.phone, footer: settings.receiptFooter?.trim() }
  const together = shared.length > 2 ? 'All together' : 'Both together'
  const placeLabel = bill.mode === 'Dine-in' ? 'table ' + bill.table : 'takeaway'
  // A restaurant's part of the taxes is one amount; it carries the rate only when the bill has a single percentage tax.
  const partTaxLabel =
    taxLines.length === 1 ? (taxLines[0].kind === 'percent' ? taxLabel(taxLines[0]) : taxLines[0].name) : `Taxes (${taxLines.map(line => line.name).join(', ')})`
  const shownRefunds = picked ? refunds.filter(refund => refund.brand === picked.id) : refunds
  const shownRefundedTotal = shownRefunds.reduce((sum, refund) => sum + refund.amountCents, 0)
  const brandName = (id?: string) => (id && shared.length >= 2 ? shared.find(brand => brand.id === id)?.name : undefined)
  const receiptButton =
    shared.length >= 2 ? (picked ? `Print ${picked.name} bill` : `Print ${together.toLowerCase()}`) : payment ? 'Print 80mm Customer Receipt' : 'Print 80mm Unpaid Bill'
  const lineRow = (line: BillLine, index: number) => (
    <tr key={line.id + '-' + index}>
      <td>
        {line.qty} × {line.name}
      </td>
      <td>{money(line.price * line.qty)}</td>
    </tr>
  )

  function addCustomTax() {
    if (!customForm) return
    const value = Number(customForm.value)
    if (!customForm.name.trim()) return setError('Give the custom tax a name, e.g. Sales tax.')
    if (!(value > 0) || (customForm.kind === 'percent' && value > 100)) return setError('Enter a valid tax rate or amount.')
    setError('')
    setCustomTaxes(prev => [...prev, { id: crypto.randomUUID(), name: customForm.name.trim().slice(0, 40), kind: customForm.kind, value: Math.round(value * 100) / 100 }])
    setCustomForm(null)
  }

  // Taxes on this bill as rows with a remove button; the dropdown offers the rest plus "Other tax…".
  const appliedRows = [
    ...presets
      .filter(tax => appliesTo(tax, method) && !untickedTaxes.has(tax.id))
      .map(tax => ({ key: tax.id, name: tax.name, kind: tax.kind, value: tax.value, remove: () => setUntickedTaxes(prev => new Set(prev).add(tax.id)) })),
    ...customTaxes.map(tax => ({ key: tax.id, name: tax.name, kind: tax.kind, value: tax.value, remove: () => setCustomTaxes(prev => prev.filter(t => t.id !== tax.id)) })),
  ]
  const addablePresets = presets.filter(tax => appliesTo(tax, method) && untickedTaxes.has(tax.id))
  const otherMethodPresets = presets.filter(tax => !appliesTo(tax, method))

  let change: number | null = null
  try {
    change = toCents(received) - payableCents
  } catch {
    /* validate on submit */
  }

  function logDiscountNotification(pct: number, savedAmount: number) {
    if (pct <= 0) return
    try {
      const ws = loadDemoWorkspace().data
      const custName = bill.customerName || 'Valued Guest'
      const memId = bill.customerId || 'WALK-IN'
      const phone = bill.customerPhone || ''
      const msgText = `Dear ${custName} (${memId}), thank you for dining at ${settings.name}! A ${pct}% Discount (You saved ${money(
        savedAmount
      )}) was applied to your bill. Final Paid: ${money(payableCents / 100)}.`
      const nextMessages = [
        {
          id: messageId(),
          archived: false,
          values: {
            memberId: memId,
            customerName: custName,
            phone,
            type: 'Bill Discount Applied',
            discount: `${pct}%`,
            text: msgText,
            sentAt: new Date().toISOString(),
            sentBy: cashier || 'Cashier',
          },
        },
        ...(ws.records.messages || []),
      ]
      const updated = dataSchema.parse({
        ...ws,
        records: { ...ws.records, messages: nextMessages },
      })
      putWorkspaceRaw(JSON.stringify(updated))
      // The note for the guest is extra: the payment itself is already saved, so a failure here stays quiet.
      void syncWorkspaceToServer(updated).catch(() => {})
      setDiscountMsgSent(msgText)
    } catch {
      // ignore storage errors
    }
  }

  async function pay() {
    if (busy) return
    if (gstOn && !gstValid) {
      setError('Enter a GST rate between 0.01% and 100%, or switch GST off.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const saved = await serviceRequest('orders/' + encodeURIComponent(order.id) + '/pay', {
        method,
        received: method === 'Cash' ? received : (payableCents / 100).toFixed(2),
        discountPercent: discountPercent || undefined,
        taxes: appliedTaxes,
        // What this screen shows. If a dish was added a second ago the server refuses instead of charging blind.
        expectedCents: payableCents,
        // Card slip number or online transfer id, when the cashier typed one.
        reference: method === 'Cash' ? undefined : reference.trim() || undefined,
      })
      setPayment(saved)
      if (discountPercent > 0) {
        logDiscountNotification(discountPercent, discountCents / 100)
      }
      await refreshOrders()
      onPaid()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payment could not be confirmed. Reopen the bill before retrying.')
    } finally {
      setBusy(false)
    }
  }

  // Exact amount, rounded up to the next Rs 100 / Rs 500, and common Pakistani notes.
  const quickCashAmounts = [
    payableCents / 100,
    Math.ceil(payableCents / 100 / 100) * 100,
    Math.ceil(payableCents / 100 / 500) * 500,
    1000,
    5000,
  ].filter((v, idx, arr) => v >= payableCents / 100 && arr.indexOf(v) === idx)

  const receipt =
    printMode === 'kot' ? (
      <section className="print-receipt">
        <h2>KITCHEN ORDER TICKET (KOT)</h2>
        <p>{settings.name}</p>
        <h3>{bill.mode === 'Dine-in' ? 'TABLE ' + bill.table : 'TAKEAWAY'}</h3>
        <p>Order #{bill.id.slice(0, 8).toUpperCase()}</p>
        {bill.customerName && (
          <p>
            Member: {bill.customerName} ({bill.customerId || bill.membershipTier})
          </p>
        )}
        {bill.waiterName && <p>Waiter: {bill.waiterName}</p>}
        {bill.priority && <p>Priority: {bill.priority}</p>}
        <p>{new Date(bill.created).toLocaleString('en-US', { timeZone: restaurantTimeZone() })}</p>
        <table>
          <thead>
            <tr>
              <th>Qty / Dish</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {bill.lines.map(line => (
              <tr key={line.id}>
                <td>
                  <strong>{line.qty} ×</strong> {line.name}
                </td>
                <td>{(bill.readyItems || []).includes(line.id) || bill.status === 'Ready' ? 'READY' : 'COOK'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {bill.note && <p>NOTE: {bill.note}</p>}
      </section>
    ) : (
      <section className="print-receipt">
        {head.logo && <img className="receipt-logo" src={head.logo} alt="" />}
        {/* The logo already carries the restaurant's name; the name is printed only when there is no logo. */}
        {!head.logo && <h2>{head.name}</h2>}
        {head.address && <p className="receipt-centre">{head.address}</p>}
        {head.phone && <p className="receipt-centre">{head.phone}</p>}
        <h3>{payment ? 'PAID' : 'UNPAID BILL'}</h3>
        {picked ? (
          <p className="receipt-part">
            Part of order #{bill.id.slice(0, 6).toUpperCase()}, {placeLabel}
          </p>
        ) : (
          <>
            <p>Order #{bill.id.slice(0, 8).toUpperCase()}</p>
            <p>{bill.mode === 'Dine-in' ? 'Table ' + bill.table : 'Takeaway'}</p>
          </>
        )}
        {bill.customerName && (
          <p>
            Guest: {bill.customerName} ({bill.customerId || bill.membershipTier})
          </p>
        )}
        {bill.waiterName && <p>Served by: {bill.waiterName}</p>}
        <p>
          {new Date(payment?.created || bill.created).toLocaleString('en-US', {
            timeZone: restaurantTimeZone(),
          })}
        </p>
        <table>
          <thead>
            <tr>
              <th>Qty / item</th>
              <th>Amount</th>
            </tr>
          </thead>
          {picked ? (
            <tbody>{bill.lines.filter(line => brandOfLine(line).id === picked.id).map(lineRow)}</tbody>
          ) : shared.length >= 2 ? (
            // Both together: the dishes under their restaurant, each with its own subtotal.
            <tbody>
              {shared.map(brand => {
                const own = bill.lines.filter(line => brandOfLine(line).id === brand.id)
                return (
                  <Fragment key={brand.id}>
                    <tr className="receipt-group">
                      <th colSpan={2}>{brand.name}</th>
                    </tr>
                    {own.map(lineRow)}
                    <tr className="receipt-group-sum">
                      <td>{brand.name} subtotal</td>
                      <td>{money(own.reduce((sum, line) => sum + lineCents(line), 0) / 100)}</td>
                    </tr>
                  </Fragment>
                )
              })}
            </tbody>
          ) : (
            <tbody>{bill.lines.map(lineRow)}</tbody>
          )}
        </table>
        {picked && pickedPart ? (
          <>
            <p>Subtotal: {money(pickedPart.subtotalCents / 100)}</p>
            {pickedPart.discountCents > 0 && (
              <p>
                Discount ({discountShown}%): -{money(pickedPart.discountCents / 100)}
              </p>
            )}
            {pickedPart.taxCents > 0 && (
              <p>
                {partTaxLabel}: +{money(pickedPart.taxCents / 100)}
              </p>
            )}
            <h3>
              Total for {picked.name}: {money(pickedPart.amountCents / 100)}
            </h3>
            {payment && (
              <>
                {/* The money was taken once, for the whole order: no cash received or change on one restaurant's bill. */}
                <p>
                  Paid with the full order: {payment.method}, ref {payment.reference}
                </p>
                <p>Cashier: {payment.cashier}</p>
              </>
            )}
          </>
        ) : (
          <>
            <p>Subtotal: {money(subtotalCents / 100)}</p>
            {discountCents > 0 && (
              <p>
                Discount ({discountShown}%): -{money(discountCents / 100)}
              </p>
            )}
            {taxLines.map((line, index) => (
              <p key={line.name + index}>
                {taxLabel(line)}: +{money(line.cents / 100)}
              </p>
            ))}
            <h3>Total: {money(payableCents / 100)}</h3>
            {payment && (
              <>
                <p>Method: {payment.method}</p>
                <p>Reference: {payment.reference}</p>
                {payment.method === 'Cash' && (
                  <>
                    <p>Cash received: {money(payment.tenderedCents / 100)}</p>
                    <p>Change: {money(payment.changeCents / 100)}</p>
                  </>
                )}
                <p>Cashier: {payment.cashier}</p>
              </>
            )}
          </>
        )}
        {payment && shownRefunds.length > 0 && (
          <div className="receipt-refunds">
            <h3>REFUNDED</h3>
            {shownRefunds.map(refund => (
              <p key={refund.id}>
                {shortDate(refund.created)}: -{money(refund.amountCents / 100)} ({refund.reason}
                {!picked && brandName(refund.brand) ? ', ' + brandName(refund.brand) : ''})
              </p>
            ))}
            <p>Refunded: -{money(shownRefundedTotal / 100)}</p>
            {picked && pickedPart ? (
              <h3>
                Net for {picked.name}: {money(Math.max(0, pickedPart.amountCents - shownRefundedTotal) / 100)}
              </h3>
            ) : (
              <h3>Net paid: {money(netPaidCents / 100)}</h3>
            )}
          </div>
        )}
        <p className="receipt-centre receipt-footer">{head.footer || 'Thank you for dining with us.'}</p>
      </section>
    )

  return createPortal(
    <>
      <div className="billing-overlay">
        <section className="billing-dialog" role="dialog" aria-modal="true" aria-label="Bill and payment">
          <header>
            <div>
              <h2>{payment ? 'Payment recorded' : 'Settle table bill'}</h2>
              <small className="billing-sub">
                {bill.mode === 'Dine-in' ? 'Table ' + bill.table : 'Takeaway'} · #{bill.id.slice(0, 6).toUpperCase()}
                {bill.waiterName ? ` · Waiter: ${bill.waiterName}` : ''}
              </small>
            </div>
            <button onClick={onClose} disabled={busy} aria-label="Close bill">
              ×
            </button>
          </header>

          <div className="billing-columns">
            <div className="bill-left">
              {bill.customerName && (
                <div className="bill-member">
                  <span>
                    👑 <strong>{bill.customerName}</strong> ({bill.customerId || 'Member'}) · {bill.membershipTier || 'Member'}
                  </span>
                  {bill.customerPhone && <small>{bill.customerPhone}</small>}
                </div>
              )}

              <div className="bill-summary" aria-label="Bill summary">
                <div className="bill-row">
                  <span>Subtotal</span>
                  <span>{money(subtotalCents / 100)}</span>
                </div>
                {discountCents > 0 && (
                  <div className="bill-row discount">
                    <span>Discount ({discountShown}%)</span>
                    <span>−{money(discountCents / 100)}</span>
                  </div>
                )}
                {taxLines.map((line, index) => (
                  <div key={line.name + index} className="bill-row">
                    <span>{taxLabel(line)}</span>
                    <span>+{money(line.cents / 100)}</span>
                  </div>
                ))}
                <div className="bill-row total">
                  <span>{payment ? 'Paid' : 'Total to pay'}</span>
                  <strong>{money(payableCents / 100)}</strong>
                </div>
                {payment && refundedTotal > 0 && (
                  <>
                    <div className="bill-row refunded">
                      <span>Refunded</span>
                      <span>−{money(refundedTotal / 100)}</span>
                    </div>
                    <div className="bill-row net">
                      <span>Net paid</span>
                      <span>{money(netPaidCents / 100)}</span>
                    </div>
                  </>
                )}
              </div>

              {discountMsgSent && (
                <div className="bill-note ok">
                  <span>Discount message ready for the guest.</span>
                  {bill.customerPhone && (
                    <a href={buildWhatsAppUrl(bill.customerPhone, discountMsgSent)} target="_blank" rel="noreferrer">
                      Send on WhatsApp ↗
                    </a>
                  )}
                </div>
              )}

              {payment ? (
                <>
                  <div className="billing-success">
                    <strong>{payment.method} payment recorded.</strong>
                    {payment.method === 'Cash' && <p>Return change: {money(payment.changeCents / 100)}</p>}
                    <p>Receipt #{payment.reference} · Synced to Manager & Admin reports.</p>
                  </div>
                  {refundNotice && (
                    <div className="bill-note ok" role="status">
                      <span>{refundNotice}</span>
                    </div>
                  )}
                  {refunds.length > 0 && (
                    <section className="bill-refunds" aria-label="Refunds on this bill">
                      <h3>
                        Refunds
                        <span className={'bill-chip ' + (netPaidCents === 0 ? 'danger' : 'warn')}>{netPaidCents === 0 ? 'Fully refunded' : 'Part refunded'}</span>
                      </h3>
                      <ul>
                        {refunds.map(refund => (
                          <li key={refund.id}>
                            <div>
                              <strong>{refund.reason}</strong>
                              <small>
                                {brandName(refund.brand) ? brandName(refund.brand) + ' · ' : ''}
                                {shortDate(refund.created)} · {refund.by} ({refund.byRole})
                              </small>
                            </div>
                            <b>−{money(refund.amountCents / 100)}</b>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {canRefund && netPaidCents > 0 && (
                    <button
                      type="button"
                      className="billing-refund-btn"
                      onClick={() => {
                        setRefundNotice('')
                        setRefunding(true)
                      }}
                    >
                      <Undo2 size={17} /> Refund
                    </button>
                  )}
                </>
              ) : (
                <>
                  <section className="bill-step">
                    <h3>
                      <b>1</b> Payment method
                    </h3>
                    <div className="billing-methods">
                      {(['Cash', 'Card', 'Online'] as const).map(value => (
                        <button
                          key={value}
                          disabled={busy}
                          aria-pressed={method === value}
                          className={method === value ? 'selected' : ''}
                          onClick={() => {
                            setMethod(value)
                            setError('')
                          }}
                        >
                          {value === 'Cash' ? <Banknote size={24} /> : value === 'Card' ? <CreditCard size={24} /> : <Smartphone size={24} />}
                          {value}
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="bill-step">
                    <h3>
                      <b>2</b> Discount
                    </h3>
                    <div className="adj-pills">
                      {[0, 5, 10, 15, 20].map(pct => (
                        <button
                          key={pct}
                          type="button"
                          className={discountPercent === pct ? 'active' : ''}
                          onClick={() => {
                            if (pct === 0) {
                              setDiscountPercent(0)
                              setPendingDiscountPct(null)
                            } else {
                              setPendingDiscountPct(pct)
                            }
                          }}
                        >
                          {pct === 0 ? 'None' : pct + '%'}
                        </button>
                      ))}
                    </div>
                    {pendingDiscountPct !== null && pendingDiscountPct > 0 && (
                      <div className="bill-confirm">
                        <strong>
                          Give {pendingDiscountPct}% discount (−{money(Math.round((subtotalCents * pendingDiscountPct) / 100) / 100)})?
                        </strong>
                        <div>
                          <button
                            type="button"
                            className="yes"
                            onClick={() => {
                              const pct = pendingDiscountPct
                              setDiscountPercent(pct)
                              setPendingDiscountPct(null)
                            }}
                          >
                            Yes, give discount
                          </button>
                          <button
                            type="button"
                            className="no"
                            onClick={() => {
                              setDiscountPercent(0)
                              setPendingDiscountPct(null)
                            }}
                          >
                            No
                          </button>
                        </div>
                      </div>
                    )}
                  </section>

                  <section className="bill-step">
                    <h3>
                      <b>3</b> GST
                      {gstTax && <span className="bill-step-amount">+{money((computeTaxLines(taxableCents, [gstTax])[0]?.cents || 0) / 100)}</span>}
                    </h3>
                    <div className="gst-toggle">
                      <button type="button" className={!gstOn ? 'active' : ''} disabled={busy} onClick={() => setGstOn(false)}>
                        No GST
                      </button>
                      <button type="button" className={gstOn ? 'active' : ''} disabled={busy} onClick={() => setGstOn(true)}>
                        Add GST
                      </button>
                    </div>
                    {gstOn && (
                      <>
                        <div className="adj-pills">
                          {GST_RATES.map(rate => (
                            <button
                              key={rate}
                              type="button"
                              className={!gstCustom && gstValue === rate ? 'active' : ''}
                              onClick={() => {
                                setGstCustom(false)
                                setGstRate(String(rate))
                              }}
                            >
                              {rate}%
                            </button>
                          ))}
                          <button type="button" className={gstCustom ? 'active' : ''} onClick={() => setGstCustom(true)}>
                            Custom %
                          </button>
                        </div>
                        {gstCustom && (
                          <label className="gst-custom">
                            GST rate (%)
                            <input
                              autoFocus
                              type="number"
                              min="0.01"
                              max="100"
                              step="0.01"
                              inputMode="decimal"
                              value={gstRate}
                              onChange={e => setGstRate(e.target.value)}
                              className={gstValid ? '' : 'invalid'}
                              placeholder="e.g. 16.5"
                            />
                          </label>
                        )}
                      </>
                    )}
                  </section>

                  <section className="bill-step">
                    <h3>
                      <b>4</b> Other taxes
                    </h3>
                    {appliedRows.length === 0 && <p className="bill-muted">No other tax on this bill.</p>}
                    {appliedRows.map(row => (
                      <div key={row.key} className="bill-tax-row">
                        <span>{taxLabel(row)}</span>
                        <b>+{money((computeTaxLines(taxableCents, [row])[0]?.cents || 0) / 100)}</b>
                        <button type="button" aria-label={'Remove ' + row.name} disabled={busy} onClick={row.remove}>
                          ×
                        </button>
                      </div>
                    ))}
                    {customForm ? (
                      <div className="bill-other-tax">
                        <label>
                          Tax name
                          <input
                            autoFocus
                            maxLength={40}
                            value={customForm.name}
                            onChange={e => setCustomForm({ ...customForm, name: e.target.value })}
                            placeholder="e.g. Service charge, Sales tax"
                          />
                        </label>
                        <label>
                          Type
                          <select value={customForm.kind} onChange={e => setCustomForm({ ...customForm, kind: e.target.value as BillTax['kind'] })}>
                            <option value="percent">% of bill</option>
                            <option value="fixed">Fixed Rs</option>
                          </select>
                        </label>
                        <label>
                          {customForm.kind === 'percent' ? 'Rate %' : 'Amount Rs'}
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            inputMode="decimal"
                            value={customForm.value}
                            onChange={e => setCustomForm({ ...customForm, value: e.target.value })}
                            placeholder={customForm.kind === 'percent' ? 'e.g. 17' : 'e.g. 100'}
                          />
                        </label>
                        <div className="bill-other-actions">
                          <button type="button" className="add" onClick={addCustomTax}>
                            Add tax
                          </button>
                          <button type="button" onClick={() => setCustomForm(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="bill-other-buttons">
                        {addablePresets.length > 0 && (
                          <select
                            className="bill-add-tax"
                            value=""
                            disabled={busy}
                            aria-label="Add a saved tax"
                            onChange={e => {
                              const value = e.target.value
                              if (value)
                                setUntickedTaxes(prev => {
                                  const next = new Set(prev)
                                  next.delete(value)
                                  return next
                                })
                            }}
                          >
                            <option value="">+ Add a saved tax…</option>
                            {addablePresets.map(tax => (
                              <option key={tax.id} value={tax.id}>
                                {taxLabel(tax)}
                              </option>
                            ))}
                          </select>
                        )}
                        <button type="button" className="bill-add-other" disabled={busy || customTaxes.length >= 4} onClick={() => setCustomForm({ name: '', kind: 'percent', value: '' })}>
                          + Other tax (type name and rate)
                        </button>
                      </div>
                    )}
                    {otherMethodPresets.length > 0 && (
                      <p className="bill-muted">
                        Not for {method}: {otherMethodPresets.map(tax => `${taxLabel(tax)} — ${tax.methods.join('/')} only`).join(', ')}
                      </p>
                    )}
                  </section>

                  <section className="bill-step">
                    <h3>
                      <b>5</b> {method === 'Cash' ? 'Cash received' : 'Confirm ' + method}
                    </h3>
                    {method === 'Cash' ? (
                      <div className="billing-cash-box">
                        <label className="billing-input">
                          <input
                            autoFocus
                            inputMode="decimal"
                            value={received}
                            placeholder={(payableCents / 100).toFixed(2)}
                            onChange={e => setReceived(e.target.value)}
                            disabled={busy}
                            aria-label="Cash received"
                          />
                          <span>Change to return: {change === null ? '—' : change < 0 ? 'Not enough cash' : money(change / 100)}</span>
                        </label>
                        <div className="quick-cash-pills">
                          {quickCashAmounts.map(amt => (
                            <button key={amt} type="button" onClick={() => setReceived(amt.toFixed(2))} disabled={busy}>
                              {amt === payableCents / 100 ? `Exact (${money(amt)})` : money(amt)}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <>
                        <label className="billing-reference">
                          <span>
                            Slip / transaction number <em>(optional)</em>
                          </span>
                          <input
                            maxLength={60}
                            autoComplete="off"
                            value={reference}
                            placeholder={method === 'Card' ? 'Number printed on the card slip' : 'Transfer or transaction id'}
                            onChange={e => setReference(e.target.value)}
                            disabled={busy}
                          />
                        </label>
                        {isDemoMode() && (
                          <div className="billing-simulator">
                            <p>Demo mode: no real card or bank is charged.</p>
                            <button disabled={busy} onClick={() => setError('Demo declined. No payment saved. Try approval or another method.')}>
                              Simulate decline
                            </button>
                          </div>
                        )}
                      </>
                    )}
                    {error && (
                      <p role="alert" className="billing-error">
                        {error}
                      </p>
                    )}
                    <button className="billing-pay" disabled={busy} onClick={() => void pay()}>
                      {busy ? 'Recording…' : `${method === 'Cash' ? 'Record cash' : 'Confirm ' + method} · ${money(payableCents / 100)}`}
                    </button>
                  </section>
                </>
              )}

              <div className="billing-print-actions">
                <button
                  type="button"
                  className="billing-print"
                  onClick={() => {
                    setPrintMode('receipt')
                    setTimeout(() => window.print(), 50)
                    // The unpaid bill is the one a waiter carries to the table.
                    if (!payment && order.mode === 'Dine-in') tellBillPrinted(order.id)
                  }}
                >
                  {receiptButton}
                </button>
                <button
                  type="button"
                  className="billing-print kot-print-btn"
                  onClick={() => {
                    setPrintMode('kot')
                    setTimeout(() => window.print(), 50)
                  }}
                >
                  Print Kitchen Ticket (KOT)
                </button>
              </div>
              <p className="billing-hint">
                {shared.length >= 2 ? `One payment for the whole order. Above the bill preview, choose which bill to print: ${together.toLowerCase()} or one restaurant's. ` : ''}
                Choose your thermal printer or Save as PDF. Designed for an 80 mm receipt.
              </p>
            </div>
            <div className="receipt-preview">
              <div className="receipt-preview-tabs">
                <button
                  type="button"
                  className={printMode === 'receipt' ? 'active' : ''}
                  onClick={() => setPrintMode('receipt')}
                >
                  Customer Bill
                </button>
                <button
                  type="button"
                  className={printMode === 'kot' ? 'active' : ''}
                  onClick={() => setPrintMode('kot')}
                >
                  Kitchen KOT
                </button>
              </div>
              {shared.length >= 2 && printMode === 'receipt' && (
                <div className="receipt-preview-tabs receipt-bill-choice" role="group" aria-label="Which bill to print">
                  <button type="button" className={picked ? '' : 'active'} aria-pressed={!picked} onClick={() => setBillOf('all')}>
                    {together}
                  </button>
                  {shared.map(brand => (
                    <button key={brand.id} type="button" className={picked?.id === brand.id ? 'active' : ''} aria-pressed={picked?.id === brand.id} onClick={() => setBillOf(brand.id)}>
                      {brand.logo && <img src={brand.logo} alt="" />}
                      <span>{brand.name}</span>
                    </button>
                  ))}
                </div>
              )}
              {receipt}
            </div>
          </div>
        </section>
      </div>
      <div className="billing-print-only">{receipt}</div>
      {refunding && payment && (
        <RefundDialog
          payment={payment}
          refundedCents={refundedTotal}
          place={(bill.mode === 'Dine-in' ? 'Table ' + bill.table : 'Takeaway') + ' · #' + bill.id.slice(0, 6).toUpperCase()}
          onClose={() => setRefunding(false)}
          onRefunded={(amountCents, restaurant) => {
            setRefunding(false)
            setRefundNotice(`Refund of ${money(amountCents / 100)}${restaurant ? ' from ' + restaurant : ''} recorded.`)
          }}
        />
      )}
    </>,
    document.body
  )
}
