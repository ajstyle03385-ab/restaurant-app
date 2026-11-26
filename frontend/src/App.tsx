import { refreshOrders, sendToKitchen, subscribeRealtime } from './admin/service'
import { useRef, useEffect, useState } from 'react'
import { usePayments } from './admin/usePayments'
import { Link } from 'react-router-dom'
import { money, initialData, type Order } from './admin/model'
import { loadDemoWorkspace } from './admin/demo-data'
import { bookingsForTable, bookingSuffix } from './admin/bookings'
import {
  UtensilsCrossed,
  LayoutGrid,
  ClipboardList,
  Search,
  Plus,
  Minus,
  ArrowRight,
  ChefHat,
  ShoppingBag,
  Trash2,
  Flame,
  Sparkles,
} from 'lucide-react'
import './App.css'
import { availabilityMap, useAvailability } from './admin/availability'

type Line = Order['lines'][number]

const QUICK_NOTES = ['Less spicy', 'Extra spicy', 'No onions', 'Sauce on side', 'Well done', 'Allergy alert']

export default function App() {
  const { payments } = usePayments()
  const board = availabilityMap(useAvailability())
  const [adminData, setAdminData] = useState(initialData)
  const menu = (adminData.records.menu || [])
    .filter(item => !item.archived && item.values.available === 'Available')
    .map(item => ({
      id: Number(item.id),
      name: item.values.name,
      category: item.values.category,
      price: Number(item.values.price),
      detail: item.values.detail,
      photo: item.values.photo,
      icon: '🍽️',
    }))
  const tables = (adminData.records.tables || []).filter(item => !item.archived)
  const [view, setView] = useState<'pos' | 'orders'>('pos')
  const [category, setCategory] = useState('All items')
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [mode, setMode] = useState<Order['mode']>('Dine-in')
  const [table, setTable] = useState('01')
  const [guests, setGuests] = useState(2)
  const [priority, setPriority] = useState<'Normal' | 'Rush' | 'VIP'>('Normal')
  const [note, setNote] = useState('')
  const [orders, setOrders] = useState<Order[]>([])
  const pendingId = useRef<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    async function refresh() {
      try {
        const workspace = loadDemoWorkspace()
        setAdminData(workspace.data)
        setOrders(await refreshOrders())
      } catch {
        setMessage('Admin data could not be loaded. Please check the saved data before placing orders.')
        setAdminData({ ...initialData(), records: {} })
      }
    }
    void refresh()
    const timer = setInterval(refresh, 2500)
    const unsub = subscribeRealtime(() => {
      void refresh()
    })
    window.addEventListener('storage', refresh)
    window.addEventListener('restaurant-workspace-changed', refresh)
    return () => {
      clearInterval(timer)
      unsub()
      window.removeEventListener('storage', refresh)
      window.removeEventListener('restaurant-workspace-changed', refresh)
    }
  }, [])

  const total = lines.reduce((sum, line) => sum + line.price * line.qty, 0)
  const count = lines.reduce((sum, line) => sum + line.qty, 0)
  const active = orders.filter(order => order.status !== 'Completed')
  const occupiedTables = new Set(
    orders.filter(o => o.mode === 'Dine-in' && !payments.some(p => p.orderId === o.id)).map(o => o.table)
  )

  function add(item: (typeof menu)[number]) {
    if (busy) return
    const stock = board.get(item.id)
    if (stock?.status === 'out') {
      setMessage(`${item.name} is finished${stock.reason ? ' (' + stock.reason + ')' : ''}. Please offer the guest something else.`)
      return
    }
    const inCart = lines.find(line => line.id === item.id)?.qty || 0
    if (stock?.portions !== undefined && inCart >= stock.portions) {
      setMessage(`Only ${stock.portions} ${item.name} left.`)
      return
    }
    setMessage('')
    setLines(current =>
      current.some(line => line.id === item.id)
        ? current.map(line => (line.id === item.id ? { ...line, qty: line.qty + 1 } : line))
        : [...current, { id: item.id, name: item.name, price: item.price, qty: 1 }]
    )
  }

  function quantity(id: number, delta: number) {
    if (busy) return
    setLines(current =>
      current.map(line => (line.id === id ? { ...line, qty: line.qty + delta } : line)).filter(line => line.qty > 0)
    )
  }

  function appendQuickNote(chip: string) {
    setNote(prev => (prev.includes(chip) ? prev : prev ? `${prev}, ${chip}` : chip))
  }

  async function sendOrder() {
    if (busy) return
    if (!lines.length) return
    if (mode === 'Dine-in' && !tables.some(item => item.values.name === table)) {
      setMessage('Select an available configured table.')
      return
    }
    const finished = lines.filter(line => board.get(line.id)?.status === 'out')
    if (finished.length) {
      setMessage(`${finished.map(line => line.name).join(', ')} finished in the kitchen. Remove ${finished.length === 1 ? 'it' : 'them'} before sending.`)
      return
    }
    if (lines.some(line => !menu.some(item => item.id === line.id && item.price === line.price))) {
      setMessage('A cart item changed price or availability. Remove it and add it again before placing the order.')
      return
    }
    const order: Order = {
      id: pendingId.current ?? (pendingId.current = crypto.randomUUID()),
      created: new Date().toISOString(),
      mode,
      table: mode === 'Dine-in' ? table : '',
      note: note.trim(),
      lines: lines.map(line => ({ ...line })),
      total,
      status: 'New',
      priority,
      guests: mode === 'Dine-in' ? guests : undefined,
    }
    setBusy(true)
    try {
      setOrders(await sendToKitchen(order))
      pendingId.current = null
      setLines([])
      setNote('')
      setPriority('Normal')
      setMessage(
        `Order sent to Kitchen KDS (${mode === 'Dine-in' ? 'Table ' + table : 'Takeaway'}). Waiter Tablet & Cashier are synced!`
      )
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Order was not confirmed. Retry without creating a duplicate.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon">
            <UtensilsCrossed size={23} />
          </span>
          <div>
            {adminData.settings.name.toUpperCase()}
            <small>POS & TABLET TERMINAL</small>
          </div>
        </div>
        <div className="branch">
          <span className="live-dot" /> Main branch <small>Real-time connected POS</small>
        </div>
        <p className="nav-label">STATIONS</p>
        <Link className="nav" to="/waiter">
          → Waiter Tablet Station
        </Link>
        <Link className="nav" to="/kitchen">
          → Kitchen Display (KDS)
        </Link>
        <Link className="nav" to="/cashier">
          → Cashier & Billing
        </Link>
        <nav>
          <button className={view === 'pos' ? 'nav active' : 'nav'} onClick={() => setView('pos')}>
            <LayoutGrid size={19} /> Point of sale <span>01</span>
          </button>
          <button className={view === 'orders' ? 'nav active' : 'nav'} onClick={() => setView('orders')}>
            <ClipboardList size={19} /> Live Order Board <span>{active.length}</span>
          </button>
        </nav>
        <div className="sidebar-note">
          <ChefHat size={28} />
          <strong>Connected Service Flow.</strong>
          <p>Tablet / POS → Kitchen KDS → Waiter Serve → Cashier Bill → Admin Reports.</p>
        </div>
      </aside>
      <main>
        <header>
          <div className="breadcrumb">
            Workspace <span>/</span> {view === 'pos' ? 'Point of sale' : 'Orders'}
          </div>
          <span className="demo-pill">
            <span className="live-dot" /> Live Socket Sync
          </span>
        </header>
        <div className="page-heading">
          <div>
            <p className="eyebrow">LET’S GET SERVICE STARTED</p>
            <h1>{view === 'pos' ? 'Point of sale' : 'Live order board'}</h1>
            <p>
              {view === 'pos'
                ? 'Good food. Great service. Every order streams straight to the kitchen.'
                : 'Keep every order moving, from kitchen stove to table and cashier.'}
            </p>
          </div>
          <div className="active-count">
            <strong>{active.length.toString().padStart(2, '0')}</strong>
            <span>active orders</span>
          </div>
        </div>
        <div className="demo-banner">
          Menu & tables synced with Admin · Orders stream live to Kitchen KDS & Waiter Tablet · Billing in Cashier
        </div>
        {message && (
          <div role="status" className="notice">
            {message}
            <button aria-label="Dismiss message" onClick={() => setMessage('')}>
              ×
            </button>
          </div>
        )}
        {view === 'pos' ? (
          <div className="pos-layout">
            <section className="menu-section">
              <div className="section-top">
                <h2>
                  Explore the menu <span>{menu.length} items</span>
                </h2>
                <label className="search">
                  <Search size={18} />
                  <input
                    aria-label="Search menu"
                    placeholder="Search menu…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
              </div>
              <div className="categories">
                {['All items', ...new Set(menu.map(item => item.category))].map(cat => (
                  <button
                    key={cat}
                    className={category === cat ? 'selected' : ''}
                    onClick={() => setCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="menu-grid">
                {menu
                  .filter(
                    item =>
                      (category === 'All items' || item.category === category) &&
                      item.name.toLowerCase().includes(search.toLowerCase())
                  )
                  .map(item => (
                    <button
                      className={'menu-card' + (board.get(item.id)?.status === 'out' ? ' dish-unavailable' : '')}
                      key={item.id}
                      onClick={() => add(item)}
                      aria-disabled={board.get(item.id)?.status === 'out'}
                      aria-label={(board.get(item.id)?.status === 'out' ? 'Finished: ' : 'Add ') + item.name}
                    >
                      <div className={'food-art tone-' + item.id}>
                        {item.photo ? (
                          <img className="menu-item-photo" src={item.photo} alt={item.name} loading="lazy" />
                        ) : (
                          <span aria-hidden="true">{item.icon}</span>
                        )}
                        <span className="food-category">{item.category}</span>
                      </div>
                      <div className="food-content">
                        <h3>{item.name}</h3>
                        {board.get(item.id) && (
                          <span className={'dish-status-tag ' + board.get(item.id)!.status}>
                            {board.get(item.id)!.status === 'out' ? 'Finished' : board.get(item.id)!.portions ? `Only ${board.get(item.id)!.portions} left` : 'Running low'}
                          </span>
                        )}
                        <p>{item.detail}</p>
                        <div className="food-bottom">
                          <strong>{money(item.price)}</strong>
                          <span className="add-icon">
                            <Plus size={18} />
                          </span>
                        </div>
                      </div>
                    </button>
                  ))}
              </div>
              {!menu.some(
                item =>
                  (category === 'All items' || item.category === category) &&
                  item.name.toLowerCase().includes(search.toLowerCase())
              ) && <div className="empty">No items found. Try another search or category.</div>}
              <p className="menu-hint">Select any item to add it to the current order.</p>
            </section>
            <aside className="cart">
              <div className="cart-heading">
                <div>
                  <h2>Current order</h2>
                  <p>{count} items selected</p>
                </div>
                <ShoppingBag size={22} />
              </div>
              <div className="mode-tabs">
                {(['Dine-in', 'Takeaway'] as const).map(option => (
                  <button
                    key={option}
                    className={mode === option ? 'selected' : ''}
                    onClick={() => setMode(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
              {mode === 'Dine-in' && (
                <>
                  <label className="table-label">
                    Table
                    <select value={table} onChange={e => setTable(e.target.value)}>
                      <option value="">Select a table</option>
                      {tables.map(item => (
                        <option key={item.id} value={item.values.name}>
                          Table {item.values.name} ({item.values.area} ·{' '}
                          {occupiedTables.has(item.values.name) ? 'Active' : 'Free'})
                          {bookingSuffix(bookingsForTable(adminData.records.reservations, item.values.name))}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="table-label" style={{ marginTop: 8 }}>
                    Guests
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={guests}
                      onChange={e => setGuests(Math.max(1, Number(e.target.value) || 1))}
                      style={{
                        width: 80,
                        padding: '6px 8px',
                        border: '1px solid #e6dfe2',
                        borderRadius: 6,
                        fontSize: 11,
                      }}
                    />
                  </label>
                </>
              )}
              <div className="mode-tabs" style={{ marginTop: 10 }}>
                {(['Normal', 'Rush', 'VIP'] as const).map(p => (
                  <button
                    key={p}
                    type="button"
                    className={priority === p ? 'selected' : ''}
                    onClick={() => setPriority(p)}
                  >
                    {p === 'Rush' && <Flame size={11} style={{ display: 'inline', marginRight: 3 }} />}
                    {p === 'VIP' && <Sparkles size={11} style={{ display: 'inline', marginRight: 3 }} />}
                    {p}
                  </button>
                ))}
              </div>

              <div className="cart-lines">
                {!lines.length ? (
                  <div className="empty-cart">
                    <ShoppingBag size={34} />
                    <h3>A fresh start</h3>
                    <p>
                      Add something delicious
                      <br />
                      from the menu to begin.
                    </p>
                  </div>
                ) : (
                  lines.map(line => (
                    <div className="cart-line" key={line.id}>
                      <div>
                        <strong>{line.name}</strong>
                        <small>{money(line.price)} each</small>
                        <div className="quantity">
                          <button aria-label={'Decrease ' + line.name} onClick={() => quantity(line.id, -1)}>
                            <Minus size={13} />
                          </button>
                          <span>{line.qty}</span>
                          <button aria-label={'Increase ' + line.name} onClick={() => quantity(line.id, 1)}>
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>
                      <div className="line-end">
                        <strong>{money(line.qty * line.price)}</strong>
                        <button
                          aria-label={'Remove ' + line.name}
                          onClick={() => setLines(lines.filter(item => item.id !== line.id))}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 10 }}>
                {QUICK_NOTES.map(chip => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => appendQuickNote(chip)}
                    style={{
                      fontSize: 10,
                      padding: '3px 7px',
                      borderRadius: 12,
                      border: '1px solid #e6dfe2',
                      background: '#faf6f8',
                      color: '#751d3b',
                    }}
                  >
                    + {chip}
                  </button>
                ))}
              </div>

              <label className="note-label">
                Kitchen note
                <textarea
                  placeholder="e.g. Less spicy, no onions…"
                  maxLength={250}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                />
              </label>
              <div className="totals">
                <div>
                  <span>Subtotal</span>
                  <span>{money(total)}</span>
                </div>
                <div>
                  <span>Priority</span>
                  <span>{priority}</span>
                </div>
                <div className="grand-total">
                  <strong>Total</strong>
                  <strong>{money(total)}</strong>
                </div>
              </div>
              <button className="primary send" disabled={!lines.length || busy} onClick={sendOrder}>
                {busy ? 'Sending...' : 'Send to kitchen'} <ArrowRight size={18} />
              </button>
              <p className="cart-footnote">Open Cashier to record payment and print 80mm receipt.</p>
            </aside>
          </div>
        ) : (
          <section className="order-board">
            {orders.length === 0 ? (
              <div className="empty">
                <ChefHat size={38} />
                <h2>Your kitchen starts here</h2>
                <p>Place your first order from Point of sale.</p>
                <button className="primary" onClick={() => setView('pos')}>
                  Create an order
                </button>
              </div>
            ) : (
              orders.map(order => (
                <article className="order-card" key={order.id}>
                  <div className="order-top">
                    <strong>
                      #{order.id.slice(0, 6).toUpperCase()}
                      {order.priority && order.priority !== 'Normal' ? ` · ${order.priority}` : ''}
                    </strong>
                    <span className={'status status-' + order.status.toLowerCase()}>
                      {order.status === 'Completed' ? 'Served' : order.status}
                    </span>
                  </div>
                  <h2>{order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'}</h2>
                  <p className="order-time">
                    {new Date(order.created).toLocaleString('en-US')}
                    {order.waiterName ? ` · ${order.waiterName}` : ''}
                  </p>
                  <ul>
                    {order.lines.map(line => (
                      <li key={line.id}>
                        <span>
                          {line.qty} × {line.name}
                        </span>
                        <strong>{money(line.price * line.qty)}</strong>
                      </li>
                    ))}
                  </ul>
                  {order.note && <p className="order-note">Kitchen note: {order.note}</p>}
                  <div className="order-total">
                    <span>
                      Total · {payments.some(p => p.orderId === order.id) ? 'Paid' : order.billRequested ? 'Bill Requested' : 'Unpaid'}
                    </span>
                    <strong>{money(order.total)}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: 12, fontSize: 11 }}>
                    <Link to="/waiter">Waiter Pickup →</Link>
                    <Link to="/cashier">Cashier Bill →</Link>
                  </div>
                </article>
              ))
            )}
          </section>
        )}
        <footer>
          {adminData.settings.name.toUpperCase()} <span>Made for a better service.</span>
          <span>CONNECTED SERVICE · V2.0</span>
        </footer>
      </main>
    </div>
  )
}
