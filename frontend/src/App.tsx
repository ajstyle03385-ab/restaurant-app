import { refreshOrders, sendToKitchen, subscribeRealtime } from './admin/service'
import { useRef, useEffect, useState } from 'react'
import { usePayments } from './admin/usePayments'
import Billing from './Billing'
import { money, initialData, type Order } from './admin/model'
import { loadDemoWorkspace } from './admin/demo-data'
import { bookingsForTable, bookingSuffix } from './admin/bookings'
import {
  ArrowRight,
  ReceiptText,
  Beef,
  ChefHat,
  ClipboardList,
  Coffee,
  CupSoda,
  Drumstick,
  Fish,
  Flame,
  IceCreamCone,
  LayoutGrid,
  Minus,
  Pizza,
  Plus,
  Salad,
  Sandwich,
  Search,
  ShoppingBag,
  Soup,
  Sparkles,
  Trash2,
  Utensils,
  X,
  type LucideIcon,
} from 'lucide-react'
import './App.css'
import { availabilityMap, useAvailability } from './admin/availability'
import { brandOfItem, brandStyle, brandsOf } from './admin/brands'

type Line = Order['lines'][number]

const QUICK_NOTES = ['Less spicy', 'Extra spicy', 'No onions', 'Sauce on side', 'Well done', 'Allergy alert']
const ALL = 'All items'
const brandTabKey = 'restaurant-pos-brand-tab'

/** A fitting icon for a menu category, guessed from its name; the admin can name categories anything. */
const CATEGORY_ICONS: [RegExp, LucideIcon][] = [
  [/burger|beef|steak|grill|bbq|kebab|karahi/i, Beef],
  [/pizza/i, Pizza],
  [/salad|veg/i, Salad],
  [/sandwich|wrap|roll/i, Sandwich],
  [/soup/i, Soup],
  [/chicken|wing|starter|appeti/i, Drumstick],
  [/fish|sea|prawn/i, Fish],
  [/coffee|tea|chai|hot/i, Coffee],
  [/drink|beverage|juice|shake|soda|cold/i, CupSoda],
  [/dessert|sweet|ice/i, IceCreamCone],
]
const categoryIcon = (name: string): LucideIcon =>
  name === ALL ? LayoutGrid : CATEGORY_ICONS.find(([pattern]) => pattern.test(name))?.[1] || Utensils

