import {
  refreshOrders,
  advanceSharedOrder,
  toggleSharedOrderItem,
  callWaiterForItem,
  subscribeRealtime,
  playNotificationChime,
  alertDevice,
  enableDeviceAlerts,
} from './admin/service'
import { restaurantTimeZone, workspaceInHand, orderKey, type Brand, type Order, type Station } from './admin/model'
import { MAIN_STATION, assignedStations, orderTickets, ticketWord, type StationTicket } from './admin/stations'
import { brandOfItem, brandsOf } from './admin/brands'
import BrandChip from './admin/BrandChip'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Bell,
  BellRing,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Clock,
  ArrowRight,
  Search,
  RefreshCw,
  CheckCheck,
  UtensilsCrossed,
  Volume2,
  Flame,
  Sparkles,
  CheckSquare,
  Square,
} from 'lucide-react'
import { elapsedMinutes } from './admin/kitchen-orders'
import './Kitchen.css'
import './admin/StationSettings.css'

const viewKey = 'restaurant-kds-station-view'
const placeOf = (order: Order) => (order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway')
const shortId = (order: Order) => '#' + order.id.slice(0, 6).toUpperCase()
/** Time the kitchen rang the waiter for this dish ("14:05"), or '' when it was not rung. */
const calledAt = (order: Order, lineId: number) => {
  const at = order.calls?.[String(lineId)]
  return at ? new Date(at).toLocaleTimeString('en-US', { timeZone: restaurantTimeZone(), hour: '2-digit', minute: '2-digit', hour12: false }) : ''
}

/**
 * What the kitchen needs from the workspace this device last synced (every signed-in role receives it with
 * the orders): its stations, and the restaurants sharing the place (empty for a single restaurant).
 */
function savedSetup(): { stations: Station[]; brands: Brand[] } {
  try {
    const held = workspaceInHand()
    if (!held) return { stations: [], brands: [] }
    const settings = held.settings
    return { stations: settings.stations || [], brands: brandsOf(settings) }
  } catch {
    return { stations: [], brands: [] }
  }
}

/** One card on the screen: a single station's part of an order. */
type Card = {
  key: string
  order: Order
  ticket: StationTicket
  /** The same order's tickets at other stations. */
  others: StationTicket[]
  column: Order['status']
}

export default function Kitchen({ management = false, userId }: { management?: boolean; userId?: string }) {
  const [orders, setOrders] = useState<Order[]>([])
  const [setup, setSetup] = useState(savedSetup)
  const { stations, brands } = setup
  const [view, setView] = useState(() => localStorage.getItem(viewKey) || 'all')
  const [now, setNow] = useState(() => Date.now())
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [mode, setMode] = useState('All orders')
  const [priorityFilter, setPriorityFilter] = useState('All priorities')
  const [history, setHistory] = useState(false)
  /** How many finished tickets the history shows: the newest forty, more on request. */
  const [historyCount, setHistoryCount] = useState(40)
  const [loading, setLoading] = useState(true)
  const [bellEnabled, setBellEnabled] = useState(false)
  /** Finished tickets the cook opened to see the dishes again; all others show as one line. */
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const bellRef = useRef(false)
  /** Portions waiting at each station ticket, to notice new tickets and added dishes. Null until first load. */
  const seenWork = useRef<Map<string, number> | null>(null)

  async function refresh() {
    try {
      const latest = await refreshOrders()
      setOrders(latest)
      setSetup(savedSetup())
      setError('')
    } catch {
      setError('Orders could not be read. Saved data has not been changed.')
    } finally {
      setLoading(false)
      setNow(Date.now())
    }
  }

  useEffect(() => {
    const initial = window.setTimeout(refresh, 0)
    const interval = window.setInterval(refresh, 2500)
    const unsub = subscribeRealtime(() => {
      void refresh()
    })
    const storage = (event: StorageEvent) => {
      if (event.key === orderKey || event.key === null) void refresh()
    }
    window.addEventListener('storage', storage)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(initial)
      clearInterval(interval)
      unsub()
      window.removeEventListener('storage', storage)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  // A kitchen login placed on stations sees only those; owner, manager and a login on no station see all.
  const assigned = management ? null : assignedStations(stations, userId)
  const choices = assigned ? stations.filter(station => assigned.includes(station.id)) : stations
  const activeView = choices.some(station => station.id === view) ? view : 'all'
  const viewStation = choices.find(station => station.id === activeView)
  // Dishes without a station show on every screen, so nothing is ever missed.
  const visible = (stationId: string) =>
    stationId === MAIN_STATION || (activeView === 'all' ? !assigned || assigned.includes(stationId) : stationId === activeView)

  function chooseView(next: string) {
    setView(next)
    localStorage.setItem(viewKey, next)
  }

  const cards: Card[] = orders.flatMap(order => {
    const tickets = orderTickets(order)
    return tickets
      .filter(ticket => visible(ticket.id) && ticket.lines.length > 0)
      .map(ticket => ({
        key: order.id + ':' + ticket.id,
        order,
        ticket,
        others: tickets.filter(other => other.id !== ticket.id && other.lines.length > 0),
        column: order.status === 'Completed' ? ('Completed' as const) : ticket.status,
      }))
  })

  // Unfinished work per station ticket: key, status, portions, whether this screen shows it, and a label.
  const work = orders
    .flatMap(order =>
      order.status === 'Completed'
        ? []
        : orderTickets(order)
            .filter(ticket => ticket.status !== 'Ready')
            .map(ticket =>
              [
                order.id + ':' + ticket.id,
                ticket.status,
                ticket.lines.reduce((sum, line) => sum + line.qty, 0),
                visible(ticket.id) ? 1 : 0,
                `${placeOf(order)} ${shortId(order)}`,
                ticket.lines.map(line => `${line.qty}× ${line.name}`).join(', '),
              ].join('\t')
            )
    )
    .join('\n')

  // Ring, buzz and notify when this screen gets a new ticket or more dishes on a running one.
  useEffect(() => {
    if (loading) return
    const next = new Map<string, number>()
    const fresh: { title: string; body: string }[] = []
    for (const row of work ? work.split('\n') : []) {
      const [key, status, portions, shown, place, dishes] = row.split('\t')
      next.set(key, Number(portions))
      if (!seenWork.current || shown !== '1') continue
      const before = seenWork.current.get(key)
      if (before === undefined && status === 'New') fresh.push({ title: `New order · ${place}`, body: dishes })
      else if (before === undefined || Number(portions) > before) fresh.push({ title: `More items · ${place}`, body: dishes })
    }
    seenWork.current = next
    if (!fresh.length) return
    if (bellRef.current) playNotificationChime('new')
    alertDevice(fresh.length === 1 ? fresh[0].title : `${fresh.length} new kitchen tickets`, fresh.map(item => item.body).join(' | '), 'kds-new')
  }, [work, loading])

  async function advance(card: Card) {
    const { order, ticket } = card
    try {
      const latest = await advanceSharedOrder(order, ticket)
      setOrders(latest)
      setError('')
      const label = `${shortId(order)} (${placeOf(order)})`
      if (ticket.status === 'New') {
        setNotice(`Started cooking ${label}${card.others.length ? ' · ' + ticket.name : ''}.`)
      } else {
        const updated = latest.find(item => item.id === order.id)
        const waiting = updated ? orderTickets(updated).filter(item => item.status !== 'Ready').map(item => item.name) : []
        setNotice(
          !waiting.length
            ? `Order ${label} marked READY! Waiter alerted.`
            : ticket.serveNow
            ? `${ticket.name} ready for ${label}. Waiter alerted to serve it now.`
            : `${ticket.name} ready for ${label}. Waiting for ${waiting.join(', ')} before the waiter is called.`
        )
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update order.')
    }
  }

  async function toggleItem(orderId: string, lineId: number) {
    try {
      setOrders(await toggleSharedOrderItem(orderId, lineId))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not toggle dish status.')
    }
  }

  function toggleExpanded(key: string) {
    setExpanded(current => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  /** Rings the waiter for one finished dish; the server also ticks the dish as done. */
  async function ringWaiter(order: Order, lineId: number, name: string) {
    try {
      setOrders(await callWaiterForItem(order.id, lineId))
      setError('')
      setNotice(`Waiter called for ${name} · ${placeOf(order)} ${shortId(order)}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The waiter could not be called.')
    }
  }

  function enableKitchenBell() {
    bellRef.current = true
    setBellEnabled(true)
    playNotificationChime('new')
    void enableDeviceAlerts()
  }

  const hasPriority = (card: Card) =>
    card.order.priority === 'Rush' || card.order.priority === 'VIP' || card.ticket.lines.some(l => l.priority)

  const filtered = cards
    .filter(
      card =>
        (mode === 'All orders' || card.order.mode === mode) &&
        (priorityFilter === 'All priorities' || (priorityFilter === 'Rush & VIP' && hasPriority(card))) &&
        (
          card.order.id +
          ' ' +
          card.order.table +
          ' ' +
          (card.order.waiterName || '') +
          ' ' +
          card.ticket.name +
          ' ' +
          card.ticket.lines.map(line => line.name).join(' ')
        )
          .toLowerCase()
          .includes(search.toLowerCase())
    )
    .sort((a, b) => {
      // Rush/VIP first within same status, then oldest first
      const prioScore = (p?: string) => (p === 'VIP' ? 2 : p === 'Rush' ? 1 : 0)
      if (prioScore(b.order.priority) !== prioScore(a.order.priority)) {
        return prioScore(b.order.priority) - prioScore(a.order.priority)
      }
      const itemFirst = (card: Card) => (card.ticket.lines.some(l => l.priority) ? 1 : 0)
      if (itemFirst(b) !== itemFirst(a)) return itemFirst(b) - itemFirst(a)
      return Date.parse(a.order.created) - Date.parse(b.order.created)
    })

  const active = cards.filter(card => card.column !== 'Completed')
  const columns: Order['status'][] = history ? ['Completed'] : ['New', 'Preparing', 'Ready']
  const screenName = viewStation
    ? viewStation.name + ' station'
    : assigned
    ? choices.map(station => station.name).join(' + ')
    : stations.length
    ? 'All stations'
    : ''

  return (
    <div className="kitchen-display">
      <header className="kitchen-header">
        <div className="kitchen-brand">
          <ChefHat size={31} />
          <div>
            <h1>Kitchen Display</h1>
            <p>{screenName ? screenName + ' · ' : ''}Live order queue</p>
          </div>
        </div>
        <div className="kitchen-clock">
          <Clock size={16} />
          {new Date(now).toLocaleTimeString('en-US', {
            timeZone: restaurantTimeZone(),
            hour: '2-digit',
            minute: '2-digit',
            timeZoneName: 'short',
          })}
        </div>
        {management && <Link to="/admin">← Admin</Link>}
      </header>
      <main className="kitchen-main">
        <section className="kitchen-heading">
          <div>
            <p>Service in progress</p>
            <h2>{history ? 'Completed orders' : 'Live kitchen queue'}</h2>
          </div>
          <div className="kitchen-counters">
            <span>
              <strong>{active.filter(card => card.column === 'New').length}</strong>new KOT
            </span>
            <span>
              <strong>{active.filter(card => card.column === 'Preparing').length}</strong>cooking
            </span>
            <span>
              <strong>{active.length}</strong>active
            </span>
            <span>
              <strong>
                {active.filter(card => card.column !== 'Ready' && elapsedMinutes(card.order.created, now) >= 20).length}
              </strong>
              over 20 min
            </span>
          </div>
        </section>

        <div className="kitchen-toolbar">
          <label>
            <Search size={17} />
            <input
              aria-label="Search kitchen orders"
              placeholder="Search order, table, waiter or dish…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </label>
          {choices.length > 1 ? (
            <select aria-label="Kitchen station" value={activeView} onChange={e => chooseView(e.target.value)}>
              <option value="all">{assigned ? 'My stations' : 'All stations'}</option>
              {choices.map(station => (
                <option key={station.id} value={station.id}>
                  {station.name}
                </option>
              ))}
            </select>
          ) : choices.length === 1 && assigned ? (
            <span className="station-badge">
              <ChefHat size={14} /> {choices[0].name} station
            </span>
          ) : choices.length === 1 ? (
            <select aria-label="Kitchen station" value={activeView} onChange={e => chooseView(e.target.value)}>
              <option value="all">All stations</option>
              <option value={choices[0].id}>{choices[0].name}</option>
            </select>
          ) : null}
          <select aria-label="Order type" value={mode} onChange={e => setMode(e.target.value)}>
            {['All orders', 'Dine-in', 'Takeaway'].map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <select
            aria-label="Priority filter"
            value={priorityFilter}
            onChange={e => setPriorityFilter(e.target.value)}
          >
            {['All priorities', 'Rush & VIP'].map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <button type="button" onClick={enableKitchenBell} disabled={bellEnabled}>
            <Volume2 size={16} />
            {bellEnabled ? 'Bell & Alerts On' : 'Enable Bell & Alerts'}
          </button>
          <button type="button" onClick={() => setHistory(!history)}>
            <CheckCheck size={16} />
            {history ? 'Live kitchen' : 'Completed history'}
          </button>
          <button type="button" onClick={refresh} aria-label="Refresh kitchen orders">
            <RefreshCw size={16} />
          </button>
        </div>

        {error && (
          <div className="kitchen-error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="kitchen-notice" role="status">
            <span>{notice}</span>
            <button onClick={() => setNotice('')} aria-label="Dismiss update">
              ×
            </button>
          </div>
        )}

        {loading ? (
          <p role="status">Loading orders…</p>
        ) : (
          <div className={'kitchen-columns ' + (history ? 'history' : '')}>
            {columns.map(status => {
              const every = filtered.filter(card => card.column === status)
              // History: the newest first and only a screenful, so a whole day of finished tickets is never drawn at once.
              const tickets = history ? every.slice(-historyCount).reverse() : every
              return (
                <section className={'kitchen-column state-' + status.toLowerCase()} key={status}>
                  <div className="column-heading">
                    <h2>
                      {status === 'New'
                        ? 'New orders (KOT)'
                        : status === 'Ready'
                        ? 'Ready to serve'
                        : status === 'Preparing'
                        ? 'Preparing (On Stove)'
                        : status}
                    </h2>
                    <span>{every.length}</span>
                  </div>
                  <p className="column-description">
                    {status === 'New'
                      ? 'Just arrived from Waiter Tablet / POS · Click Start preparing'
                      : status === 'Preparing'
                      ? 'Tap dishes to check off as plated · Click Mark ready when done'
                      : status === 'Ready'
                      ? stations.length
                        ? 'Done here · Waiter is called when the whole order is ready'
                        : 'Waiter alerted · Waiting for pickup to table'
                      : 'Served & completed kitchen tickets'}
                  </p>
                  <div className="kitchen-tickets">
                    {tickets.map(card => {
                      const { order, ticket, others } = card
                      const minutes = elapsedMinutes(order.created, now)
                      const overdue = minutes >= 20 && (status === 'New' || status === 'Preparing')
                      const readySet = new Set(order.readyItems || [])
                      const priorityLines = ticket.lines.filter(l => l.priority).length
                      const urgentOrder = order.priority === 'Rush' || order.priority === 'VIP'
                      const waiting = others.filter(other => other.status !== 'Ready').map(other => other.name)
                      // Name the station on the card when the restaurant has stations or the order is split.
                      const stationLabel =
                        ticket.id !== MAIN_STATION ? ticket.name : stations.length || others.length ? 'Other items' : ''
                      // Finished tickets fold into one line, so the screen stays about what still needs cooking.
                      const done = status === 'Ready' || status === 'Completed'
                      if (done && !expanded.has(card.key)) {
                        const called = ticket.lines.some(line => calledAt(order, line.id))
                        return (
                          <button
                            type="button"
                            className={'kitchen-ticket kitchen-ticket-done' + (status === 'Completed' ? ' is-served' : '')}
                            key={card.key}
                            aria-expanded={false}
                            aria-label={`${placeOf(order)} ${shortId(order)}: show details`}
                            onClick={() => toggleExpanded(card.key)}
                          >
                            <CheckCheck size={18} className="done-icon" />
                            <span className="done-main">
                              <strong>
                                {placeOf(order)}
                                {stationLabel ? ' · ' + stationLabel : ''}
                              </strong>
                              <small>
                                {shortId(order)} · {ticket.lines.reduce((sum, line) => sum + line.qty, 0)} items
                                {order.waiterName ? ' · ' + order.waiterName : ''}
                              </small>
                            </span>
                            <span className="done-status">
                              {status === 'Completed'
                                ? 'Served'
                                : ticket.pickedUpAt
                                ? 'Picked up'
                                : waiting.length && !ticket.serveNow
                                ? 'Waiting for ' + waiting.join(', ')
                                : 'Awaiting pickup'}
                              {called && status !== 'Completed' && <BellRing size={13} />}
                            </span>
                            <ChevronDown size={16} className="done-chevron" />
                          </button>
                        )
                      }
                      return (
                        <article
                          className={'kitchen-ticket ' + (overdue ? 'overdue ' : '') + (hasPriority(card) ? 'priority-ticket' : '')}
                          key={card.key}
                        >
                          <div className="kitchen-ticket-top">
                            <span>
                              {shortId(order)}
                              {order.waiterName ? ` · Waiter: ${order.waiterName}` : ''}
                            </span>
                            {done && (
                              <button type="button" className="done-collapse" onClick={() => toggleExpanded(card.key)}>
                                <ChevronUp size={14} /> Hide details
                              </button>
                            )}
                            {status !== 'Completed' && (
                              <span className="ticket-age">
                                <Clock size={13} />
                                {minutes} min{overdue ? ' · delayed' : ''}
                              </span>
                            )}
                          </div>
                          <div className="ticket-title-row">
                            <h3>{placeOf(order)}</h3>
                            {stationLabel && <span className="station-chip own">{stationLabel}</span>}
                            {order.priority && order.priority !== 'Normal' && (
                              <span className={'priority-badge priority-' + order.priority.toLowerCase()}>
                                {order.priority === 'Rush' ? <Flame size={12} /> : <Sparkles size={12} />}
                                {order.priority}
                              </span>
                            )}
                            {priorityLines > 0 && status !== 'Completed' && (
                              <span className="priority-badge priority-rush">
                                <Flame size={12} />
                                {priorityLines} cook first
                              </span>
                            )}
                          </div>
                          <p className="ticket-type">
                            {order.mode}
                            {order.guests ? ` · ${order.guests} guests` : ''} ·{' '}
                            {ticket.lines.reduce((sum, line) => sum + line.qty, 0)} items
                            {others.length ? ` here (${order.lines.reduce((sum, line) => sum + line.qty, 0)} in order)` : ''} · Placed{' '}
                            {new Date(order.created).toLocaleString('en-US', {
                              timeZone: restaurantTimeZone(),
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                          <ul className="kds-item-list">
                            {[...ticket.lines].sort((a, b) => Number(Boolean(b.priority)) - Number(Boolean(a.priority))).map(line => {
                              const isChecked =
                                status === 'Ready' || status === 'Completed' || readySet.has(line.id)
                              return (
                                <li
                                  key={line.id}
                                  className={
                                    (isChecked ? 'kds-item-checked ' : '') +
                                    (status === 'Preparing' ? 'kds-item-interactive ' : '') +
                                    (line.priority ? 'kds-line-priority' : '')
                                  }
                                  onClick={() => {
                                    if (status === 'Preparing') void toggleItem(order.id, line.id)
                                  }}
                                >
                                  {status === 'Preparing' && (
                                    <span className="kds-checkbox" aria-hidden="true">
                                      {isChecked ? <CheckSquare size={16} /> : <Square size={16} />}
                                    </span>
                                  )}
                                  <b>{line.qty}×</b>
                                  <span>
                                    {line.priority && (
                                      <span className="line-first-tag">
                                        <Flame size={12} /> Cook first
                                      </span>
                                    )}
                                    {line.name}
                                    {/* Whose plate and packaging it is, when restaurants share the kitchen. */}
                                    {brands.length > 0 && <BrandChip brand={brandOfItem(brands, { brand: line.brand })!} />}
                                    {line.modifier && <em className="kds-line-mod">{line.modifier}</em>}
                                  </span>
                                  {/* Bell: tell the waiter to take this dish now, without waiting for the rest. */}
                                  {status === 'Preparing' && (isChecked || line.priority || urgentOrder) && (
                                    <button
                                      type="button"
                                      className={
                                        'kds-bell' +
                                        (calledAt(order, line.id) ? ' kds-bell-called' : line.priority || urgentOrder ? ' kds-bell-urgent' : '')
                                      }
                                      title={calledAt(order, line.id) ? 'Waiter called. Tap to ring again.' : 'Ring the waiter to take this dish now'}
                                      aria-label={(calledAt(order, line.id) ? 'Ring the waiter again for ' : 'Ring the waiter for ') + line.name}
                                      onClick={event => {
                                        event.stopPropagation()
                                        void ringWaiter(order, line.id, line.name)
                                      }}
                                    >
                                      {calledAt(order, line.id) ? <BellRing size={16} /> : <Bell size={16} />}
                                      <span>{calledAt(order, line.id) ? 'Called ' + calledAt(order, line.id) : 'Call waiter'}</span>
                                    </button>
                                  )}
                                  {status === 'Ready' && calledAt(order, line.id) && (
                                    <span className="kds-called-tag">
                                      <BellRing size={12} /> Called {calledAt(order, line.id)}
                                    </span>
                                  )}
                                </li>
                              )
                            })}
                          </ul>
                          {others.length > 0 && status !== 'Completed' && (
                            <div className="station-progress" aria-label="Other stations on this order">
                              <small>Also on this order:</small>
                              {others.map(other => (
                                <span key={other.id} className={'station-chip s-' + other.status.toLowerCase()}>
                                  {other.name} · {ticketWord(other)}
                                </span>
                              ))}
                            </div>
                          )}
                          {order.note && (
                            <div className="kitchen-note">
                              <strong>Kitchen note</strong>
                              <p>{order.note}</p>
                            </div>
                          )}
                          {status === 'New' || status === 'Preparing' ? (
                            <button
                              className="ticket-action"
                              disabled={Boolean(error)}
                              onClick={() => void advance(card)}
                            >
                              {status === 'New'
                                ? 'Start preparing'
                                : others.length
                                ? `Mark ${ticket.id === MAIN_STATION ? 'these' : ticket.name} ready`
                                : 'Mark ready (Alert Waiter & Cashier)'}
                              <ArrowRight size={17} />
                            </button>
                          ) : (
                            <div className="ticket-complete">
                              <CheckCheck size={16} />
                              {status === 'Completed'
                                ? `Served${order.servedAt ? ' at ' + new Date(order.servedAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : ''}`
                                : ticket.pickedUpAt
                                ? 'Picked up by waiter'
                                : !waiting.length
                                ? 'Waiter notified - awaiting pickup'
                                : ticket.serveNow
                                ? 'Waiter notified - serve now'
                                : `Done here - waiting for ${waiting.join(', ')}`}
                            </div>
                          )}
                        </article>
                      )
                    })}
                    {history && every.length > tickets.length && (
                      <button type="button" className="kitchen-more" onClick={() => setHistoryCount(historyCount + 40)}>
                        Show 40 older ({every.length - tickets.length} more)
                      </button>
                    )}
                    {!tickets.length && (
                      <div className="kitchen-empty">
                        <UtensilsCrossed size={27} />
                        <h3>{search || mode !== 'All orders' ? 'No matching orders' : 'All clear here'}</h3>
                        <p>
                          {status === 'New'
                            ? 'New Waiter Tablet & POS orders will appear automatically.'
                            : 'Orders appear here as service progresses.'}
                        </p>
                      </div>
                    )}
                  </div>
                </section>
              )
            })}
          </div>
        )}
        <footer className="kitchen-footer">
          <span>Rush/VIP prioritized · Oldest orders first · Delay alert after 20 minutes</span>
          <span>Updates live</span>
        </footer>
      </main>
    </div>
  )
}
