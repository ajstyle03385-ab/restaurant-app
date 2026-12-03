import { usePayments } from './usePayments'
import { refundList } from './service'
import { restaurantTimeZone, money, localDate, type AdminData, type Order } from './model'
import {
  ArrowRight,
  ArrowUpRight,
  BellRing,
  CalendarCheck,
  CheckCircle2,
  ChefHat,
  ClipboardList,
  CreditCard,
  Banknote,
  Flame,
  LayoutGrid,
  Package,
  ReceiptText,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react'
import './Overview.css'
import TableBookingBadge from './TableBookingBadge'
import TableTimer from './TableTimer'
import { bookingsForTable } from './bookings'
import TopDishes from './TopDishes'
import OrderSources from './OrderSources'
import { CancelledOrdersPanel } from './CancelOrder'

export default function Overview({
  data,
  orders,
  go,
  onSaveData,
  lowStock = 0,
  onSelectBillOrder,
  onAdvanceOrder,
}: {
  data: AdminData
  orders: Order[]
  go: (id: string) => void
  onSaveData?: (next: AdminData) => boolean
  /** Items at or under their minimum, counted by the Store. */
  lowStock?: number
  onSelectBillOrder?: (order: Order) => void
  onAdvanceOrder?: (order: Order) => void
}) {
  const { payments } = usePayments()
  const today = localDate(new Date().toISOString())
  const paidIds = new Set(payments.map(p => p.orderId))
  const todaysOrders = orders.filter(order => localDate(order.created) === today)
  const activeOrders = orders.filter(order => order.status !== 'Completed')
  const unpaidOrders = orders.filter(order => !paidIds.has(order.id))
  const billRequestedOrders = unpaidOrders.filter(order => order.billRequested)

  const tables = (data.records.tables || []).filter(row => !row.archived)
  const occupiedTableNames = new Set(
    orders.filter(o => o.mode === 'Dine-in' && !paidIds.has(o.id)).map(o => o.table)
  )

  // Stock is kept in the Store: its low-stock count comes from there (Admin passes it in).
  const reservations = (data.records.reservations || []).filter(
    row => !row.archived && row.values.date === today && row.values.status === 'Booked'
  )
  const unpaidPurchases = (data.records.purchases || []).filter(
    row => !row.archived && row.values.status === 'Unpaid'
  )
  const expensesToday = (data.records.expenses || [])
    .filter(row => !row.archived && row.values.date === today)
    .reduce((sum, row) => sum + Number(row.values.amount), 0)

  // Every figure on these cards is today's, in the restaurant's own time zone. Before the first order of the
  // day they read zero; they never fall back to an older total.
  const grossToday = todaysOrders.reduce((sum, order) => sum + order.total, 0)
  const avgTicket = todaysOrders.length ? grossToday / todaysOrders.length : 0

  // Money really taken today: payments minus what was given back today, the same sum as Payments & Cash.
  const paymentsToday = payments.filter(p => localDate(p.created) === today)
  const refundsToday = refundList().filter(refund => localDate(refund.created) === today)
  const taken = (method?: string) =>
    (paymentsToday.filter(p => !method || p.method === method).reduce((sum, p) => sum + p.amountCents, 0) -
      refundsToday.filter(refund => !method || refund.method === method).reduce((sum, refund) => sum + refund.amountCents, 0)) /
    100
  const refundedToday = refundsToday.reduce((sum, refund) => sum + refund.amountCents, 0) / 100
  const collectedToday = taken()
  const unpaidTotal = unpaidOrders.reduce((sum, o) => sum + o.total, 0)

  const netOperating = collectedToday - expensesToday
  const marginPct = collectedToday > 0 ? Math.round((netOperating / collectedToday) * 100) : 0

  const dineInCount = todaysOrders.filter(o => o.mode === 'Dine-in').length
  const takeawayCount = todaysOrders.length - dineInCount
  const dineInPct = todaysOrders.length ? Math.round((dineInCount / todaysOrders.length) * 100) : 100

  const recentOrders = [...orders]
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
    .slice(0, 6)


  function markReservationArrived(id: string) {
    if (!onSaveData) return
    const nextRes = (data.records.reservations || []).map(r =>
      r.id === id ? { ...r, values: { ...r.values, status: 'Arrived' } } : r
    )
    onSaveData({ ...data, records: { ...data.records, reservations: nextRes } })
  }

  function markPurchasePaid(id: string) {
    if (!onSaveData) return
    const nextPur = (data.records.purchases || []).map(p =>
      p.id === id ? { ...p, values: { ...p.values, status: 'Paid' } } : p
    )
    onSaveData({ ...data, records: { ...data.records, purchases: nextPur } })
  }

  return (
    <section className="exec-overview">
      {/* 1. EXECUTIVE HERO COMMAND BANNER */}
      <div className="exec-hero-banner">
        <div className="exec-hero-left">
          <div className="exec-live-pill">
            <span className="exec-pulse-dot" />
            Live{data.settings.tagline ? ' · ' + data.settings.tagline : ''}
          </div>
          <h1>
            {data.settings.name} <span>Executive Control</span>
          </h1>
          <p>
            End-to-end real-time synchronization across Waiter Tablets, Kitchen KDS, Cashier Counter, and Stock.
          </p>
          <div className="exec-hero-chips">
            <span>
              <UtensilsCrossed size={13} />
              <b>{occupiedTableNames.size}</b> / {tables.length} Tables Occupied
            </span>
            <span>
              <ChefHat size={13} />
              <b>{activeOrders.length}</b> Active Kitchen Tickets
            </span>
            <span>
              <CalendarCheck size={13} />
              {new Date().toLocaleDateString('en-US', {
                timeZone: restaurantTimeZone(),
                weekday: 'short',
                month: 'short',
                day: 'numeric',
              })}
            </span>
          </div>
        </div>

        <div className="exec-hero-right">
          <div className="exec-quick-grid">
            <button type="button" className="exec-hero-btn primary-gold" onClick={() => go('floor')}>
              <LayoutGrid size={15} />
              Live Floor Map
            </button>
            <button type="button" className="exec-hero-btn" onClick={() => go('orders')}>
              <ChefHat size={15} />
              Kitchen Queue ({activeOrders.length})
            </button>
            <button type="button" className="exec-hero-btn" onClick={() => go('menu')}>
              <Sparkles size={15} />
              Menu & Pricing
            </button>
            <button type="button" className="exec-hero-btn" onClick={() => go('reports')}>
              <TrendingUp size={15} />
              P&L Reports
            </button>
          </div>
        </div>
      </div>

      {/* URGENT BILL REQUEST ALERT STRIP (IF ANY) */}
      {billRequestedOrders.length > 0 && (
        <div className="exec-urgent-banner" role="status">
          <div className="exec-urgent-left">
            <BellRing size={18} />
            <div>
              <strong>
                {billRequestedOrders.length} Table{billRequestedOrders.length > 1 ? 's' : ''} Waiting for Bill Settlement
              </strong>
              <span>
                {billRequestedOrders
                  .map(o => `${o.mode === 'Dine-in' ? 'Table ' + o.table : 'Takeaway'} (${money(o.total)})`)
                  .join(' · ')}
              </span>
            </div>
          </div>
          {onSelectBillOrder && (
            <button
              type="button"
              className="exec-urgent-btn"
              onClick={() => onSelectBillOrder(billRequestedOrders[0])}
            >
              <ReceiptText size={14} />
              Settle Table {billRequestedOrders[0].table} Now
            </button>
          )}
        </div>
      )}

      {/* 2. EXECUTIVE 4-CARD KPI MATRIX */}
      <div className="exec-kpi-grid">
        <article className="exec-kpi-card">
          <div className="exec-kpi-top">
            <span>Orders today (menu value)</span>
            <div className="exec-kpi-icon wine">
              <TrendingUp size={17} />
            </div>
          </div>
          <strong>{money(grossToday)}</strong>
          <div className="exec-kpi-meta">
            <span>
              <b>{todaysOrders.length}</b> orders · Avg ticket <b>{money(avgTicket)}</b>
            </span>
          </div>
          <div className="exec-mini-progress">
            <div style={{ width: `${dineInPct}%` }} />
          </div>
          <small>
            {dineInCount} Dine-in ({dineInPct}%) · {takeawayCount} Takeaway
          </small>
        </article>

        <article className="exec-kpi-card">
          <div className="exec-kpi-top">
            <span>Collected today</span>
            <div className="exec-kpi-icon green">
              <Banknote size={17} />
            </div>
          </div>
          <strong className="text-emerald">{money(collectedToday)}</strong>
          <div className="exec-kpi-meta">
            <span>
              <b>{paymentsToday.length}</b> bills paid · <b className="text-amber">{money(unpaidTotal)}</b> open bills
            </span>
          </div>
          <div className="exec-method-pills">
            <span>Cash: {money(taken('Cash'))}</span>
            <span>Card: {money(taken('Card'))}</span>
            <span>Online: {money(taken('Online'))}</span>
            {refundedToday > 0 && <span>Refunds taken off: {money(refundedToday)}</span>}
          </div>
        </article>

        <article className="exec-kpi-card">
          <div className="exec-kpi-top">
            <span>Collected minus expenses, today</span>
            <div className="exec-kpi-icon blue">
              <Wallet size={17} />
            </div>
          </div>
          <strong className={netOperating >= 0 ? '' : 'text-danger'}>{money(netOperating)}</strong>
          <div className="exec-kpi-meta">
            <span>
              Today's Expenses: <b>{money(expensesToday)}</b>
            </span>
            <b className={'exec-margin-tag ' + (marginPct >= 0 ? 'good' : 'warn')}>
              {marginPct}% margin
            </b>
          </div>
          <small>
            {unpaidPurchases.length} unpaid supplier bills (
            {money(unpaidPurchases.reduce((s, r) => s + Number(r.values.amount || 0), 0))})
          </small>
        </article>

        <article className="exec-kpi-card">
          <div className="exec-kpi-top">
            <span>Operational health</span>
            <div className="exec-kpi-icon amber">
              <ShoppingBag size={17} />
            </div>
          </div>
          <strong>
            {tables.length - occupiedTableNames.size} <small>/ {tables.length} Free</small>
          </strong>
          <div className="exec-kpi-meta">
            <span>
              <b>{lowStock}</b> low stock · <b>{reservations.length}</b> bookings today
            </span>
          </div>
          <div className="exec-method-pills">
            <span className="is-link" onClick={() => go('inventory')}>
              Stock Alerts ({lowStock})
            </span>
            <span className="is-link" onClick={() => go('reservations')}>
              Bookings ({reservations.length})
            </span>
          </div>
        </article>
      </div>

      {/* 3. CONNECTED 4-STAGE REAL-TIME PIPELINE */}
      <div className="exec-pipeline-strip">
        <div className="exec-pipeline-head">
          <div>
            <h2>Real-Time Restaurant Pipeline</h2>
            <p>Live order flow from Waiter Tablet to Kitchen KDS, Table Service, and Cashier Counter</p>
          </div>
          <button type="button" className="outline-button" onClick={() => go('orders')}>
            Open Full Order Board <ArrowUpRight size={14} />
          </button>
        </div>

        <div className="exec-stage-grid">
          {(
            [
              {
                status: 'New',
                step: 'Stage 1',
                title: 'Sent to Kitchen (KOT)',
                desc: 'Waiter Tablet & POS orders awaiting chef start',
                tone: 'stage-new',
              },
              {
                status: 'Preparing',
                step: 'Stage 2',
                title: 'Cooking on Line',
                desc: 'Chefs actively preparing dishes on KDS',
                tone: 'stage-prep',
              },
              {
                status: 'Ready',
                step: 'Stage 3',
                title: 'Ready at Pass',
                desc: 'Plated & waiting for Waiter pickup',
                tone: 'stage-ready',
              },
              {
                status: 'Completed',
                step: 'Stage 4',
                title: 'Served at Table',
                desc: 'Delivered to guests · Ready for billing',
                tone: 'stage-served',
              },
            ] as const
          ).map(stage => {
            const stageOrders = orders.filter(o => o.status === stage.status)
            return (
              <div
                key={stage.status}
                className={`exec-stage-card ${stage.tone}`}
                onClick={() => go('orders')}
              >
                <div className="exec-stage-top">
                  <span className="exec-stage-step">{stage.step}</span>
                  <ArrowUpRight size={15} />
                </div>
                <div className="exec-stage-main">
                  <strong>{stageOrders.length}</strong>
                  <div>
                    <h3>{stage.title}</h3>
                    <p>{stage.desc}</p>
                  </div>
                </div>
                <div className="exec-stage-tables">
                  {stageOrders.slice(0, 4).map(o => (
                    <span key={o.id}>
                      {o.mode === 'Dine-in' ? `T-${o.table}` : 'Takeaway'}
                    </span>
                  ))}
                  {!stageOrders.length && <small>No tickets in this stage</small>}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* 4. MAIN EXECUTIVE WORKSPACE GRID */}
      <div className="exec-main-grid">
        <div className="exec-left-col">
          {/* LIVE FLOOR MINI MATRIX */}
          <div className="exec-panel">
            <div className="exec-panel-header">
              <div>
                <h2>Live Dining Room Matrix</h2>
                <p>Click any occupied table to settle its bill or inspect its order</p>
              </div>
              <button type="button" className="outline-button" onClick={() => go('floor')}>
                Full Floor View <ArrowUpRight size={14} />
              </button>
            </div>

            <div className="exec-floor-matrix">
              {tables.map(t => {
                const tableOrder = orders.find(
                  o => o.mode === 'Dine-in' && o.table === t.values.name && !paidIds.has(o.id)
                )
                const stateClass = !tableOrder
                  ? 'free'
                  : tableOrder.billRequested
                  ? 'bill-req'
                  : tableOrder.status === 'Ready'
                  ? 'ready'
                  : tableOrder.status === 'Completed'
                  ? 'served'
                  : 'cooking'

                return (
                  <button
                    type="button"
                    key={t.id}
                    className={`exec-table-tile ${stateClass}`}
                    onClick={() => {
                      if (tableOrder && onSelectBillOrder && ['Ready', 'Completed'].includes(tableOrder.status)) {
                        onSelectBillOrder(tableOrder)
                      } else if (tableOrder) {
                        go('orders')
                      } else {
                        go('floor')
                      }
                    }}
                  >
                    <TableBookingBadge compact bookings={bookingsForTable(data.records.reservations, t.values.name)} />
                    <div className="exec-tile-top">
                      <strong>Table {t.values.name}</strong>
                      <small>{t.values.area}</small>
                    </div>
                    <div className="exec-tile-mid">
                      {tableOrder ? (
                        <>
                          <span className="tile-status-badge">
                            {tableOrder.billRequested
                              ? '🔔 Bill Req'
                              : tableOrder.status === 'Completed'
                              ? 'Served'
                              : tableOrder.status}
                          </span>
                          <b>{money(tableOrder.total)}</b>
                          <TableTimer
                            compact
                            orders={orders.filter(
                              o => o.mode === 'Dine-in' && o.table === t.values.name && !paidIds.has(o.id)
                            )}
                          />
                        </>
                      ) : (
                        <span className="tile-free-label">{t.values.seats} Seats · Available</span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* LIVE ORDERS & DIRECT BILL SETTLEMENT TABLE */}
          <div className="exec-panel">
            <div className="exec-panel-header">
              <div>
                <h2>Live Order Stream & Direct Settlement</h2>
                <p>Advance kitchen stages or settle customer bills directly from Executive Overview</p>
              </div>
              <button type="button" className="outline-button" onClick={() => go('orders')}>
                View All ({orders.length})
              </button>
            </div>

            <div className="exec-orders-table-wrap">
              <table className="exec-orders-table">
                <thead>
                  <tr>
                    <th>Table / Order</th>
                    <th>Waiter & Items</th>
                    <th>Stage</th>
                    <th>Bill Status</th>
                    <th>Total</th>
                    <th>Quick Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recentOrders.map(order => {
                    const isPaid = paidIds.has(order.id)
                    return (
                      <tr key={order.id}>
                        <td>
                          <strong>
                            {order.mode === 'Dine-in' ? `Table ${order.table}` : 'Takeaway'}
                          </strong>
                          <small>#{order.id.slice(0, 6).toUpperCase()}</small>
                        </td>
                        <td>
                          <span className="exec-order-items">
                            {order.lines.map(l => `${l.qty}× ${l.name}`).join(', ')}
                          </span>
                          <small>
                            {order.waiterName || 'POS Counter'} ·{' '}
                            {new Date(order.created).toLocaleTimeString('en-US', {
                              timeZone: restaurantTimeZone(),
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </small>
                        </td>
                        <td>
                          <span className={`exec-stage-pill ${order.status.toLowerCase()}`}>
                            {order.status === 'Completed' ? 'Served' : order.status}
                          </span>
                        </td>
                        <td>
                          {isPaid ? (
                            <span className="exec-paid-badge">✓ Paid</span>
                          ) : order.billRequested ? (
                            <span className="exec-billreq-badge">🔔 Bill Requested</span>
                          ) : (
                            <span className="exec-unpaid-badge">Open Bill</span>
                          )}
                        </td>
                        <td>
                          <strong className="exec-order-amount">{money(order.total)}</strong>
                        </td>
                        <td>
                          <div className="exec-row-btns">
                            {order.status !== 'Completed' && onAdvanceOrder && (
                              <button
                                type="button"
                                className="exec-mini-btn advance"
                                onClick={() => onAdvanceOrder(order)}
                              >
                                {order.status === 'New'
                                  ? 'Cook'
                                  : order.status === 'Preparing'
                                  ? 'Ready'
                                  : 'Serve'}
                                <ArrowRight size={12} />
                              </button>
                            )}
                            {onSelectBillOrder && (
                              <button
                                type="button"
                                className={`exec-mini-btn ${isPaid ? 'receipt' : 'settle'}`}
                                onClick={() => onSelectBillOrder(order)}
                              >
                                <CreditCard size={12} />
                                {isPaid ? 'Receipt' : 'Settle'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                  {!recentOrders.length && (
                    <tr>
                      <td colSpan={6} className="empty-subtext">
                        No orders yet. Punch an order from Waiter Tablet or POS.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Which dishes sell, by period */}
          <TopDishes
            orders={orders}
            menu={(data.records.menu || []).filter(item => !item.archived).map(item => ({ name: item.values.name, category: item.values.category }))}
            onManageMenu={() => go('menu')}
          />

          <CancelledOrdersPanel />

          <OrderSources orders={orders} />
        </div>

        {/* RIGHT SIDEBAR: OWNER ACTION CENTER */}
        <aside className="exec-action-rail">
          <div className="exec-rail-header">
            <Flame size={18} />
            <div>
              <h2>Owner Action Center</h2>
              <p>1-click operational controls</p>
            </div>
          </div>

          {/* 1. LOW INVENTORY BLOCK */}
          <div className="action-center-block">
            <div className="action-block-head" onClick={() => go('inventory')}>
              <div className={`action-icon-box ${lowStock ? 'warn' : 'good'}`}>
                <Package size={16} />
              </div>
              <div>
                <strong>{lowStock ? `${lowStock} Low-Stock Alerts` : 'Inventory Healthy'}</strong>
                <small>{lowStock ? 'Items below their minimum. Open the Store to restock.' : 'All stock above minimum'}</small>
              </div>
              <ArrowUpRight size={15} />
            </div>
          </div>

          {/* 2. TODAY'S RESERVATIONS BLOCK */}
          <div className="action-center-block">
            <div className="action-block-head" onClick={() => go('reservations')}>
              <div className="action-icon-box wine">
                <CalendarCheck size={16} />
              </div>
              <div>
                <strong>{reservations.length} Pending Bookings Today</strong>
                <small>Check in arriving guests</small>
              </div>
              <ArrowUpRight size={15} />
            </div>
            {reservations.map(row => (
              <div key={row.id} className="action-inline-item">
                <div>
                  <strong>{row.values.name.replace(/^Demo · /, '')}</strong>
                  <small>
                    Table {row.values.table} · {row.values.guests} guests · {row.values.time}
                  </small>
                </div>
                {onSaveData && (
                  <button type="button" onClick={() => markReservationArrived(row.id)}>
                    <CheckCircle2 size={12} /> Seat Guest
                  </button>
                )}
              </div>
            ))}
            {!reservations.length && (
              <p className="action-empty-note">All booked guests for today have been seated.</p>
            )}
          </div>

          {/* 3. UNPAID SUPPLIER PURCHASES BLOCK */}
          <div className="action-center-block">
            <div className="action-block-head" onClick={() => go('purchases')}>
              <div className="action-icon-box amber">
                <ClipboardList size={16} />
              </div>
              <div>
                <strong>{unpaidPurchases.length} Unpaid Supplier Invoices</strong>
                <small>
                  Payables due:{' '}
                  {money(unpaidPurchases.reduce((s, r) => s + Number(r.values.amount || 0), 0))}
                </small>
              </div>
              <ArrowUpRight size={15} />
            </div>
            {unpaidPurchases.slice(0, 4).map(row => (
              <div key={row.id} className="action-inline-item">
                <div>
                  <strong>{row.values.name}</strong>
                  <small>
                    {row.values.supplier.replace(/^Demo · /, '')} ·{' '}
                    <b>{money(Number(row.values.amount || 0))}</b>
                  </small>
                </div>
                {onSaveData && (
                  <button type="button" onClick={() => markPurchasePaid(row.id)}>
                    Mark Paid
                  </button>
                )}
              </div>
            ))}
            {!unpaidPurchases.length && (
              <p className="action-empty-note">Zero pending vendor bills.</p>
            )}
          </div>
        </aside>
      </div>
    </section>
  )
}