/** POS screen. People who settle bills (cashier, manager, owner) can also take payment and print a bill here. */
export default function App({
  cashierName = 'Cashier',
  canBill = false,
  management = false,
}: {
  cashierName?: string
  canBill?: boolean
  management?: boolean
}) {
  const { payments } = usePayments()
  const [bill, setBill] = useState<Order | null>(null)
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
      brand: item.values.brand,
    }))
  // Restaurants sharing this place: one menu tab each. Empty when the place is a single restaurant.
  const brands = brandsOf(adminData.settings)
  const [brandTab, setBrandTab] = useState(() => localStorage.getItem(brandTabKey) || '')
  const activeBrand = brands.find(brand => brand.id === brandTab) || brands[0]
  const brandIdOf = (item: { brand?: string }) => brandOfItem(brands, { brand: item.brand })?.id
  /** The dishes of the open tab; the whole menu when there are no tabs. */
  const tabMenu = activeBrand ? menu.filter(item => brandIdOf(item) === activeBrand.id) : menu
  const tables = (adminData.records.tables || []).filter(item => !item.archived)
  const [view, setView] = useState<'pos' | 'orders'>('pos')
  const [category, setCategory] = useState(ALL)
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
  /** On phones the order panel is a sheet that slides up over the menu. */
  const [cartOpen, setCartOpen] = useState(false)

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
  const categories = [ALL, ...new Set(tabMenu.map(item => item.category))]
  const shown = tabMenu.filter(
    item => (category === ALL || item.category === category) && item.name.toLowerCase().includes(search.toLowerCase())
  )
  const qtyOf = (id: number) => lines.find(line => line.id === id)?.qty || 0
  /** Restaurant of a dish in the cart, looked up on the menu (the server stamps it for good when the order is sent). */
  const lineBrand = (id: number) => {
    const item = menu.find(entry => entry.id === id)
    return item ? brands.find(brand => brand.id === brandIdOf(item)) : undefined
  }
  const cartBrands = brands.filter(brand => lines.some(line => lineBrand(line.id)?.id === brand.id))

  function openBrand(id: string) {
    setBrandTab(id)
    localStorage.setItem(brandTabKey, id)
    // Each restaurant has its own categories, so the filter starts again.
    setCategory(ALL)
    setSearch('')
  }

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
      setCartOpen(false)
      setMessage(`Order sent to the kitchen (${mode === 'Dine-in' ? 'Table ' + table : 'Takeaway'}).`)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Order was not confirmed. Retry without creating a duplicate.')
    } finally {
      setBusy(false)
    }
  }

  const statusWord = (order: Order) => (order.status === 'Completed' ? 'Served' : order.status === 'New' ? 'Sent' : order.status)
  const placeOf = (order: Order) => (order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway')

  return (
    <div className={'pos' + (cartOpen ? ' pos-cart-open' : '')}>
      <main className="pos-main">
        <div className="pos-top">
          <div className="pos-title">
            <h1>{view === 'pos' ? 'Menu' : 'Orders'}</h1>
            <p>{adminData.settings.name}</p>
          </div>
          <div className="pos-seg" role="tablist" aria-label="POS view">
            <button role="tab" aria-selected={view === 'pos'} className={view === 'pos' ? 'on' : ''} onClick={() => setView('pos')}>
              <LayoutGrid size={17} /> Menu
            </button>
            <button role="tab" aria-selected={view === 'orders'} className={view === 'orders' ? 'on' : ''} onClick={() => setView('orders')}>
              <ClipboardList size={17} /> Orders
              {active.length > 0 && <span className="pos-count">{active.length}</span>}
            </button>
          </div>
          {view === 'pos' && (
            <label className="pos-search">
              <Search size={19} />
              <input aria-label="Search menu" placeholder="Search dishes…" value={search} onChange={e => setSearch(e.target.value)} />
              {search && (
                <button type="button" aria-label="Clear search" onClick={() => setSearch('')}>
                  <X size={16} />
                </button>
              )}
            </label>
          )}
        </div>

        {message && (
          <div role="status" className="pos-notice">
            <span>{message}</span>
            <button aria-label="Dismiss message" onClick={() => setMessage('')}>
              <X size={16} />
            </button>
          </div>
        )}

        {view === 'pos' ? (
          <>
            {brands.length > 0 && (
              <div className="pos-brands" role="tablist" aria-label="Restaurant menu">
                {brands.map(brand => {
                  const inCart = lines.filter(line => lineBrand(line.id)?.id === brand.id).reduce((sum, line) => sum + line.qty, 0)
                  return (
                    <button key={brand.id} role="tab" aria-selected={activeBrand?.id === brand.id} style={brandStyle(brand)} className={'pos-brand' + (activeBrand?.id === brand.id ? ' on' : '')} onClick={() => openBrand(brand.id)}>
                      <span className="pos-brand-logo">{brand.logo ? <img src={brand.logo} alt="" /> : brand.name.slice(0, 1).toUpperCase()}</span>
                      <span className="pos-brand-name">
                        <strong>{brand.name}</strong>
                        <small>{menu.filter(item => brandIdOf(item) === brand.id).length} dishes</small>
                      </span>
                      {inCart > 0 && <span className="pos-count">{inCart}</span>}
                    </button>
                  )
                })}
              </div>
            )}
            <div className="pos-cats" role="tablist" aria-label="Menu categories">
              {categories.map(cat => {
                const Icon = categoryIcon(cat)
                const items = cat === ALL ? tabMenu.length : tabMenu.filter(item => item.category === cat).length
                return (
                  <button key={cat} role="tab" aria-selected={category === cat} className={'pos-cat' + (category === cat ? ' on' : '')} onClick={() => setCategory(cat)}>
                    <Icon size={26} strokeWidth={1.6} />
                    <strong>{cat === ALL ? 'All' : cat}</strong>
                    <small>
                      {items} {items === 1 ? 'item' : 'items'}
                    </small>
                  </button>
                )
              })}
            </div>

            <div className="pos-grid">
              {shown.map(item => {
                const stock = board.get(item.id)
                const out = stock?.status === 'out'
                const qty = qtyOf(item.id)
                const Icon = categoryIcon(item.category)
                return (
                  <article key={item.id} className={'pos-card' + (qty ? ' in-cart' : '') + (out ? ' dish-unavailable' : '')}>
                    <div className="pos-card-art">
                      {item.photo ? <img src={item.photo} alt="" loading="lazy" /> : <Icon size={44} strokeWidth={1.3} aria-hidden="true" />}
                      {stock && (
                        <span className={'dish-status-tag ' + stock.status}>
                          {out ? 'Finished' : stock.portions ? `Only ${stock.portions} left` : 'Running low'}
                        </span>
                      )}
                    </div>
                    <h3>{item.name}</h3>
                    {item.detail && <p>{item.detail}</p>}
                    <div className="pos-card-meta">
                      <strong>{money(item.price)}</strong>
                      <span>{item.category}</span>
                    </div>
                    {qty ? (
                      <div className="pos-stepper">
                        <button aria-label={'One less ' + item.name} onClick={() => quantity(item.id, -1)}>
                          <Minus size={18} />
                        </button>
                        <span aria-live="polite">{qty}</span>
                        <button aria-label={'One more ' + item.name} onClick={() => add(item)}>
                          <Plus size={18} />
                        </button>
                      </div>
                    ) : (
                      <button className="pos-add" onClick={() => add(item)} aria-disabled={out} aria-label={(out ? 'Finished: ' : 'Add ') + item.name}>
                        {out ? 'Finished' : 'Add to order'}
                      </button>
                    )}
                  </article>
                )
              })}
            </div>
            {!shown.length && (
              <div className="pos-empty">
                <Search size={30} />
                <h2>No dishes found</h2>
                <p>Try another search or category.</p>
              </div>
            )}
          </>
        ) : (
          <section className="pos-orders">
            {orders.length === 0 ? (
              <div className="pos-empty">
                <ChefHat size={36} />
                <h2>No orders yet</h2>
                <p>Orders you send to the kitchen show up here.</p>
                <button className="pos-primary" onClick={() => setView('pos')}>
                  Take an order
                </button>
              </div>
            ) : (
              orders.map(order => (
                <article className="pos-order-card" key={order.id}>
                  <div className="pos-order-top">
                    <h2>{placeOf(order)}</h2>
                    <span className={'pos-chip s-' + order.status.toLowerCase()}>{statusWord(order)}</span>
                  </div>
                  <p className="pos-order-meta">
                    #{order.id.slice(0, 6).toUpperCase()}
                    {order.priority && order.priority !== 'Normal' ? ` · ${order.priority}` : ''} ·{' '}
                    {new Date(order.created).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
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
                  {order.note && <p className="pos-order-note">{order.note}</p>}
                  <div className="pos-order-total">
                    <span>{payments.some(p => p.orderId === order.id) ? 'Paid' : order.billRequested ? 'Bill requested' : 'Unpaid'}</span>
                    <strong>{money(order.total)}</strong>
                  </div>
                  {canBill && (
                    <button type="button" className="pos-primary pos-bill" onClick={() => setBill(order)}>
                      <ReceiptText size={16} /> {payments.some(p => p.orderId === order.id) ? 'View / print receipt' : 'Pay / print bill'}
                    </button>
                  )}
                </article>
              ))
            )}
          </section>
        )}

        {view === 'pos' && active.length > 0 && (
          <div className="pos-running" aria-label="Running orders">
            {active.map(order => (
              <button key={order.id} className="pos-running-item" onClick={() => setView('orders')}>
                <span className="pos-running-badge">{order.mode === 'Dine-in' ? 'T' + Number(order.table || 0) : 'TA'}</span>
                <span className="pos-running-text">
                  <strong>{order.waiterName || placeOf(order)}</strong>
                  <small>
                    {order.lines.reduce((sum, line) => sum + line.qty, 0)} items <ArrowRight size={12} /> {statusWord(order)}
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}
      </main>

      <aside className="pos-order" aria-label="Current order">
        <div className="pos-order-head">
          <div>
            <h2>{mode === 'Dine-in' ? (table ? 'Table ' + table : 'Choose a table') : 'Takeaway'}</h2>
            <p>
              {count} {count === 1 ? 'item' : 'items'}
              {mode === 'Dine-in' ? ` · ${guests} ${guests === 1 ? 'guest' : 'guests'}` : ''}
            </p>
          </div>
          <button className="pos-order-close" aria-label="Back to menu" onClick={() => setCartOpen(false)}>
            <X size={20} />
          </button>
        </div>

        <div className="pos-seg wide">
          {(['Dine-in', 'Takeaway'] as const).map(option => (
            <button key={option} className={mode === option ? 'on' : ''} onClick={() => setMode(option)}>
              {option === 'Dine-in' ? 'Dine in' : 'Take away'}
            </button>
          ))}
        </div>

        {mode === 'Dine-in' && (
          <div className="pos-fields">
            <label>
              Table
              <select value={table} onChange={e => setTable(e.target.value)}>
                <option value="">Select a table</option>
                {tables.map(item => (
                  <option key={item.id} value={item.values.name}>
                    Table {item.values.name} ({item.values.area} · {occupiedTables.has(item.values.name) ? 'Active' : 'Free'})
                    {bookingSuffix(bookingsForTable(adminData.records.reservations, item.values.name))}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Guests
              <input type="number" min={1} max={30} inputMode="numeric" value={guests} onChange={e => setGuests(Math.max(1, Number(e.target.value) || 1))} />
            </label>
          </div>
        )}

        <div className="pos-seg wide small" aria-label="Priority">
          {(['Normal', 'Rush', 'VIP'] as const).map(p => (
            <button key={p} type="button" className={priority === p ? 'on' + (p !== 'Normal' ? ' hot' : '') : ''} onClick={() => setPriority(p)}>
              {p === 'Rush' && <Flame size={15} />}
              {p === 'VIP' && <Sparkles size={15} />}
              {p}
            </button>
          ))}
        </div>

        <div className="pos-lines">
          {!lines.length ? (
            <div className="pos-empty small">
              <ShoppingBag size={32} />
              <h3>No items yet</h3>
              <p>Tap a dish to add it to this order.</p>
            </div>
          ) : (
            lines.map(line => {
              const item = menu.find(entry => entry.id === line.id)
              const Icon = categoryIcon(item?.category || '')
              return (
                <div className="pos-line" key={line.id}>
                  <span className="pos-line-art">{item?.photo ? <img src={item.photo} alt="" /> : <Icon size={22} strokeWidth={1.5} aria-hidden="true" />}</span>
                  <div className="pos-line-body">
                    <strong>
                      {line.name}
                      {cartBrands.length > 1 && lineBrand(line.id) && <span className="pos-line-brand">{lineBrand(line.id)!.name}</span>}
                    </strong>
                    <div className="pos-line-row">
                      <span className="pos-line-price">{money(line.price)}</span>
                      <div className="pos-stepper mini">
                        <button aria-label={'Decrease ' + line.name} onClick={() => quantity(line.id, -1)}>
                          <Minus size={15} />
                        </button>
                        <span>{line.qty}</span>
                        <button aria-label={'Increase ' + line.name} onClick={() => quantity(line.id, 1)}>
                          <Plus size={15} />
                        </button>
                      </div>
                      <strong className="pos-line-total">{money(line.qty * line.price)}</strong>
                    </div>
                  </div>
                  <button className="pos-line-remove" aria-label={'Remove ' + line.name} onClick={() => setLines(lines.filter(entry => entry.id !== line.id))}>
                    <Trash2 size={17} />
                  </button>
                </div>
              )
            })
          )}
        </div>

        {cartBrands.length > 1 && <p className="pos-mixed">This order has dishes from {cartBrands.map(brand => brand.name).join(' and ')}.</p>}

        <div className="pos-note">
          <div className="pos-note-chips">
            {QUICK_NOTES.map(chip => (
              <button key={chip} type="button" onClick={() => appendQuickNote(chip)}>
                {chip}
              </button>
            ))}
          </div>
          <textarea aria-label="Kitchen note" placeholder="Note for the kitchen (optional)" maxLength={250} value={note} onChange={e => setNote(e.target.value)} />
        </div>

        <div className="pos-totals">
          <div>
            <span>Sub total</span>
            <span>{money(total)}</span>
          </div>
          <div>
            <span>Tax</span>
            <span>Added at the cashier</span>
          </div>
          <div className="grand">
            <strong>Total Amount</strong>
            <strong>{money(total)}</strong>
          </div>
        </div>

        <button className="pos-primary pos-send" disabled={!lines.length || busy} onClick={sendOrder}>
          {busy ? 'Sending…' : 'Send to kitchen'}
        </button>
      </aside>

      {/* Phones: the order panel is hidden until this bar is tapped. */}
      <button className="pos-cart-bar" onClick={() => setCartOpen(true)}>
        <span className="pos-cart-bar-count">
          <ShoppingBag size={18} /> {count} {count === 1 ? 'item' : 'items'}
        </span>
        <span>
          View order · <strong>{money(total)}</strong>
        </span>
      </button>
      <div className="pos-scrim" onClick={() => setCartOpen(false)} aria-hidden="true" />
      {bill && (
        <Billing
          order={bill}
          cashier={cashierName}
          canRefund={management}
          onClose={() => setBill(null)}
          onPaid={async () => setOrders(await refreshOrders())}
        />
      )}
    </div>
  )
}
