import { refreshOrders, subscribeRealtime, syncWorkspaceToServer } from './admin/service'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Users,
  ChefHat,
  ClipboardList,
  ArrowUpRight,
  Bell,
  Clock,
  Award,
  LayoutGrid,
  CheckCircle2,
  Package,
  Calendar,
  Activity,
  Megaphone,
} from 'lucide-react'
import { loadDemoWorkspace } from './admin/demo-data'
import { initialData, money, localDate, dataKey, dataSchema, type AdminData, type Entry, type Order } from './admin/model'
import { loadPayments, type Payment } from './admin/payments'
import TableBookingBadge from './admin/TableBookingBadge'
import TableTimer from './admin/TableTimer'
import Offers from './admin/Offers'
import { bookingsForTable, formatBookingTime } from './admin/bookings'
import './Manager.css'

export default function Manager() {
  const [bookingTab, setBookingTab] = useState<'Today' | 'Upcoming' | 'All'>('Today')
  const [section, setSection] = useState<'overview' | 'floor' | 'reservations' | 'inventory' | 'staff' | 'offers'>('overview')
  const [data, setData] = useState<AdminData>(initialData)
  const [orders, setOrders] = useState<Order[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let running = false
    const load = async () => {
      if (running) return
      running = true
      try {
        const workspace = loadDemoWorkspace()
        setData(workspace.data)
        setPayments(loadPayments())
        try {
          setOrders(await refreshOrders())
          setError('')
        } catch {
          setOrders(workspace.orders)
        }
      } catch {
        setError('Unable to load local workspace. Saved records have not been changed.')
      } finally {
        running = false
      }
    }
    void load()
    const timer = setInterval(load, 2500)
    const unsub = subscribeRealtime(() => {
      void load()
    })
    window.addEventListener('storage', load)
    window.addEventListener('focus', load)
    return () => {
      clearInterval(timer)
      unsub()
      window.removeEventListener('storage', load)
      window.removeEventListener('focus', load)
    }
  }, [])

  function saveManagerData(next: AdminData, msg: string) {
    try {
      const validated = dataSchema.parse(next)
      localStorage.setItem(dataKey, JSON.stringify(validated))
      setData(validated)
      void syncWorkspaceToServer(validated)
      setNotice(msg)
    } catch {
      setError('Could not save update.')
    }
  }

  function updateBookingStatus(bookingId: string, status: 'Booked' | 'Arrived' | 'Cancelled') {
    const updatedReservations = (data.records.reservations || []).map(r =>
      r.id === bookingId ? { ...r, values: { ...r.values, status } } : r
    )
    saveManagerData(
      { ...data, records: { ...data.records, reservations: updatedReservations } },
      `Reservation marked as ${status}.`
    )
  }

  function adjustStockQuantity(itemId: string, delta: number) {
    const updatedInventory = (data.records.inventory || []).map(item => {
      if (item.id !== itemId) return item
      const nextQty = Math.max(0, Number(item.values.quantity || 0) + delta)
      return { ...item, values: { ...item.values, quantity: String(nextQty) } }
    })
    saveManagerData(
      { ...data, records: { ...data.records, inventory: updatedInventory } },
      'Inventory stock count updated.'
    )
  }

  const paidIds = new Set(payments.map(p => p.orderId))
  const active = orders.filter(o => o.status !== 'Completed')
  const billRequestedCount = orders.filter(o => o.billRequested && !paidIds.has(o.id)).length
  const inventoryItems = (data.records.inventory || []).filter(r => !r.archived)
  const low = inventoryItems.filter(r => Number(r.values.quantity) <= Number(r.values.minimum))
  const allReservations = (data.records.reservations || []).filter(r => !r.archived)
  const bookings = allReservations.filter(r => r.values.status === 'Booked')
  const todayKey = localDate(new Date().toISOString())
  const byDateTime = (a: Entry, b: Entry) =>
    (a.values.date + a.values.time).localeCompare(b.values.date + b.values.time)
  const reservationGroups = {
    Today: allReservations.filter(r => r.values.date === todayKey).sort(byDateTime),
    Upcoming: allReservations
      .filter(r => r.values.date > todayKey && r.values.status === 'Booked')
      .sort(byDateTime),
    All: [...allReservations].sort((a, b) => byDateTime(b, a)),
  }
  const staff = (data.records.staff || []).filter(r => !r.archived)
  const tables = (data.records.tables || []).filter(r => !r.archived)

  const ordersWithPrepTime = orders.filter(o => o.readyAt && Date.parse(o.readyAt) > Date.parse(o.created))
  const avgPrepMins = ordersWithPrepTime.length
    ? Math.round(
        ordersWithPrepTime.reduce((sum, o) => sum + (Date.parse(o.readyAt!) - Date.parse(o.created)) / 60000, 0) /
          ordersWithPrepTime.length
      )
    : 8

  const waiterStats = Object.values(
    orders.reduce<Record<string, { name: string; count: number; value: number; served: number }>>((acc, o) => {
      const wName = o.waiterName || 'POS / Walk-in'
      if (!acc[wName]) acc[wName] = { name: wName, count: 0, value: 0, served: 0 }
      acc[wName].count += 1
      acc[wName].value += o.total
      if (o.status === 'Completed') acc[wName].served += 1
      return acc
    }, {})
  )

  return (
    <div className="manager-page">
      <aside>
        <div className="manager-brand">
          <Users size={25} />
          <strong>
            {data.settings.name}
            <small>MANAGER SHIFT HUB</small>
          </strong>
        </div>

        <div className="mgr-nav-group">
          <span className="mgr-nav-label">MANAGER MODULES</span>
          <nav>
            <button
              type="button"
              className={section === 'overview' ? 'active' : ''}
              onClick={() => setSection('overview')}
            >
              <Activity size={15} /> Shift Overview
            </button>
            <button
              type="button"
              className={section === 'floor' ? 'active' : ''}
              onClick={() => setSection('floor')}
            >
              <LayoutGrid size={15} /> Service Floor ({tables.length})
            </button>
            <button
              type="button"
              className={section === 'reservations' ? 'active' : ''}
              onClick={() => setSection('reservations')}
            >
              <Calendar size={15} /> Table Bookings ({bookings.length})
            </button>
            <button
              type="button"
              className={section === 'inventory' ? 'active' : ''}
              onClick={() => setSection('inventory')}
            >
              <Package size={15} /> Inventory Stock ({low.length} Low)
            </button>
            <button
              type="button"
              className={section === 'staff' ? 'active' : ''}
              onClick={() => setSection('staff')}
            >
              <Users size={15} /> Staff Shift Roster ({staff.length})
            </button>
            <button
              type="button"
              className={section === 'offers' ? 'active' : ''}
              onClick={() => setSection('offers')}
            >
              <Megaphone size={15} /> Offers & WhatsApp
            </button>
          </nav>
        </div>

        <div className="mgr-nav-group">
          <span className="mgr-nav-label">LIVE STATIONS</span>
          <nav>
            <Link to="/admin">Admin Panel (Menu, Stock, Reports)</Link>
            <Link to="/waiter">Waiter Tablet</Link>
            <Link to="/kitchen">Kitchen Display (KDS)</Link>
            <Link to="/cashier">Reception & Cashier</Link>
            <Link to="/pos">POS Terminal</Link>
          </nav>
        </div>
      </aside>

      <main>
        <header className="mgr-top-header">
          <div>
            <span>SHIFT OPERATIONS · ROLE-SCOPED MANAGER ACCESS</span>
            <h1>
              {section === 'overview'
                ? 'Shift Operations Overview'
                : section === 'floor'
                ? 'Dining Floor & Table Status'
                : section === 'reservations'
                ? 'Table Reservations & Guest Arrivals'
                : section === 'inventory'
                ? 'Kitchen Inventory & Low-Stock Control'
                : section === 'offers'
                ? 'Customer Offers & WhatsApp Messages'
                : 'Active Staff Roster & Shift Directory'}
            </h1>
          </div>
          <div style={{ display: 'flex', gap: '10px' }}>
            <Link to="/admin" className="mgr-header-btn outline">
              Admin Panel
            </Link>
            <Link to="/cashier" className="mgr-header-btn outline">
              Reception & Cashier
            </Link>
            <Link to="/pos" className="mgr-header-btn">
              New Order <ArrowUpRight size={15} />
            </Link>
          </div>
        </header>

        {error && (
          <p role="alert" className="manager-alert">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="manager-notice">
            {notice}
          </p>
        )}

        <div className="manager-metrics">
          <div onClick={() => setSection('overview')} style={{ cursor: 'pointer' }}>
            <span>Active Kitchen Orders</span>
            <strong>{active.length}</strong>
            <small>{orders.filter(o => o.status === 'Preparing').length} currently cooking</small>
          </div>
          <div onClick={() => setSection('floor')} style={{ cursor: 'pointer' }}>
            <span>Ready for Waiter Pickup</span>
            <strong>{orders.filter(o => o.status === 'Ready').length}</strong>
            <small>Avg prep time: ~{avgPrepMins} min</small>
          </div>
          <div onClick={() => setSection('reservations')} style={{ cursor: 'pointer' }}>
            <span>Booked Tables</span>
            <strong>{bookings.length}</strong>
            <small>{billRequestedCount} tables requesting bill</small>
          </div>
          <div onClick={() => setSection('inventory')} style={{ cursor: 'pointer' }}>
            <span>Inventory Stock Alerts</span>
            <strong>{low.length} Low</strong>
            <small>{inventoryItems.length} total tracked items</small>
          </div>
        </div>

        {/* SECTION: FLOOR */}
        {(section === 'overview' || section === 'floor') && (
          <section className="manager-floor-strip">
            <div className="floor-strip-head">
              <h2>
                <LayoutGrid size={18} /> Live Dining Room Table Matrix
              </h2>
              <Link to="/waiter">Open Waiter Floor →</Link>
            </div>
            <div className="manager-table-pills">
              {tables.map(t => {
                const tName = t.values.name
                const activeOrd = orders.filter(o => o.mode === 'Dine-in' && o.table === tName && !paidIds.has(o.id))
                const status = activeOrd.some(o => o.billRequested)
                  ? 'Bill Req'
                  : activeOrd.some(o => o.status === 'Ready')
                  ? 'Ready'
                  : activeOrd.some(o => o.status === 'New' || o.status === 'Preparing')
                  ? 'Cooking'
                  : activeOrd.some(o => o.status === 'Completed')
                  ? 'Served'
                  : 'Free'
                return (
                  <div key={t.id} className={'mgr-table-chip state-' + status.toLowerCase().replace(' ', '-')}>
                    <div style={{ minWidth: 0 }}>
                      <TableBookingBadge compact bookings={bookingsForTable(data.records.reservations, tName)} />
                      <strong>Table {tName}</strong>
                      <small style={{ display: 'block', fontSize: '10px', opacity: 0.8 }}>
                        {t.values.area} · {t.values.seats} seats
                      </small>
                    </div>
                    <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                      {status}
                      <TableTimer compact orders={activeOrd} />
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {/* SECTION: OVERVIEW PANELS */}
        {section === 'overview' && (
          <div className="manager-panels">
            <section>
              <h2>
                <ChefHat size={19} /> Service & Kitchen Pipeline
              </h2>
              {(['New', 'Preparing', 'Ready', 'Completed'] as const).map(status => (
                <Link className="manager-row" key={status} to={status === 'Ready' ? '/waiter' : '/kitchen'}>
                  <span>{status === 'Completed' ? 'Served at Table (Total)' : status}</span>
                  <strong>{orders.filter(o => o.status === status).length}</strong>
                  <ArrowUpRight size={15} />
                </Link>
              ))}

              <h2>
                <Award size={19} /> Waiter & Counter Performance
              </h2>
              {waiterStats.map(w => (
                <div className="manager-row" key={w.name}>
                  <span>
                    {w.name}
                    <small style={{ display: 'block' }}>
                      {w.count} orders taken · {w.served} served
                    </small>
                  </span>
                  <strong>{money(w.value)}</strong>
                </div>
              ))}
            </section>

            <section>
              <h2>
                <ClipboardList size={19} /> Needs Manager Attention
              </h2>
              <Link className="manager-row" to="/cashier">
                <span>
                  <Bell size={14} style={{ display: 'inline', marginRight: 5 }} />
                  Tables waiting for Cashier bill
                </span>
                <strong>{billRequestedCount}</strong>
                <ArrowUpRight size={15} />
              </Link>
              <div
                className="manager-row"
                style={{ cursor: 'pointer' }}
                onClick={() => setSection('inventory')}
              >
                <span>Low-stock kitchen ingredients</span>
                <strong>{low.length}</strong>
                <ArrowUpRight size={15} />
              </div>
              {low.map(row => (
                <p key={row.id} className="mgr-low-item">
                  ⚠️ {row.values.name} —{' '}
                  <strong>
                    {row.values.quantity} {row.values.unit}
                  </strong>{' '}
                  (min {row.values.minimum})
                </p>
              ))}

              <h2>
                <Clock size={19} /> Upcoming Table Bookings
              </h2>
              {bookings.slice(0, 4).map(row => (
                <div className="manager-row" key={row.id}>
                  <span>
                    {row.values.name}
                    <small style={{ display: 'block' }}>
                      Table {row.values.table} · {row.values.guests} guests · {row.values.time}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="mgr-arrive-btn"
                    onClick={() => updateBookingStatus(row.id, 'Arrived')}
                  >
                    <CheckCircle2 size={13} /> Mark Arrived
                  </button>
                </div>
              ))}
              {!bookings.length && <p>No pending bookings right now.</p>}
            </section>
          </div>
        )}

        {/* SECTION: RESERVATIONS */}
        {section === 'reservations' && (
          <section className="manager-floor-strip">
            <div className="floor-strip-head">
              <h2>
                <Calendar size={18} /> Table Reservations
              </h2>
              <Link to="/cashier">+ Book a Table →</Link>
            </div>
            <div className="mgr-booking-tabs" role="tablist" aria-label="Reservation filter">
              {(['Today', 'Upcoming', 'All'] as const).map(tab => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={bookingTab === tab}
                  className={bookingTab === tab ? 'active' : ''}
                  onClick={() => setBookingTab(tab)}
                >
                  {tab} ({reservationGroups[tab].length})
                </button>
              ))}
            </div>
            {!reservationGroups[bookingTab].length && (
              <p className="mgr-booking-empty">
                {bookingTab === 'Today' ? 'No bookings for today.' : bookingTab === 'Upcoming' ? 'No upcoming bookings.' : 'No reservations yet.'}
              </p>
            )}
            {reservationGroups[bookingTab].map(row => {
              const isToday = row.values.date === todayKey
              const soon = isToday && row.values.status === 'Booked' && bookingsForTable([row], row.values.table)[0]
              return (
                <div className={'manager-row mgr-booking-row status-' + row.values.status.toLowerCase()} key={row.id}>
                  <div className="mgr-booking-time">
                    <b>{formatBookingTime(row.values.time)}</b>
                    <small>{isToday ? 'Today' : row.values.date}</small>
                  </div>
                  <span>
                    <strong>{row.values.name}</strong> · Table {row.values.table} · {row.values.guests} guests
                    <small style={{ display: 'block' }}>
                      {row.values.phone || 'No phone'}
                      {row.values.notes ? ` · ${row.values.notes}` : ''}
                    </small>
                    {soon && (soon.soon || soon.late) && (
                      <em className={'mgr-booking-alert' + (soon.late ? ' late' : '')}>
                        {soon.late ? `Guest ${-soon.minutesUntil} min late` : `Arriving in ${soon.minutesUntil} min`}
                      </em>
                    )}
                  </span>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <span className="mgr-booking-status">{row.values.status}</span>
                    {row.values.status === 'Booked' && (
                      <>
                        <button
                          type="button"
                          className="mgr-arrive-btn"
                          onClick={() => updateBookingStatus(row.id, 'Arrived')}
                        >
                          <CheckCircle2 size={13} /> Mark Arrived
                        </button>
                        <button
                          type="button"
                          className="mgr-cancel-btn"
                          onClick={() => {
                            if (window.confirm(`Cancel booking for ${row.values.name}?`)) updateBookingStatus(row.id, 'Cancelled')
                          }}
                        >
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </section>
        )}

        {/* SECTION: INVENTORY */}
        {section === 'offers' && (
          <Offers data={data} actorName="Manager" onSave={(next, message) => saveManagerData(next, message)} />
        )}

        {section === 'inventory' && (
          <section className="manager-floor-strip">
            <div className="floor-strip-head">
              <h2>
                <Package size={18} /> Kitchen Inventory & Stock Control
              </h2>
            </div>
            {inventoryItems.map(item => {
              const isLow = Number(item.values.quantity) <= Number(item.values.minimum)
              return (
                <div className="manager-row" key={item.id}>
                  <span>
                    <strong>{item.values.name}</strong> {isLow && <b style={{ color: '#b91c1c' }}>(LOW STOCK)</b>}
                    <small style={{ display: 'block' }}>
                      Minimum threshold: {item.values.minimum} {item.values.unit} · {item.values.notes}
                    </small>
                  </span>
                  <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      className="mgr-arrive-btn"
                      onClick={() => adjustStockQuantity(item.id, -1)}
                    >
                      -1
                    </button>
                    <strong style={{ minWidth: '65px', textAlign: 'center' }}>
                      {item.values.quantity} {item.values.unit}
                    </strong>
                    <button
                      type="button"
                      className="mgr-arrive-btn"
                      onClick={() => adjustStockQuantity(item.id, 5)}
                    >
                      +5 Restock
                    </button>
                  </div>
                </div>
              )
            })}
          </section>
        )}

        {/* SECTION: STAFF */}
        {(section === 'overview' || section === 'staff') && (
          <section className="manager-staff">
            <h2>Team Directory & Shift Roster</h2>
            <p>Active shift roster supervised by Shift Manager.</p>
            <div>
              {staff.map(row => (
                <article key={row.id}>
                  <Users size={20} />
                  <strong>{row.values.name}</strong>
                  <span>
                    {row.values.role} · {row.values.shift}
                  </span>
                </article>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
