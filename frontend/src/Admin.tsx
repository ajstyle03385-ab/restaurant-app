import { refreshOrders, advanceSharedOrder, setHistoryDays, syncWorkspaceToServer, subscribeRealtime, refundList, isDemoMode } from './admin/service'
import { usePayments } from './admin/usePayments'
import { loadPayments } from './admin/payments'
import { restaurantTimeZone, TIME_ZONES } from './admin/model'
import { useEffect, useRef, useState } from 'react'
import Pager from './admin/Pager'
import { usePage } from './admin/usePage'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Download,
  Upload,
  Grid2X2,
  UtensilsCrossed,
  Plus,
  ChefHat,
  ArrowRight,
  Package,
  Users,
  Settings,
  ClipboardList,
  ReceiptText,
  Trash2,
  BarChart3,
  CalendarCheck,
  Wallet,
  Megaphone,
  Warehouse,
  Banknote,
  UserCheck,
  KeyRound,
  Building2,
  Trophy,
  Store as StoreIcon,
} from 'lucide-react'
import Records from './admin/Records'
import Billing from './Billing'
import { loadDemoWorkspace } from './admin/demo-data'
import DateRange from './admin/DateRange'
import { inDates, type Dates } from './admin/dates'
import Overview from './admin/Overview'
import Offers from './admin/Offers'
import Store from './Store'
import WhatsAppAlerts from './admin/WhatsAppAlerts'
import PaymentsCash from './admin/PaymentsCash'
import TaxSettings from './admin/TaxSettings'
import KitchenScreens from './admin/KitchenScreens'
import StaffLogins from './admin/StaffLogins'
import Branches from './admin/Branches'
import WaiterPerformance from './admin/WaiterPerformance'
import Restaurants from './admin/Restaurants'
import { brandsOf } from './admin/brands'
import LogoPicker from './admin/LogoPicker'
import HR from './hr/HR'
import { storeApi } from './store/api'
import TableBookingBadge from './admin/TableBookingBadge'
import TableTimer from './admin/TableTimer'
import { bookingsForTable } from './admin/bookings'
import {
  putWorkspaceRaw,
  orderKey,
  dataSchema,
  initialData,
  modules,
  money,
  localDate,
  settingsSchema,
  type AdminData,
  type Order,
} from './admin/model'
import './Admin.css'

// Sections only the owner may open. Managers get every other admin module.
const OWNER_ONLY_SECTIONS = new Set(['settings', 'logins', 'branches'])

