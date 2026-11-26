import { usePayments } from './usePayments'
import { restaurantTimeZone, money, localDate, type AdminData, type Order } from './model'
import {
  AlertTriangle,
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
  RefreshCw,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  Users,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react'
import './Overview.css'
import TableBookingBadge from './TableBookingBadge'
import TableTimer from './TableTimer'
import { bookingsForTable } from './bookings'

export default function Overview({
  data,
  orders,
  go,
  onSaveData,
  onSelectBillOrder,
  onAdvanceOrder,
}: {
  data: AdminData
  orders: Order[]
  go: (id: string) => void
  onSaveData?: (next: AdminData) => boolean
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

  const stock = (data.records.inventory || []).filter(
    row => !row.archived && Number(row.values.quantity) <= Number(row.values.minimum)
  )
  const reservations = (data.records.reservations || []).filter(
    row => !row.archived && row.values.date === today && row.values.status === 'Booked'
  )
  const unpaidPurchases = (data.records.purchases || []).filter(
    row => !row.archived && row.values.status === 'Unpaid'
  )
  const activeStaff = (data.records.staff || []).filter(
    row => !row.archived && row.values.status !== 'Off duty'
  )
  const expensesToday = (data.records.expenses || [])
    .filter(row => !row.archived && row.values.date === today)
    .reduce((sum, row) => sum + Number(row.values.amount), 0)

  const grossToday = todaysOrders.reduce((sum, order) => sum + order.total, 0)
  const allTimeGross = orders.reduce((sum, order) => sum + order.total, 0)
  const displayGross = grossToday > 0 ? grossToday : allTimeGross
  const displayOrdersCount = todaysOrders.length > 0 ? todaysOrders.length : orders.length
  const avgTicket = displayOrdersCount ? displayGross / displayOrdersCount : 0

  const collectedToday =
    payments.filter(p => localDate(p.created) === today).reduce((sum, p) => sum + p.amountCents, 0) / 100
  const allCollected = payments.reduce((sum, p) => sum + p.amountCents, 0) / 100
  const displayCollected = collectedToday > 0 ? collectedToday : allCollected
  const unpaidTotal = unpaidOrders.reduce((sum, o) => sum + o.total, 0)

  const netOperating = displayGross - expensesToday
  const marginPct = displayGross > 0 ? Math.round((netOperating / displayGross) * 100) : 0

  const dineInCount = orders.filter(o => o.mode === 'Dine-in').length
  const takeawayCount = orders.filter(o => o.mode !== 'Dine-in').length
  const dineInPct = orders.length ? Math.round((dineInCount / orders.length) * 100) : 100

  const recentOrders = [...orders]
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
    .slice(0, 6)

  // Compute Top Selling Dishes
  const dishCounts = Object.values(
    orders.reduce<Record<string, { name: string; qty: number; revenue: number }>>((acc, order) => {
      for (const line of order.lines) {
        if (!acc[line.name]) acc[line.name] = { name: line.name, qty: 0, revenue: 0 }
        acc[line.name].qty += line.qty
        acc[line.name].revenue += line.qty * line.price
      }
      return acc
    }, {})
  )
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)
  const maxDishRev = dishCounts[0]?.revenue || 1

  // Payment method breakdown
  const cashCollected =
    payments.filter(p => p.method === 'Cash').reduce((s, p) => s + p.amountCents, 0) / 100
  const cardCollected =
    payments.filter(p => p.method === 'Card').reduce((s, p) => s + p.amountCents, 0) / 100
  const qrCollected =
    payments.filter(p => p.method === 'Online').reduce((s, p) => s + p.amountCents, 0) / 100

  function quickRestockLowItems() {
    if (!onSaveData) return
    const updatedInventory = (data.records.inventory || []).map(item => {
      if (!item.archived && Number(item.values.quantity) <= Number(item.values.minimum)) {
        const restockedQty = String(Math.max(25, Number(item.values.minimum) * 3))
        return { ...item, values: { ...item.values, quantity: restockedQty } }
      }
      return item
    })
    onSaveData({ ...data, records: { ...data.records, inventory: updatedInventory } })
  }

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
            LIVE ENTERPRISE COMMAND · {(data.settings.tagline || 'MAIN BRANCH').toUpperCase()}
          </div>
          <h1>
            {data.settings.name || 'Table & Co.'} <span>Executive Control</span>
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
              <Users size={13} />
              <b>{activeStaff.length}</b> Staff On Shift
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
            <span>GROSS ORDER REVENUE</span>
            <div className="exec-kpi-icon wine">
              <TrendingUp size={17} />
            </div>
          </div>
          <strong>{money(displayGross)}</strong>
          <div className="exec-kpi-meta">
            <span>
              <b>{displayOrdersCount}</b> orders · Avg ticket <b>{money(avgTicket)}</b>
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
            <span>CASHIER SETTLEMENTS</span>
            <div className="exec-kpi-icon green">
              <Banknote size={17} />
            </div>
          </div>
          <strong className="text-emerald">{money(displayCollected)}</strong>
          <div className="exec-kpi-meta">
            <span>
              <b>{payments.length}</b> settled · <b className="text-amber">{money(unpaidTotal)}</b> open bills
            </span>
          </div>
          <div className="exec-method-pills">
            <span>Cash: {money(cashCollected)}</span>
            <span>Card: {money(cardCollected)}</span>
            <span>QR: {money(qrCollected)}</span>
          </div>
        </article>

        <article className="exec-kpi-card">
          <div className="exec-kpi-top">
            <span>NET OPERATING BALANCE</span>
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
            <span>OPERATIONAL HEALTH</span>
            <div className="exec-kpi-icon amber">
              <ShoppingBag size={17} />
            </div>
          </div>
          <strong>
            {tables.length - occupiedTableNames.size} <small>/ {tables.length} Free</small>
          </strong>
          <div className="exec-kpi-meta">
            <span>
              <b>{stock.length}</b> low stock · <b>{reservations.length}</b> bookings today
            </span>
          </div>
          <div className="exec-method-pills">
            <span onClick={() => go('inventory')} style={{ cursor: 'pointer' }}>
              Stock Alerts ({stock.length})
            </span>
            <span onClick={() => go('reservations')} style={{ cursor: 'pointer' }}>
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
                step: 'STAGE 01',
                title: 'Sent to Kitchen (KOT)',
                desc: 'Waiter Tablet & POS orders awaiting chef start',
                tone: 'stage-new',
              },
              {
                status: 'Preparing',
                step: 'STAGE 02',
                title: 'Cooking on Line',
                desc: 'Chefs actively preparing dishes on KDS',
                tone: 'stage-prep',
              },
              {
                status: 'Ready',
                step: 'STAGE 03',
                title: 'Ready at Pass',
                desc: 'Plated & waiting for Waiter pickup',
                tone: 'stage-ready',
              },
              {
                status: 'Completed',
                step: 'STAGE 04',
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

          {/* TOP SELLING DISHES ANALYTICS */}
          <div className="exec-panel">
            <div className="exec-panel-header">
              <div>
                <h2>Top Performing Menu Items</h2>
                <p>Best-selling dishes ranked by gross revenue contribution</p>
              </div>
              <button type="button" className="outline-button" onClick={() => go('menu')}>
                Manage Menu <ArrowUpRight size={14} />
              </button>
            </div>
            <div className="top-dishes-list">
              {dishCounts.map((dish, idx) => (
                <div key={dish.name} className="top-dish-row">
                  <div className="top-dish-info">
                    <strong>
                      <span className="dish-rank">#{idx + 1}</span> {dish.name}
                    </strong>
                    <span>
                      {dish.qty} plates sold · <b>{money(dish.revenue)}</b>
                    </span>
                  </div>
                  <div className="top-dish-bar-track">
                    <div
                      className="top-dish-bar-fill"
                      style={{
                        width: `${Math.max(12, Math.round((dish.revenue / maxDishRev) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
              {!dishCounts.length && (
                <p className="empty-subtext">Place orders in POS to see top dishes.</p>
              )}
            </div>
          </div>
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
              <div className={`action-icon-box ${stock.length ? 'warn' : 'good'}`}>
                <Package size={16} />
              </div>
              <div>
                <strong>
                  {stock.length ? `${stock.length} Low-Stock Alerts` : 'Inventory Healthy'}
                </strong>
                <small>
                  {stock.length ? 'Ingredients below par level' : 'All stock above minimum'}
                </small>
              </div>
              <ArrowUpRight size={15} />
            </div>
            {stock.length > 0 && (
              <>
                <div className="action-mini-list">
                  {stock.map(row => (
                    <span key={row.id} className="low-stock-tag">
                      <AlertTriangle size={11} />
                      {row.values.name.replace(/^Demo · /, '')}: <b>{row.values.quantity}</b>/{row.values.minimum}{' '}
                      {row.values.unit}
                    </span>
                  ))}
                </div>
                {onSaveData && (
                  <button type="button" className="action-quick-btn" onClick={quickRestockLowItems}>
                    <RefreshCw size={13} /> 1-Click Restock All Low Stock
                  </button>
                )}
              </>
            )}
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

          {/* 4. ACTIVE TEAM ROSTER */}
          <div className="action-center-block">
            <div className="action-block-head" onClick={() => go('staff')}>
              <div className="action-icon-box good">
                <Users size={16} />
              </div>
              <div>
                <strong>{activeStaff.length} Staff Members On Duty</strong>
                <small>Active floor, kitchen & counter roster</small>
              </div>
              <ArrowUpRight size={15} />
            </div>
            <div className="exec-staff-chips">
              {activeStaff.slice(0, 6).map(member => (
                <div key={member.id} className="exec-staff-chip">
                  <strong>{member.values.name.replace(/^Demo · /, '')}</strong>
                  <span>
                    {member.values.role} · {member.values.shift}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </section>
  )
}