export default function Admin({ role = 'owner' }: { role?: 'owner' | 'manager' }) {
  const isOwner = role === 'owner'
  const { payments, paymentError } = usePayments()
  const [params, setParams] = useSearchParams()
  const requestedSection = params.get('module') || 'overview'
  const section = !isOwner && OWNER_ONLY_SECTIONS.has(requestedSection) ? 'overview' : requestedSection
  const go = (id: string) => setParams(id === 'overview' ? {} : { module: id })
  const [data, setData] = useState<AdminData>(initialData)
  const [orders, setOrders] = useState<Order[]>([])
  const [billOrder, setBillOrder] = useState<Order | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('All')
  /** Financial reports: the days looked at. Empty = everything loaded (3 months). */
  const [dates, setDates] = useState<Dates>({ from: '', to: '' })
  const [settings, setSettings] = useState(initialData().settings)
  // The identity form is a draft: the refresh every few seconds must not undo what is being typed or picked.
  const settingsDirty = useRef(false)
  const editSettings = (change: Partial<typeof settings>) => {
    settingsDirty.current = true
    setSettings(current => ({ ...current, ...change }))
  }
  // Leaving Settings without saving drops the draft, so the form shows what is really saved next time.
  useEffect(() => {
    if (section !== 'settings') settingsDirty.current = false
  }, [section])
  const [storeSummary, setStoreSummary] = useState({ pending: 0, lowStock: 0 })

  // Overview, reports, top dishes and cancelled orders look back three months, not only the live day.
  // Declared before the loading effect so the first request already asks for it.
  useEffect(() => {
    setHistoryDays(92)
    return () => setHistoryDays(0)
  }, [])

  useEffect(() => {
    const loadSummary = () =>
      storeApi<{ pending: number; lowStock: number }>('summary')
        .then(setStoreSummary)
        .catch(() => {})
    void loadSummary()
    const unsubscribe = subscribeRealtime(event => {
      if (event.type.startsWith('store:')) void loadSummary()
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    let running = false
    const load = async () => {
      if (running) return
      running = true
      try {
        const { data: next, orders: localOrders } = loadDemoWorkspace()
        setData(next)
        if (!settingsDirty.current) setSettings(next.settings)
        setLoaded(true)
        try {
          const remoteOrders = await refreshOrders()
          const latestWorkspace = loadDemoWorkspace()
          setData(latestWorkspace.data)
          if (!settingsDirty.current) setSettings(latestWorkspace.data.settings)
          setOrders(remoteOrders)
          setError('')
        } catch {
          setOrders(localOrders)
          setError('The restaurant server can not be reached. These figures may be old.')
        }
      } catch {
        setError('Saved data could not be loaded. No records have been overwritten.')
        setLoaded(false)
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
    return () => {
      clearInterval(timer)
      unsub()
      window.removeEventListener('storage', load)
    }
  }, [])

  function save(next: AdminData) {
    try {
      const validated = dataSchema.parse(next)
      putWorkspaceRaw(JSON.stringify(validated))
      setData(validated)
      // The top bar shows the restaurant's name and logo: it follows what was just saved at once.
      window.dispatchEvent(new Event('restaurant-workspace-changed'))
      setNotice('Saving…')
      syncWorkspaceToServer(validated)
        .then(() => setNotice(current => (current === 'Saving…' ? 'Saved & synced across all connected stations.' : current)))
        .catch(error => {
          setNotice('')
          setError(error instanceof Error ? error.message : 'Not saved. Check the connection and do it again.')
          const real = loadDemoWorkspace().data
          setData(real)
          if (!settingsDirty.current) setSettings(real.settings)
          window.dispatchEvent(new Event('restaurant-workspace-changed'))
        })
      return true
    } catch {
      setError('Unable to save. Browser storage is unavailable or full.')
      return false
    }
  }

  async function advance(order: Order) {
    try {
      setOrders(await advanceSharedOrder(order))
      setNotice(`Order #${order.id.slice(0, 6).toUpperCase()} advanced to next stage.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update order.')
    }
  }

  async function handleRestoreBackup(file?: File) {
    if (!file) return
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const restoredData = dataSchema.parse(parsed.data || parsed)
      save(restoredData)
      settingsDirty.current = false
      setSettings(restoredData.settings)
      setNotice('Backup restored and synced to server successfully!')
      setError('')
    } catch {
      setError('Invalid backup JSON file. Could not restore.')
    }
  }

  function clearDemoRecords() {
    const cleanedRecords = Object.fromEntries(
      Object.entries(data.records).map(([modId, list]) => [
        modId,
        ['menu', 'tables'].includes(modId)
          ? list
          : list.filter(entry => !entry.id.startsWith('demo-') && !entry.values.name?.startsWith('Demo · ')),
      ])
    )
    const cleanedOrders = orders.filter(o => !o.id.startsWith('demo') && !o.note.startsWith('DEMO ORDER'))
    localStorage.setItem(orderKey, JSON.stringify(cleanedOrders))
    setOrders(cleanedOrders)
    save({ ...data, records: cleanedRecords })
    setNotice('All sample demo entries cleared. Menu & Tables preserved.')
  }

  function download(filename: string, content: string, type: string) {
    const url = URL.createObjectURL(new Blob([content], { type }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const paidIds = new Set(payments.map(p => p.orderId))
  const active = orders.filter(order => order.status !== 'Completed')
  const tables = (data.records.tables || []).filter(item => !item.archived)
  const occupied = new Set(
    orders.filter(order => order.mode === 'Dine-in' && !paidIds.has(order.id)).map(order => order.table)
  )
  const today = localDate(new Date().toISOString())
  const todayBookingsCount = (data.records.reservations || []).filter(
    r => !r.archived && r.values.date === today && r.values.status === 'Booked'
  ).length

  const expenseRows = (data.records.expenses || []).filter(item => !item.archived && inDates(item.values.date, dates))
  const purchaseRows = (data.records.purchases || []).filter(
    item => !item.archived && inDates(item.values.date, dates)
  )
  const reportOrders = orders.filter(order => inDates(localDate(order.created), dates))
  const reportPayments = payments.filter(p => inDates(localDate(p.created), dates))
  const expenses = expenseRows.reduce((sum, row) => sum + Number(row.values.amount), 0)
  const purchasesTotal = purchaseRows.reduce((sum, row) => sum + Number(row.values.amount), 0)
  const orderValue = reportOrders.reduce((sum, row) => sum + row.total, 0)
  // Collected is what stayed in the till: payments of the day minus the refunds given that day.
  const reportRefunds = refundList().filter(refund => inDates(localDate(refund.created), dates))
  const collectedValue =
    (reportPayments.reduce((sum, p) => sum + p.amountCents, 0) - reportRefunds.reduce((sum, refund) => sum + refund.amountCents, 0)) / 100
  const module = modules.find(item => item.id === section)

  const sidebarGroups = [
    {
      heading: 'Live operations',
      items: [
        { id: 'overview', title: 'Executive Overview', icon: Grid2X2 },
        {
          id: 'floor',
          title: 'Service Floor',
          icon: UtensilsCrossed,
          badge: `${tables.length - occupied.size} free`,
        },
        {
          id: 'orders',
          title: 'Orders & Kitchen',
          icon: ChefHat,
          badge: active.length ? String(active.length) : undefined,
        },
      ],
    },
    {
      heading: 'Dining & menu',
      items: [
        {
          id: 'menu',
          title: 'Menu & Pricing',
          icon: ClipboardList,
          badge: String((data.records.menu || []).filter(m => !m.archived).length),
        },
        {
          id: 'kds',
          title: 'Kitchen Screens (KDS)',
          icon: ChefHat,
          badge: (data.settings.stations || []).length ? String((data.settings.stations || []).length) : undefined,
        },
        { id: 'tables', title: 'Tables & Zones', icon: Grid2X2 },
        {
          id: 'reservations',
          title: 'Reservations',
          icon: CalendarCheck,
          badge: todayBookingsCount ? String(todayBookingsCount) : undefined,
        },
        { id: 'customers', title: 'Customers (CRM)', icon: Users },
        { id: 'offers', title: 'Offers & WhatsApp', icon: Megaphone },
      ],
    },
    {
      heading: 'Stock & finance',
      items: [
        {
          id: 'store',
          title: 'Store & Approvals',
          icon: Warehouse,
          badge: storeSummary.pending ? `${storeSummary.pending} to approve` : undefined,
          warn: storeSummary.pending > 0,
        },
        {
          id: 'inventory',
          title: 'Inventory & Stock',
          icon: Package,
          badge: storeSummary.lowStock ? `${storeSummary.lowStock} low` : undefined,
          warn: storeSummary.lowStock > 0,
        },
        { id: 'purchases', title: 'Supplier Purchases', icon: ReceiptText },
        { id: 'suppliers', title: 'Suppliers', icon: Package },
        { id: 'payments', title: 'Payments & Cash', icon: Banknote },
        { id: 'expenses', title: 'Expenses', icon: Wallet },
        { id: 'reports', title: 'Financial Reports', icon: BarChart3 },
      ],
    },
    {
      heading: 'Team & system',
      items: [
        { id: 'staff', title: 'Employees', icon: Users },
        { id: 'hr', title: 'Attendance & Payroll', icon: UserCheck },
        { id: 'waiters', title: 'Waiter Performance', icon: Trophy },
        ...(isOwner
          ? [
              { id: 'logins', title: 'Staff Logins', icon: KeyRound },
              { id: 'branches', title: 'Branches', icon: Building2 },
              { id: 'settings', title: 'Settings & Backup', icon: Settings },
            ]
          : // The owner sets up the restaurants sharing this place in Settings; a manager gets the same card here.
            [{ id: 'restaurants', title: 'Restaurants', icon: StoreIcon }]),
      ],
    },
  ]

  const allNavItems = sidebarGroups.flatMap(g => g.items)

  // Restaurants sharing this place: a card in Settings for the owner, a page of its own for a manager.
  const restaurantsCard = (
    <Restaurants
      brands={data.settings.brands || []}
      menu={data.records.menu || []}
      onSave={brands => save({ ...data, settings: { ...data.settings, brands } })}
      onOpenMenu={() => go('menu')}
    />
  )

  // The full list (Orders & Kitchen): newest first, thirty at a time. A whole day of tickets drawn at once
  // froze the screen.
  const listedOrders = orders
    .filter(
      order =>
        (filter === 'All' || order.status === filter) &&
        (order.id + order.table + (order.waiterName || '') + order.lines.map(line => line.name).join(' ')).toLowerCase().includes(query.toLowerCase())
    )
    .reverse()
  const orderListPage = usePage(listedOrders, 30, filter + '|' + query)
  const tickets = (all: boolean) => (
    <div className="ticket-list">
      {(all ? orderListPage.rows : active)
        .map(order => {
          const isPaid = paidIds.has(order.id)
          return (
            <article className="service-ticket" key={order.id}>
              <div className="ticket-title">
                <strong>
                  {order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'}
                  {order.priority && order.priority !== 'Normal' ? ` · ${order.priority}` : ''}
                </strong>
                <span className={'pill ' + (order.status === 'Ready' ? 'ready' : '')}>
                  {order.status === 'Completed' ? 'Served' : order.status}
                </span>
              </div>
              <small>
                #{order.id.slice(0, 6).toUpperCase()} ·{' '}
                {new Date(order.created).toLocaleString('en-US', {
                  timeZone: restaurantTimeZone(),
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {order.waiterName ? ` · ${order.waiterName}` : ''}
              </small>
              <ul>
                {order.lines.map(line => (
                  <li key={line.id}>
                    <span>
                      {line.qty} × {line.name}
                    </span>
                    <span>{money(line.price * line.qty)}</span>
                  </li>
                ))}
              </ul>
              {order.note && <p className="ticket-note">{order.note.replace(/^DEMO ORDER · /, '')}</p>}
              <div className="ticket-bottom">
                <strong>{money(order.total)}</strong>
                <span className={isPaid ? 'paid-tag' : order.billRequested ? 'bill-req-tag' : ''}>
                  {isPaid ? '✓ Paid' : order.billRequested ? '🔔 Bill Requested' : 'Unpaid'}
                </span>
              </div>
              <div className="admin-ticket-actions">
                {order.status !== 'Completed' && (
                  <button className="outline-button" onClick={() => void advance(order)}>
                    {order.status === 'New'
                      ? 'Start preparing'
                      : order.status === 'Preparing'
                      ? 'Mark ready'
                      : 'Mark served'}
                    <ArrowRight size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="primary admin-bill-btn"
                  onClick={() => setBillOrder(order)}
                >
                  <ReceiptText size={14} />
                  {isPaid ? 'Receipt' : 'Settle Bill'}
                </button>
              </div>
            </article>
          )
        })}
      {!(all ? orders : active).length && (
        <div className="module-empty">
          <ChefHat size={34} />
          <h3>No active orders</h3>
          <p>Orders placed on Waiter Tablets or POS appear here live.</p>
          <Link to="/pos">Open POS →</Link>
        </div>
      )}
    </div>
  )

  return (
    <div className="restaurant-admin">
      <aside className="restaurant-sidebar">
        <Link to="/admin" className="restaurant-wordmark">
          <UtensilsCrossed size={22} />
          <span>
            {data.settings.name}
            <small>{isOwner ? 'Owner & admin' : 'Manager · admin access'}</small>
          </span>
        </Link>

        <nav aria-label="Admin modules">
          {sidebarGroups.map(group => (
            <div key={group.heading} className="sidebar-group">
              <p className="side-label">{group.heading}</p>
              {group.items.map(item => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    aria-current={section === item.id ? 'page' : undefined}
                    className={section === item.id ? 'active' : ''}
                    onClick={() => {
                      setQuery('')
                      setFilter('All')
                      go(item.id)
                    }}
                  >
                    <Icon size={16} />
                    <span>{item.title}</span>
                    {item.badge && (
                      <b className={'warn' in item && item.warn ? 'badge-warn' : ''}>{item.badge}</b>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
        <div className="side-footer">{data.settings.name}</div>
      </aside>

      <header className="restaurant-top">
        <div className="side-breadcrumb">
          {isOwner ? 'Admin Control' : 'Manager Admin'} <span>/</span>{' '}
          <strong>{allNavItems.find(item => item.id === section)?.title || (section === 'restaurants' ? 'Restaurants' : 'Overview')}</strong>
        </div>
        <div className="admin-top-actions">
          <button type="button" className="outline-button" onClick={() => go('menu')}>
            Menu ({(data.records.menu || []).filter(m => !m.archived).length})
          </button>
          <button type="button" className="outline-button" onClick={() => go('orders')}>
            Orders ({active.length} active)
          </button>
          <Link to="/pos" className="primary">
            <Plus size={15} />
            New POS Order
          </Link>
        </div>
      </header>

      <main className="restaurant-content">
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="save-notice" role="status">
            <span>{notice}</span>
            <button aria-label="Dismiss notice" onClick={() => setNotice('')}>
              ×
            </button>
          </div>
        )}
        {!loaded ? (
          <div className="module-empty">
            {error ? 'Please resolve the saved-data issue before editing.' : 'Opening workspace…'}
          </div>
        ) : section === 'overview' ? (
          <Overview
            data={data}
            orders={orders}
            go={go}
            onSaveData={save}
            lowStock={storeSummary.lowStock}
            onSelectBillOrder={setBillOrder}
            onAdvanceOrder={order => void advance(order)}
          />
        ) : section === 'floor' ? (
          <>
            <section className="service-intro">
              <div>
                <p className="section-eyebrow">Live floor & dining room</p>
                <h1>
                  Interactive floor plan & <em>live pass.</em>
                </h1>
              </div>
              <div className="service-numbers">
                <div>
                  <strong>
                    {tables.length - tables.filter(table => occupied.has(table.values.name)).length}
                    <small>/{tables.length}</small>
                  </strong>
                  <span>tables available</span>
                </div>
                <div>
                  <strong>{active.length.toString().padStart(2, '0')}</strong>
                  <span>kitchen tickets</span>
                </div>
                <div>
                  <strong>{orders.filter(o => o.billRequested && !paidIds.has(o.id)).length.toString().padStart(2, '0')}</strong>
                  <span>bills requested</span>
                </div>
              </div>
            </section>

            <div className="floor-and-kitchen">
              <section className="floor-room">
                <div className="room-heading">
                  <div>
                    <h2>Dining Room Tables</h2>
                    <p>Click any occupied table to view its order or settle its bill.</p>
                  </div>
                  <button className="outline-button" onClick={() => go('tables')}>
                    + Configure Tables
                  </button>
                </div>
                <div className="floor-legend">
                  <span>
                    <i />
                    Available
                  </span>
                  <span>
                    <i className="cooking-dot" />
                    Waiting for food
                  </span>
                  <span>
                    <i className="ready-dot" />
                    Ready to Serve
                  </span>
                  <span>
                    <i className="busy" />
                    Food served / Unpaid
                  </span>
                </div>
                <div className="table-floor">
                  {tables.map(table => {
                    const tableOrders = orders.filter(
                      order => order.mode === 'Dine-in' && order.table === table.values.name && !paidIds.has(order.id)
                    )
                    const count = tableOrders.length
                    const primary = tableOrders[0]
                    const statusClass = !count
                      ? ''
                      : primary.status === 'Ready'
                      ? 'occupied table-state-ready'
                      : primary.status === 'New' || primary.status === 'Preparing'
                      ? 'occupied table-state-cooking'
                      : 'occupied'

                    return (
                      <button
                        className={'dining-table ' + statusClass}
                        key={table.id}
                        onClick={() => {
                          if (primary && ['Ready', 'Completed'].includes(primary.status)) {
                            setBillOrder(primary)
                          } else {
                            setQuery(table.values.name)
                            setFilter('All')
                            go('orders')
                          }
                        }}
                      >
                        <span className="table-chair top" />
                        <span className="table-chair bottom" />
                        <TableBookingBadge
                          compact
                          bookings={bookingsForTable(data.records.reservations, table.values.name)}
                        />
                        <small>{table.values.area}</small>
                        <strong>{table.values.name}</strong>
                        <TableTimer compact orders={tableOrders} />
                        <span>
                          {count
                            ? `${primary.billRequested ? '🔔 Bill Req' : primary.status === 'Completed' ? 'Served' : primary.status} · ${money(
                                tableOrders.reduce((s, o) => s + o.total, 0)
                              )}`
                            : table.values.seats + ' seats · Free'}
                        </span>
                      </button>
                    )
                  })}
                  {!tables.length && (
                    <button className="outline-button" onClick={() => go('tables')}>
                      Add your first table
                    </button>
                  )}
                </div>
                <div className="room-foot">
                  <span>Main branch · Live floor</span>
                  <span>{tables.reduce((sum, t) => sum + Number(t.values.seats), 0)} total seats</span>
                </div>
              </section>

              <section className="kitchen-rail">
                <div className="room-heading">
                  <div>
                    <h2>Kitchen & Pass Queue</h2>
                    <p>Advance or settle active tickets</p>
                  </div>
                  <span className="queue-count">{active.length}</span>
                </div>
                {tickets(false)}
              </section>
            </div>
          </>
        ) : section === 'store' ? (
          <Store key="store" embedded initialTab={storeSummary.pending ? 'approvals' : 'dashboard'} />
        ) : section === 'hr' ? (
          <HR key="hr" />
        ) : section === 'staff' ? (
          // Employees live in HR now (full profiles, no login needed); the old browser-only directory is retired.
          <HR key="staff" initialTab="employees" />
        ) : section === 'kds' ? (
          <KitchenScreens
            stations={data.settings.stations || []}
            menu={data.records.menu || []}
            isOwner={isOwner}
            onSaveStations={stations => save({ ...data, settings: { ...data.settings, stations } })}
          />
        ) : section === 'logins' ? (
          <StaffLogins
            stations={data.settings.stations || []}
            menu={data.records.menu || []}
            onSaveStations={stations => save({ ...data, settings: { ...data.settings, stations } })}
          />
        ) : section === 'waiters' ? (
          <WaiterPerformance orders={orders} />
        ) : section === 'branches' ? (
          <Branches />
        ) : section === 'restaurants' ? (
          <section>
            <div className="module-header-bar">
              <div className="module-caption">
                <h1>Restaurants</h1>
                <p>The restaurants that share this place: their names, logos and what is printed on their bills.</p>
              </div>
            </div>
            {restaurantsCard}
          </section>
        ) : section === 'payments' ? (
          <PaymentsCash isOwner={isOwner} />
        ) : section === 'inventory' ? (
          <Store key="inventory" embedded initialTab="stock" />
        ) : section === 'offers' ? (
          <Offers
            data={data}
            actorName={isOwner ? 'Owner' : 'Manager'}
            onSave={(next, message) => {
              if (save(next)) setNotice(message)
            }}
          />
        ) : module ? (
          <>
          {module.id === 'menu' && (
            <p className="kds-hint">
              <ChefHat size={14} />
              <span>
                {(data.settings.stations || []).length
                  ? `Dishes go to ${(data.settings.stations || []).length} kitchen station(s) by their category: ${(data.settings.stations || []).map(s => s.name).join(', ')}.`
                  : 'All dishes show on one kitchen screen.'}
              </span>
              <button type="button" className="outline-button" onClick={() => go('kds')}>
                Kitchen Screens (KDS)
              </button>
            </p>
          )}
          <Records
            key={module.id}
            module={module}
            stations={data.settings.stations || []}
            brands={brandsOf(data.settings)}
            entries={data.records[module.id] || []}
            onSave={entries => {
              if (
                module.id === 'tables' &&
                entries.some(entry => {
                  const previous = (data.records.tables || []).find(item => item.id === entry.id)
                  return (
                    previous &&
                    occupied.has(previous.values.name) &&
                    (entry.archived || entry.values.name !== previous.values.name)
                  )
                })
              ) {
                setError('Complete active orders before renaming or archiving their table.')
                return false
              }
              setError('')
              return save({ ...data, records: { ...data.records, [module.id]: entries } })
            }}
          />
          </>
        ) : section === 'orders' ? (
          <section>
            <div className="module-header-bar">
              <div className="module-caption">
                <h1>Orders & Kitchen Control</h1>
                <p>Manage all dine-in & takeaway tickets, advance kitchen prep, or settle customer bills directly.</p>
              </div>
              <Link className="primary" to="/pos">
                <Plus size={15} /> New Order
              </Link>
            </div>
            <div className="record-toolbar">
              <label className="record-search-box">
                <input
                  aria-label="Search orders"
                  placeholder="Search table, waiter, item or order #…"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
              </label>
              <div className="record-filter-pills">
                {['All', 'New', 'Preparing', 'Ready', 'Completed'].map(value => (
                  <button
                    key={value}
                    type="button"
                    className={filter === value ? 'active' : ''}
                    onClick={() => setFilter(value)}
                  >
                    {value === 'Completed' ? 'Served' : value}
                  </button>
                ))}
              </div>
            </div>
            <div className="full-orders">{tickets(true)}</div>
            <Pager view={orderListPage} noun="orders" />
          </section>
        ) : section === 'reports' ? (
          <section>
            <div className="module-header-bar">
              <div className="module-caption">
                <h1>Financial & Profit Reports</h1>
                <p>Complete breakdown of gross sales, cashier collections, supplier purchases, and operating expenses.</p>
              </div>
              <div className="button-row">
                <button
                  className="primary"
                  onClick={() => {
                    const csv = [
                      ['Order ID', 'Date', 'Type', 'Table', 'Waiter', 'Status', 'Total (PKR)', 'Paid'],
                      ...reportOrders.map(o => [
                        o.id,
                        localDate(o.created),
                        o.mode,
                        o.table || '-',
                        o.waiterName || 'POS',
                        o.status,
                        o.total,
                        paidIds.has(o.id) ? 'Yes' : 'No',
                      ]),
                    ]
                      .map(row => row.map(value => JSON.stringify(String(value))).join(','))
                      .join('\r\n')
                    download('restaurant-orders.csv', csv, 'text/csv')
                  }}
                >
                  <Download size={15} />
                  Export Orders CSV
                </button>
              </div>
            </div>

            <div className="record-toolbar">
              <DateRange value={dates} onChange={setDates} max={today} />
              {!dates.from && !dates.to && <small className="store-muted">All dates of the last 3 months. Pick dates for any other period.</small>}
            </div>

            <div className="report-ledger">
              <div>
                <span>Total Orders</span>
                <strong>{reportOrders.length}</strong>
                <small>{reportPayments.length} paid receipts</small>
              </div>
              <div>
                <span>Gross Order Value</span>
                <strong>{money(orderValue)}</strong>
                <small>Collected: {paymentError ? '—' : money(collectedValue)}</small>
              </div>
              <div>
                <span>Operating Expenses + Purchases</span>
                <strong>{money(expenses + purchasesTotal)}</strong>
                <small>
                  Expenses {money(expenses)} · Purchases {money(purchasesTotal)}
                </small>
              </div>
              <div>
                <span>Estimated Net Balance</span>
                <strong className={orderValue - expenses >= 0 ? 'kpi-good' : 'kpi-warn'}>
                  {money(orderValue - expenses)}
                </strong>
                <small>Gross orders minus operating expenses</small>
              </div>
            </div>

            <div className="report-method-strip">
              {(['Cash', 'Card', 'Online'] as const).map(method => {
                const methodTotal =
                  reportPayments.filter(p => p.method === method).reduce((s, p) => s + p.amountCents, 0) / 100
                const methodCount = reportPayments.filter(p => p.method === method).length
                return (
                  <div key={method} className="method-stat-box">
                    <span>{method} Settlements</span>
                    <strong>{money(methodTotal)}</strong>
                    <small>{methodCount} transactions</small>
                  </div>
                )
              })}
            </div>

            <h2 className="report-heading">Operating Expense Ledger</h2>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Category</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {expenseRows.map(row => (
                    <tr key={row.id}>
                      <td>{row.values.date}</td>
                      <td>{row.values.name.replace(/^Demo · /, '')}</td>
                      <td>{row.values.category}</td>
                      <td>
                        <strong>{money(Number(row.values.amount))}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!expenseRows.length && <div className="module-empty">No expenses logged for this period.</div>}
            </div>
          </section>
        ) : section === 'settings' ? (
          <section>
            <div className="module-header-bar">
              <div className="module-caption">
                <h1>Settings, Data & Backup</h1>
                <p>Configure the restaurant profile for receipts and export or restore a backup file.</p>
              </div>
            </div>
            <TaxSettings
              taxes={data.settings.taxes || []}
              onSave={taxes => save({ ...data, settings: { ...data.settings, taxes } })}
            />
            <WhatsAppAlerts />
            <form
              className="record-form"
              onSubmit={e => {
                e.preventDefault()
                const result = settingsSchema.safeParse(settings)
                if (!result.success) {
                  setError('Enter a restaurant name and valid contact details.')
                  return
                }
                // Keep the tax list, kitchen stations and restaurants, which are edited in their own cards.
                if (
                  save({
                    ...data,
                    settings: { ...result.data, taxes: data.settings.taxes, stations: data.settings.stations, brands: data.settings.brands },
                  })
                ) {
                  settingsDirty.current = false
                }
              }}
            >
              <h3>Restaurant Identity (Printed on 80mm Receipts)</h3>
              <div className="field-grid">
                {(['name', 'phone', 'address'] as const).map(key => (
                  <label key={key}>
                    {key === 'name' ? 'Restaurant name' : key === 'phone' ? 'Phone number' : 'Street address'}
                    <input
                      required={key === 'name'}
                      maxLength={key === 'name' ? 100 : key === 'phone' ? 40 : 250}
                      placeholder={
                        key === 'phone' ? '+92 300 1234567' : key === 'address' ? 'Street, area, city' : ''
                      }
                      value={settings[key]}
                      onChange={e => editSettings({ [key]: e.target.value })}
                    />
                  </label>
                ))}
                <label>
                  Restaurant timezone
                  <select
                    value={settings.timeZone}
                    onChange={e => editSettings({ timeZone: e.target.value as typeof settings.timeZone })}
                  >
                    {TIME_ZONES.map(zone => (
                      <option key={zone}>{zone}</option>
                    ))}
                  </select>
                </label>
              </div>
              <LogoPicker logo={settings.logo || ''} onChange={logo => editSettings({ logo })} />
              <label className="settings-footer-field">
                Line at the bottom of bills
                <input
                  maxLength={160}
                  placeholder="Thank you, come again"
                  value={settings.receiptFooter || ''}
                  onChange={e => editSettings({ receiptFooter: e.target.value })}
                />
                <small>Printed as the last line of every bill. Leave empty for none.</small>
              </label>
              <button className="primary">Save Identity & Sync to All Stations</button>
            </form>

            {restaurantsCard}

            <div className="backup-panel">
              <Package size={25} />
              <div>
                <h2>{isDemoMode() ? 'Backup Export, Restore & Sample Data Cleanup' : 'Backup Export & Restore'}</h2>
                <p>
                  Download a complete JSON snapshot of the menu, tables and settings, or restore from a previous backup file.
                </p>
              </div>
              <div className="button-row push-right">
                <button
                  type="button"
                  className="outline-button"
                  onClick={() =>
                    download(
                      'restaurant-backup.json',
                      JSON.stringify({ exportedAt: new Date().toISOString(), data, orders, payments }, null, 2),
                      'application/json'
                    )
                  }
                >
                  <Download size={15} />
                  Export JSON Backup
                </button>
                <label className="outline-button file-button">
                  <Upload size={15} />
                  Restore JSON Backup
                  <input
                    type="file"
                    accept="application/json"
                    onChange={e => {
                      const f = e.currentTarget.files?.[0]
                      e.currentTarget.value = ''
                      void handleRestoreBackup(f)
                    }}
                  />
                </label>
{isDemoMode() && (
                  <button type="button" className="outline-button danger-outline" onClick={clearDemoRecords}>
                  <Trash2 size={15} />
                  Clear Sample Demo Records
                </button>
                )}
              </div>
            </div>
          </section>
        ) : (
          <div className="module-empty">
            Module not found.
            <button onClick={() => go('overview')}>Back to overview</button>
          </div>
        )}
        <footer className="restaurant-footer">
          <span>
            <UtensilsCrossed size={14} /> {data.settings.name}
          </span>
          <span>Executive Admin ERP · v2.0</span>
          <div>
            <button onClick={() => go('staff')}>
              <Users size={14} />
              Team
            </button>
            {isOwner && (
              <button onClick={() => go('settings')}>
                <Settings size={14} />
                Settings
              </button>
            )}
          </div>
        </footer>
      </main>

      {billOrder && (
        <Billing
          order={orders.find(order => order.id === billOrder.id) || billOrder}
          cashier="Owner / Admin"
          canRefund
          onClose={() => setBillOrder(null)}
          onPaid={async () => {
            setOrders(await refreshOrders())
            loadPayments()
          }}
        />
      )}
    </div>
  )
}
