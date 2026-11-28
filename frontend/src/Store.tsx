import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  BarChart3,
  Archive,
  Camera,
  Check,
  ClipboardCheck,
  Download,
  History,
  ImagePlus,
  LayoutGrid,
  MoreHorizontal,
  MessageCircle,
  PackageMinus,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react'
import { subscribeRealtime } from './admin/service'
import {
  CATEGORIES,
  DEPARTMENTS,
  UNITS,
  dateTime,
  downloadCsv,
  moneyFormatter,
  photoUrl,
  priceChange,
  qtyText,
  stockLevel,
  storeApi,
  today,
  uploadPhoto,
  whatsappLink,
  showNumber,
  type StoreData,
  type StoreItem,
  type StoreRequest,
} from './store/api'
import './Store.css'

export type Tab = 'dashboard' | 'stock' | 'receive' | 'issue' | 'adjust' | 'approvals' | 'ledger' | 'reports' | 'settings'
type Money = (cents: number) => string

const newId = () => crypto.randomUUID()

export default function Store({ embedded = false, initialTab = 'dashboard' }: { embedded?: boolean; initialTab?: Tab }) {
  const [data, setData] = useState<StoreData | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<Tab>(initialTab)
  const [moreOpen, setMoreOpen] = useState(false)

  const [version, setVersion] = useState(0)
  const load = useCallback(() => setVersion(v => v + 1), [])

  useEffect(() => {
    let alive = true
    storeApi<StoreData>('bootstrap')
      .then(next => {
        if (!alive) return
        setData(next)
        setError('')
      })
      .catch(problem => {
        if (alive) setError(problem instanceof Error ? problem.message : 'Could not open the store.')
      })
    return () => {
      alive = false
    }
  }, [version])

  useEffect(() => {
    const unsubscribe = subscribeRealtime(event => {
      if (event.type.startsWith('store:')) load()
    })
    const timer = window.setInterval(load, 30000)
    return () => {
      unsubscribe()
      clearInterval(timer)
    }
  }, [load])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  const money = useMemo(() => moneyFormatter(data?.settings.currency || 'PKR'), [data?.settings.currency])
  const done = (message: string, nextTab?: Tab) => {
    setNotice(message)
    if (nextTab) setTab(nextTab)
    load()
  }

  if (!data) {
    return (
      <div className={'store-shell' + (embedded ? ' embedded' : '')}>
        <div className="store-empty">{error || 'Opening store…'}</div>
        {error && (
          <button className="store-btn" onClick={load}>
            <RefreshCw size={14} /> Try again
          </button>
        )}
      </div>
    )
  }

  const active = data.items.filter(item => !item.archived)
  const pending = data.requests.filter(request => request.status === 'pending')
  const low = active.filter(item => stockLevel(item) !== 'ok')
  const tabs: { id: Tab; label: string; icon: typeof Warehouse; badge?: number; warn?: boolean }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
    { id: 'stock', label: 'Stock', icon: Warehouse, badge: low.length || undefined, warn: low.length > 0 },
    { id: 'receive', label: 'Stock in', icon: PackagePlus },
    { id: 'issue', label: 'Give to kitchen', icon: PackageMinus },
    { id: 'adjust', label: 'Waste / Count', icon: ClipboardCheck },
    { id: 'approvals', label: data.permissions.approve ? 'Approvals' : 'My requests', icon: ShieldCheck, badge: pending.length || undefined, warn: pending.length > 0 },
  ]
  // Less used sections live under "More" so the main row stays simple.
  const moreTabs: { id: Tab; label: string; icon: typeof Warehouse }[] = [
    { id: 'ledger', label: 'Full history (ledger)', icon: History },
    { id: 'reports', label: 'Usage report', icon: BarChart3 },
    ...(data.permissions.settings ? [{ id: 'settings' as Tab, label: 'Settings', icon: Settings2 }] : []),
  ]
  const inMore = moreTabs.some(item => item.id === tab)

  return (
    <div className={'store-shell' + (embedded ? ' embedded' : '')}>
      <header className="store-head">
        <div>
          <p className="store-eyebrow">Store · Inventory</p>
          <h1>Store</h1>
          <p className="store-sub">Know what you have, what came in, what the kitchen took, and what to buy next.</p>
        </div>
        <button className="store-btn ghost" onClick={load} title="Refresh">
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      <nav className="store-tabs" aria-label="Store sections">
        {tabs.map(item => {
          const Icon = item.icon
          return (
            <button key={item.id} className={tab === item.id ? 'active' : ''} aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)}>
              <Icon size={15} />
              <span>{item.label}</span>
              {item.badge ? <b className={item.warn ? 'warn' : ''}>{item.badge}</b> : null}
            </button>
          )
        })}
        <div className="store-more">
          <button className={inMore ? 'active' : ''} aria-expanded={moreOpen} onClick={() => setMoreOpen(open => !open)}>
            <MoreHorizontal size={15} />
            <span>{inMore ? moreTabs.find(item => item.id === tab)?.label : 'More'}</span>
          </button>
          {moreOpen && (
            <div className="store-more-menu" role="menu">
              {moreTabs.map(item => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    role="menuitem"
                    onClick={() => {
                      setTab(item.id)
                      setMoreOpen(false)
                    }}
                  >
                    <Icon size={15} /> {item.label}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </nav>

      {error && (
        <div className="store-alert" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="store-notice" role="status">
          <Check size={15} /> {notice}
        </div>
      )}

      {tab === 'dashboard' && <Dashboard data={data} money={money} go={setTab} />}
      {tab === 'stock' && <StockList data={data} money={money} onSaved={done} />}
      {tab === 'receive' && <ReceiveForm data={data} money={money} onDone={done} reload={load} />}
      {tab === 'issue' && <IssueForm items={active} onDone={done} />}
      {tab === 'adjust' && <AdjustForm items={active} onDone={done} reload={load} />}
      {tab === 'approvals' && <Approvals data={data} money={money} onDone={done} />}
      {tab === 'ledger' && <Ledger data={data} />}
      {tab === 'reports' && <UsageReport data={data} money={money} />}
      {tab === 'settings' && <StoreSettings data={data} onDone={done} />}
    </div>
  )
}

// ---------------------------------------------------------------- dashboard

function Dashboard({ data, money, go }: { data: StoreData; money: Money; go: (tab: Tab) => void }) {
  const active = data.items.filter(item => !item.archived)
  const value = active.reduce((sum, item) => sum + Math.round(item.quantity * item.lastCostCents), 0)
  const pending = data.requests.filter(request => request.status === 'pending')
  const low = active.filter(item => stockLevel(item) !== 'ok').sort((a, b) => a.quantity / (a.minLevel || 1) - b.quantity / (b.minLevel || 1))
  const monthStart = today().slice(0, 8) + '01'
  const received = data.requests
    .filter(request => request.kind === 'receive' && request.status === 'approved' && (request.reviewedAt || '') >= monthStart)
    .reduce((sum, request) => sum + request.totalCents, 0)
  const soon = today(7)
  const expiring = data.requests
    .filter(request => request.kind === 'receive' && request.status === 'approved')
    .flatMap(request => request.lines.filter(line => line.expiry && line.expiry <= soon).map(line => ({ ...line, invoice: request.invoiceNo })))
    .filter(line => (active.find(item => item.id === line.itemId)?.quantity || 0) > 0)
    .slice(0, 8)

  return (
    <div className="store-grid">
      <div className="store-kpis">
        <Kpi label="Stock value (last cost)" value={money(value)} />
        <Kpi label="Active items" value={String(active.length)} />
        <Kpi label="Low / out of stock" value={String(low.length)} warn={low.length > 0} onClick={() => go('stock')} />
        <Kpi label="Waiting for approval" value={String(pending.length)} warn={pending.length > 0} onClick={() => go('approvals')} />
        <Kpi label="Received this month" value={money(received)} />
      </div>

      <section className="store-card">
        <div className="store-card-head">
          <h2>Reorder list</h2>
          {low.length > 0 && (
            <button
              className="store-btn ghost small"
              onClick={() =>
                downloadCsv('reorder-list-' + today() + '.csv', [
                  ['Item', 'Category', 'On hand', 'Minimum', 'Suggested order', 'Unit', 'Last cost'],
                  ...low.map(item => [item.name, item.category, item.quantity, item.minLevel, Math.max(item.minLevel * 2 - item.quantity, 0), item.unit, item.lastCostCents / 100]),
                ])
              }
            >
              <Download size={13} /> Export
            </button>
          )}
        </div>
        {low.length === 0 ? (
          <p className="store-muted">All items are above their minimum level.</p>
        ) : (
          <ul className="store-list">
            {low.slice(0, 10).map(item => (
              <li key={item.id}>
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.category}</small>
                </span>
                <span className={'level ' + stockLevel(item)}>
                  {qtyText(item.quantity)} / {qtyText(item.minLevel)} {item.unit}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="store-card">
        <div className="store-card-head">
          <h2>Pending approvals</h2>
        </div>
        {pending.length === 0 ? (
          <p className="store-muted">Nothing is waiting.</p>
        ) : (
          <ul className="store-list">
            {pending.slice(0, 8).map(request => (
              <li key={request.id} onClick={() => go('approvals')} className="clickable">
                <span>
                  <strong>{requestTitle(request)}</strong>
                  <small>
                    {request.submittedBy.name} · {dateTime(request.submittedAt)}
                  </small>
                </span>
                {request.kind !== 'count' && <span>{money(request.totalCents)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="store-card">
        <div className="store-card-head">
          <h2>Expiring within 7 days</h2>
        </div>
        {expiring.length === 0 ? (
          <p className="store-muted">No deliveries with an expiry date in the next 7 days.</p>
        ) : (
          <ul className="store-list">
            {expiring.map((line, index) => (
              <li key={line.itemId + index}>
                <span>
                  <strong>{line.itemName}</strong>
                  <small>Invoice {line.invoice}</small>
                </span>
                <span className={'level ' + (line.expiry! < today() ? 'out' : 'low')}>{line.expiry}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="store-card">
        <div className="store-card-head">
          <h2>Latest activity</h2>
        </div>
        {data.movements.length === 0 ? (
          <p className="store-muted">No stock movements yet.</p>
        ) : (
          <ul className="store-list">
            {data.movements.slice(0, 8).map(move => (
              <li key={move.id}>
                <span>
                  <strong>{move.itemName}</strong>
                  <small>
                    {moveLabel(move.type)}
                    {move.department ? ' → ' + move.department : ''} · {move.actorName} · {dateTime(move.at)}
                  </small>
                </span>
                <span className={move.qty >= 0 ? 'plus' : 'minus'}>
                  {move.qty >= 0 ? '+' : ''}
                  {qtyText(move.qty)} {move.unit}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function Kpi({ label, value, warn, onClick }: { label: string; value: string; warn?: boolean; onClick?: () => void }) {
  const content = (
    <>
      <span>{label}</span>
      <strong>{value}</strong>
    </>
  )
  return onClick ? (
    <button className={'store-kpi' + (warn ? ' warn' : '')} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="store-kpi">{content}</div>
  )
}

const moveLabel = (type: string) => ({ receive: 'Received', issue: 'Issued', waste: 'Wasted', count: 'Count correction' })[type] || type
const requestTitle = (request: StoreRequest) =>
  request.kind === 'receive'
    ? `Invoice ${request.invoiceNo} · ${request.supplier}`
    : request.kind === 'waste'
    ? `Wastage · ${request.lines.length} item${request.lines.length === 1 ? '' : 's'}`
    : `Stock count · ${request.lines.length} item${request.lines.length === 1 ? '' : 's'}`

// ---------------------------------------------------------------- stock list

function StockList({ data, money, onSaved }: { data: StoreData; money: Money; onSaved: (message: string) => void }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All')
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<StoreItem | null>(null)
  const [level, setLevel] = useState<'all' | 'low' | 'out' | 'ok'>('all')
  const [card, setCard] = useState<StoreItem | null>(null)
  const [details, setDetails] = useState(false)
  const usage = useUsage(30, data.movements)
  const categories = ['All', ...new Set(data.items.map(item => item.category))]
  const rows = data.items.filter(
    item =>
      item.archived === showArchived &&
      (category === 'All' || item.category === category) &&
      (level === 'all' || stockLevel(item) === level) &&
      (item.name + ' ' + item.sku).toLowerCase().includes(query.trim().toLowerCase())
  )
  const activeItems = data.items.filter(item => !item.archived)
  const byCategory = [...new Set(activeItems.map(item => item.category))]
    .map(name => {
      const items = activeItems.filter(item => item.category === name)
      return { name, count: items.length, value: items.reduce((sum, item) => sum + Math.round(item.quantity * item.lastCostCents), 0), low: items.filter(item => stockLevel(item) !== 'ok').length }
    })
    .sort((a, b) => b.value - a.value)
  const counts = { all: activeItems.length, low: activeItems.filter(i => stockLevel(i) === 'low').length, out: activeItems.filter(i => stockLevel(i) === 'out').length, ok: activeItems.filter(i => stockLevel(i) === 'ok').length }

  return (
    <section className="store-card wide">
      {details && byCategory.length > 0 && (
        <div className="inv-categories">
          {byCategory.map(entry => (
            <button key={entry.name} className={'inv-cat' + (category === entry.name ? ' active' : '')} onClick={() => setCategory(category === entry.name ? 'All' : entry.name)}>
              <strong>{entry.name}</strong>
              <span>
                {entry.count} items · {money(entry.value)}
              </span>
              {entry.low > 0 && <b>{entry.low} low</b>}
            </button>
          ))}
        </div>
      )}
      <div className="store-segment inv-levels">
        {(
          [
            ['all', 'All items'],
            ['out', 'Finished'],
            ['low', 'Running low'],
            ['ok', 'Enough'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={level === id ? 'active' : ''} onClick={() => setLevel(id)}>
            {label} ({counts[id]})
          </button>
        ))}
      </div>
      <div className="store-toolbar">
        <label className="store-search">
          <Search size={14} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search item or code" aria-label="Search items" />
        </label>
        <select value={category} onChange={e => setCategory(e.target.value)} aria-label="Category">
          {categories.map(name => (
            <option key={name} value={name}>
              {name === 'All' ? 'All categories' : name}
            </option>
          ))}
        </select>
        <label className="store-check">
          <input type="checkbox" checked={details} onChange={e => setDetails(e.target.checked)} /> More details (cost, value)
        </label>
        {details && (
          <label className="store-check">
            <input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} /> Archived
          </label>
        )}
        <span className="spacer" />
        <button
          className="store-btn ghost"
          onClick={() =>
            downloadCsv('inventory-' + today() + '.csv', [
              ['Item', 'Code', 'Category', 'On hand', 'Unit', 'Minimum', 'Last cost', 'Value', 'Used last 30 days', 'Days of stock left'],
              ...rows.map(item => {
                const cover = daysOfCover(item, usage.get(item.id) || 0, 30)
                return [item.name, item.sku, item.category, item.quantity, item.unit, item.minLevel, item.lastCostCents / 100, Math.round(item.quantity * item.lastCostCents) / 100, usage.get(item.id) || 0, cover === null ? '' : cover]
              }),
            ])
          }
        >
          <Download size={14} /> CSV
        </button>
      </div>

      {editing && (
        <ItemForm
          item={editing}
          categories={categoryList(data.items)}
          onClose={() => setEditing(null)}
          onSaved={message => {
            setEditing(null)
            onSaved(message)
          }}
        />
      )}

      {rows.length === 0 ? (
        <p className="store-muted pad">{data.items.length === 0 ? 'No items yet. New items are added in “Stock in” when goods arrive (choose “+ Add new item”).' : 'No items match.'}</p>
      ) : (
        <div className="store-table-wrap">
          <table className="store-table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">In store now</th>
                <th>Status</th>
                <th className="num">Will last about</th>
                {details && (
                  <>
                    <th>Category</th>
                    <th className="num" title="When stock goes to or below this, it shows as running low">Alert below</th>
                    <th className="num">Used (30 days)</th>
                    <th className="num">Last price</th>
                    <th className="num">Value</th>
                  </>
                )}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(item => {
                const level = stockLevel(item)
                const used = usage.get(item.id) || 0
                const cover = daysOfCover(item, used, 30)
                return (
                  <tr key={item.id}>
                    <td>
                      <button className="link-btn" onClick={() => setCard(item)} title="Open stock card">
                        <strong>{item.name}</strong>
                      </button>
                      {item.sku && <small> · {item.sku}</small>}
                    </td>
                    <td className="num">
                      <span className={'level big ' + level}>
                        {qtyText(item.quantity)} {item.unit}
                      </span>
                    </td>
                    <td>
                      <span className={'stock-badge ' + level}>{level === 'out' ? 'Finished — buy now' : level === 'low' ? 'Running low — buy soon' : 'Enough'}</span>
                    </td>
                    <td className={'num ' + (cover !== null && cover <= 3 ? 'minus' : '')}>{cover === null ? '—' : cover < 1 ? 'less than a day' : `${cover} days`}</td>
                    {details && (
                      <>
                        <td>{item.category}</td>
                        <td className="num">
                          {qtyText(item.minLevel)} {item.unit}
                        </td>
                        <td className="num">{used ? `${qtyText(used)} ${item.unit}` : '—'}</td>
                        <td className="num">{item.lastCostCents ? money(item.lastCostCents) + ' / ' + item.unit : '—'}</td>
                        <td className="num">{money(Math.round(item.quantity * item.lastCostCents))}</td>
                      </>
                    )}
                    <td className="actions">
                      <button className="icon-btn" title="Stock card" aria-label={'Stock card for ' + item.name} onClick={() => setCard(item)}>
                        <History size={14} />
                      </button>
                      <button className="icon-btn" title="Edit" aria-label={'Edit ' + item.name} onClick={() => setEditing(item)}>
                        <Pencil size={14} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {card && <StockCard item={data.items.find(item => item.id === card.id) || card} money={money} used30={usage.get(card.id) || 0} onClose={() => setCard(null)} />}
      <p className="store-muted pad">Tap an item name to see its full history. New items are added in “Stock in”. Quantities change only through Stock in, Give to kitchen and Waste / Count.</p>
    </section>
  )
}

// ---------------------------------------------------------------- inventory helpers, stock card, usage report

type Movements = StoreData['movements']
const localDay = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Movements since a date (YYYY-MM-DD), refetched whenever the store data reloads. */
function useMovementsSince(from: string, refreshKey: unknown) {
  const [movements, setMovements] = useState<Movements | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    storeApi<{ movements: Movements }>('movements?limit=5000&from=' + encodeURIComponent(new Date(from + 'T00:00:00').toISOString()))
      .then(result => {
        if (alive) setMovements(result.movements)
      })
      .catch(problem => {
        if (alive) setError(problem instanceof Error ? problem.message : 'Could not load stock movements.')
      })
    return () => {
      alive = false
    }
  }, [from, refreshKey])
  return { movements, error }
}

/** Quantity consumed (issued + wasted) per item over the last `days` days. */
function useUsage(days: number, refreshKey: unknown) {
  const { movements } = useMovementsSince(today(-days), refreshKey)
  return useMemo(() => {
    const used = new Map<string, number>()
    for (const move of movements || []) {
      if (move.type === 'issue' || move.type === 'waste') used.set(move.itemId, (used.get(move.itemId) || 0) - move.qty)
    }
    return used
  }, [movements])
}

/** Roughly how many days the current stock lasts at the recent usage rate. */
function daysOfCover(item: StoreItem, used: number, days: number): number | null {
  if (used <= 0) return null
  return Math.floor(item.quantity / (used / days))
}

function StockCard({ item, money, used30, onClose }: { item: StoreItem; money: Money; used30: number; onClose: () => void }) {
  const [movements, setMovements] = useState<Movements | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    storeApi<{ movements: Movements }>('movements?limit=2000&itemId=' + encodeURIComponent(item.id))
      .then(result => {
        if (alive) setMovements(result.movements)
      })
      .catch(problem => {
        if (alive) setError(problem instanceof Error ? problem.message : 'Could not load history.')
      })
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', close)
    return () => {
      alive = false
      window.removeEventListener('keydown', close)
    }
  }, [item.id, onClose])

  const cover = daysOfCover(item, used30, 30)
  const received = (movements || []).filter(m => m.type === 'receive').reduce((sum, m) => sum + m.qty, 0)
  return (
    <div className="store-modal" role="dialog" aria-modal="true" aria-label={'Stock card ' + item.name} onClick={onClose}>
      <div className="store-modal-body" onClick={event => event.stopPropagation()}>
        <header className="store-card-head">
          <div>
            <p className="store-eyebrow">Stock card</p>
            <h2>{item.name}</h2>
            <small className="store-muted">
              {item.category}
              {item.sku && ` · ${item.sku}`}
            </small>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="store-kpis compact">
          <Kpi label="On hand" value={`${qtyText(item.quantity)} ${item.unit}`} warn={stockLevel(item) !== 'ok'} />
          <Kpi label="Minimum" value={`${qtyText(item.minLevel)} ${item.unit}`} />
          <Kpi label="Used, last 30 days" value={`${qtyText(used30)} ${item.unit}`} />
          <Kpi label="Lasts about" value={cover === null ? '—' : `${cover} days`} warn={cover !== null && cover <= 3} />
          <Kpi label="Value (last cost)" value={money(Math.round(item.quantity * item.lastCostCents))} />
          <Kpi label="Total received" value={`${qtyText(received)} ${item.unit}`} />
        </div>
        {error && <p className="store-error">{error}</p>}
        {!movements ? (
          <p className="store-muted">Loading history…</p>
        ) : movements.length === 0 ? (
          <p className="store-muted">No movements yet. Stock comes in through “Receive stock”.</p>
        ) : (
          <div className="store-table-wrap">
            <table className="store-table compact">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Type</th>
                  <th className="num">In / out</th>
                  <th className="num">Balance</th>
                  <th>Reference</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {movements.map(move => (
                  <tr key={move.id}>
                    <td>{dateTime(move.at)}</td>
                    <td>
                      <span className={'kind ' + move.type}>{moveLabel(move.type)}</span>
                      {move.department && <small> → {move.department}</small>}
                    </td>
                    <td className={'num ' + (move.qty >= 0 ? 'plus' : 'minus')}>
                      {move.qty >= 0 ? '+' : ''}
                      {qtyText(move.qty)}
                    </td>
                    <td className="num">{qtyText(move.balance)}</td>
                    <td>
                      {move.ref}
                      {move.note && <small> · {move.note}</small>}
                    </td>
                    <td>{move.actorName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function UsageReport({ data, money }: { data: StoreData; money: Money }) {
  const [from, setFrom] = useState(() => today().slice(0, 8) + '01')
  const [to, setTo] = useState(today)
  const { movements, error } = useMovementsSince(from, data.movements)
  const inRange = (movements || []).filter(move => localDay(move.at) <= to)
  const items = new Map(data.items.map(item => [item.id, item]))

  type Row = { itemId: string; name: string; unit: string; received: number; issued: number; wasted: number; adjusted: number; departments: Map<string, number> }
  const rows = new Map<string, Row>()
  for (const move of inRange) {
    const row = rows.get(move.itemId) || { itemId: move.itemId, name: move.itemName, unit: move.unit, received: 0, issued: 0, wasted: 0, adjusted: 0, departments: new Map() }
    if (move.type === 'receive') row.received += move.qty
    else if (move.type === 'issue') {
      row.issued -= move.qty
      row.departments.set(move.department || 'Other', (row.departments.get(move.department || 'Other') || 0) - move.qty)
    } else if (move.type === 'waste') row.wasted -= move.qty
    else row.adjusted += move.qty
    rows.set(move.itemId, row)
  }
  const cost = (row: Row) => items.get(row.itemId)?.lastCostCents || 0
  const list = [...rows.values()].sort((a, b) => (b.issued + b.wasted) * cost(b) - (a.issued + a.wasted) * cost(a))
  const usedValue = list.reduce((sum, row) => sum + Math.round(row.issued * cost(row)), 0)
  const wasteValue = list.reduce((sum, row) => sum + Math.round(row.wasted * cost(row)), 0)
  const receivedValue = data.requests
    .filter(r => r.kind === 'receive' && r.status === 'approved' && r.reviewedAt && localDay(r.reviewedAt) >= from && localDay(r.reviewedAt) <= to)
    .reduce((sum, r) => sum + r.totalCents, 0)
  const departments = new Map<string, number>()
  for (const row of list) for (const [name, qty] of row.departments) departments.set(name, (departments.get(name) || 0) + Math.round(qty * cost(row)))

  return (
    <section className="store-grid">
      <div className="store-card wide">
        <div className="store-toolbar">
          <label className="store-field inline">
            <span>From</span>
            <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value || today())} />
          </label>
          <label className="store-field inline">
            <span>To</span>
            <input type="date" value={to} min={from} onChange={e => setTo(e.target.value || today())} />
          </label>
          <span className="spacer" />
          <button
            className="store-btn ghost"
            disabled={!list.length}
            onClick={() =>
              downloadCsv(`inventory-usage-${from}-to-${to}.csv`, [
                ['Item', 'Unit', 'Received', 'Issued', 'Wasted', 'Count adjustment', 'Issued value', 'Wasted value', 'Issued to'],
                ...list.map(row => [
                  row.name,
                  row.unit,
                  row.received,
                  row.issued,
                  row.wasted,
                  row.adjusted,
                  Math.round(row.issued * cost(row)) / 100,
                  Math.round(row.wasted * cost(row)) / 100,
                  [...row.departments].map(([name, qty]) => `${name} ${qty}`).join('; '),
                ]),
              ])
            }
          >
            <Download size={14} /> CSV
          </button>
        </div>
        <div className="store-kpis">
          <Kpi label="Purchases approved" value={money(receivedValue)} />
          <Kpi label="Used by kitchen (issued)" value={money(usedValue)} />
          <Kpi label="Wasted" value={money(wasteValue)} warn={wasteValue > 0} />
          <Kpi label="Waste % of use" value={usedValue + wasteValue ? `${Math.round((wasteValue / (usedValue + wasteValue)) * 100)}%` : '—'} />
        </div>
        {departments.size > 0 && (
          <p className="store-muted">
            By department:{' '}
            {[...departments]
              .sort((a, b) => b[1] - a[1])
              .map(([name, value]) => `${name} ${money(value)}`)
              .join(' · ')}
          </p>
        )}
      </div>
      <div className="store-card wide">
        {error && <p className="store-error">{error}</p>}
        {!movements ? (
          <p className="store-muted">Loading…</p>
        ) : list.length === 0 ? (
          <p className="store-muted">No stock movements in this period.</p>
        ) : (
          <div className="store-table-wrap">
            <table className="store-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="num">Received</th>
                  <th className="num">Issued</th>
                  <th className="num">Wasted</th>
                  <th className="num">Count +/-</th>
                  <th className="num">Issued value</th>
                  <th className="num">Wasted value</th>
                  <th>Issued to</th>
                </tr>
              </thead>
              <tbody>
                {list.map(row => (
                  <tr key={row.itemId}>
                    <td>
                      <strong>{row.name}</strong>
                    </td>
                    <td className="num">{row.received ? `${qtyText(row.received)} ${row.unit}` : '—'}</td>
                    <td className="num">{row.issued ? `${qtyText(row.issued)} ${row.unit}` : '—'}</td>
                    <td className={'num ' + (row.wasted ? 'minus' : '')}>{row.wasted ? `${qtyText(row.wasted)} ${row.unit}` : '—'}</td>
                    <td className="num">{row.adjusted ? `${row.adjusted > 0 ? '+' : ''}${qtyText(row.adjusted)}` : '—'}</td>
                    <td className="num">{money(Math.round(row.issued * cost(row)))}</td>
                    <td className="num">{money(Math.round(row.wasted * cost(row)))}</td>
                    <td>
                      <small>{[...row.departments].map(([name, qty]) => `${name} ${qtyText(qty)}`).join(' · ') || '—'}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="store-muted pad">Values use each item’s latest purchase price.</p>
      </div>
    </section>
  )
}

function ItemForm({ item, categories, onClose, onSaved }: { item: StoreItem; categories: string[]; onClose: () => void; onSaved: (message: string) => void }) {
  // A number typed into "unit" by mistake is dropped, so the user has to pick a real unit.
  const startUnit = /[a-z]/i.test(item.unit) ? item.unit : ''
  const [form, setForm] = useState({ name: item.name, sku: item.sku, category: item.category, unit: startUnit, minLevel: String(item.minLevel) })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (key: keyof typeof form) => (value: string) => setForm(prev => ({ ...prev, [key]: value }))

  async function save(archived?: boolean) {
    if (!form.unit) return setError('Choose a unit (kg, litre, piece…).')
    if (!form.category.trim()) return setError('Choose or type a category.')
    setBusy(true)
    setError('')
    try {
      await storeApi('items/' + item.id, { ...form, category: form.category.trim(), minLevel: Number(form.minLevel) || 0, archived: archived ?? item.archived })
      onSaved(archived === undefined ? `${form.name} saved.` : `${form.name} ${archived ? 'removed from the list' : 'restored'}.`)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="store-inline-form"
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
    >
      <h3>Edit {item.name}</h3>
      <div className="store-fields">
        <Field label="Item name">
          <input required maxLength={120} value={form.name} onChange={e => set('name')(e.target.value)} />
        </Field>
        <Field label="Measured in">
          <UnitSelect value={form.unit} onChange={set('unit')} />
        </Field>
        <Field label={`Warn me when it goes below${form.unit ? ' (' + form.unit + ')' : ''}`}>
          <input type="number" min={0} step="any" inputMode="decimal" value={form.minLevel} onChange={e => set('minLevel')(e.target.value)} />
        </Field>
        <Field label="Category">
          <CategoryPicker value={form.category} categories={categories} onChange={set('category')} />
        </Field>
        <Field label="Code (optional)">
          <input maxLength={40} value={form.sku} onChange={e => set('sku')(e.target.value)} />
        </Field>
      </div>
      <p className="store-muted">
        In store now: <strong>{qtyText(item.quantity)} {item.unit}</strong>. To change it use Stock in, Give to kitchen or Waste / Count.
      </p>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <button type="button" className="store-btn ghost" disabled={busy} onClick={() => void save(!item.archived)}>
          <Archive size={14} /> {item.archived ? 'Restore' : 'Remove from list'}
        </button>
        <span className="spacer" />
        <button type="button" className="store-btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="store-btn" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  )
}

/** Built-in categories plus every category already used, sorted. */
function categoryList(items: StoreItem[]) {
  return [...new Set([...CATEGORIES, ...items.map(item => item.category)])].sort((a, b) => a.localeCompare(b))
}

function UnitSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const units = [...new Set([...UNITS, ...(value ? [value] : [])])]
  return (
    <select required value={value} onChange={e => onChange(e.target.value)}>
      {!value && <option value="">Choose…</option>}
      {units.map(name => (
        <option key={name} value={name}>
          {UNIT_LABELS[name] || name}
        </option>
      ))}
    </select>
  )
}

/** Category dropdown with "+ New category…", which turns into a text box for the user's own category. */
function CategoryPicker({ value, categories, onChange }: { value: string; categories: string[]; onChange: (value: string) => void }) {
  const [custom, setCustom] = useState(false)
  if (custom) {
    return (
      <div className="category-custom">
        <input autoFocus required maxLength={60} value={value} onChange={e => onChange(e.target.value)} placeholder="Type the new category, e.g. Frozen food" />
        <button
          type="button"
          className="store-btn ghost small"
          onClick={() => {
            setCustom(false)
            if (!categories.includes(value)) onChange(categories[0] || 'General')
          }}
        >
          Cancel
        </button>
      </div>
    )
  }
  const list = [...new Set([...categories, ...(value ? [value] : [])])]
  return (
    <select
      value={value}
      onChange={e => {
        if (e.target.value === '__new__') {
          setCustom(true)
          onChange('')
        } else onChange(e.target.value)
      }}
    >
      {list.map(name => (
        <option key={name}>{name}</option>
      ))}
      <option value="__new__">+ New category…</option>
    </select>
  )
}

const UNIT_LABELS: Record<string, string> = {
  kg: 'kg (kilogram)',
  g: 'g (gram)',
  l: 'l (litre)',
  ml: 'ml (millilitre)',
  piece: 'piece',
  pack: 'pack',
  box: 'box',
  dozen: 'dozen',
  tray: 'tray',
  bottle: 'bottle',
  can: 'can',
  bag: 'bag',
  carton: 'carton',
  lb: 'lb (pound)',
  oz: 'oz (ounce)',
  gallon: 'gallon',
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="store-field">
      <span>{label}</span>
      {children}
    </label>
  )
}

// ---------------------------------------------------------------- receive stock (needs approval)

type ReceiveLine = { key: string; itemId: string; qty: string; unitCost: string; expiry: string }
const blankReceive = (): ReceiveLine => ({ key: newId(), itemId: '', qty: '', unitCost: '', expiry: '' })

function ReceiveForm({ data, money, onDone, reload }: { data: StoreData; money: Money; onDone: (message: string, tab?: Tab) => void; reload: () => void }) {
  const items = data.items.filter(item => !item.archived)
  const suppliers = [...new Set(data.requests.filter(r => r.kind === 'receive').map(r => r.supplier))]
  const [requestId, setRequestId] = useState(newId)
  const [supplier, setSupplier] = useState('')
  const [invoiceNo, setInvoiceNo] = useState('')
  const [invoiceDate, setInvoiceDate] = useState(today)
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<ReceiveLine[]>([blankReceive()])
  const [photos, setPhotos] = useState<{ id: string; preview: string }[]>([])
  const [uploading, setUploading] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cameraInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const total = lines.reduce((sum, line) => sum + Math.round((Number(line.qty) || 0) * Math.round((Number(line.unitCost) || 0) * 100)), 0)
  const update = (key: string, patch: Partial<ReceiveLine>) => setLines(prev => prev.map(line => (line.key === key ? { ...line, ...patch } : line)))

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return
    const list = [...files].slice(0, 6 - photos.length)
    setError('')
    setUploading(count => count + list.length)
    for (const file of list) {
      try {
        const id = await uploadPhoto(file)
        setPhotos(prev => [...prev, { id, preview: photoUrl(id) }])
      } catch (problem) {
        setError(problem instanceof Error ? problem.message : 'Upload failed.')
      } finally {
        setUploading(count => count - 1)
      }
    }
  }

  async function submit() {
    setError('')
    const filled = lines.filter(line => line.itemId)
    if (!photos.length) return setError('Attach at least one photo of the supplier invoice.')
    if (!filled.length) return setError('Add at least one item.')
    if (filled.some(line => !(Number(line.qty) > 0))) return setError('Enter a quantity for every item.')
    setBusy(true)
    try {
      await storeApi('requests', {
        id: requestId,
        kind: 'receive',
        supplier,
        invoiceNo,
        invoiceDate,
        note,
        photos: photos.map(photo => photo.id),
        lines: filled.map(line => ({ itemId: line.itemId, qty: Number(line.qty), unitCost: Number(line.unitCost) || 0, expiry: line.expiry || undefined })),
      })
      setRequestId(newId())
      setSupplier('')
      setInvoiceNo('')
      setNote('')
      setLines([blankReceive()])
      setPhotos([])
      onDone(`Invoice ${invoiceNo} sent to admin for approval.`, 'approvals')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not submit.')
    } finally {
      setBusy(false)
    }
  }


  return (
    <form
      className="store-card wide store-form"
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="store-card-head">
        <h2>Receive stock from supplier</h2>
        <span className="store-chip">Needs admin approval</span>
      </div>
      <div className="store-fields">
        <Field label="Supplier">
          <input list="store-suppliers" required maxLength={120} value={supplier} onChange={e => setSupplier(e.target.value)} placeholder="e.g. Metro Wholesale" />
          <datalist id="store-suppliers">
            {suppliers.map(name => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </Field>
        <Field label="Invoice / bill number">
          <input required maxLength={60} value={invoiceNo} onChange={e => setInvoiceNo(e.target.value)} />
        </Field>
        <Field label="Invoice date">
          <input type="date" required max={today()} value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} />
        </Field>
      </div>

      <div className="store-photos">
        <p className="store-label">Invoice photos ({photos.length}/6) — required</p>
        <div className="photo-row">
          {photos.map(photo => (
            <div key={photo.id} className="photo-thumb">
              <img src={photo.preview} alt="Invoice" />
              <button type="button" aria-label="Remove photo" onClick={() => setPhotos(prev => prev.filter(p => p.id !== photo.id))}>
                <X size={12} />
              </button>
            </div>
          ))}
          {uploading > 0 && <div className="photo-thumb loading">Uploading…</div>}
          {photos.length < 6 && (
            <>
              <button type="button" className="photo-add" onClick={() => cameraInput.current?.click()}>
                <Camera size={20} />
                <span>Take photo</span>
              </button>
              <button type="button" className="photo-add" onClick={() => fileInput.current?.click()}>
                <ImagePlus size={20} />
                <span>From gallery</span>
              </button>
            </>
          )}
        </div>
        <input
          ref={cameraInput}
          hidden
          type="file"
          accept="image/*"
          capture="environment"
          onChange={e => {
            void addPhotos(e.target.files)
            e.target.value = ''
          }}
        />
        <input
          ref={fileInput}
          hidden
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          onChange={e => {
            void addPhotos(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      <div className="store-table-wrap">
        <table className="store-table lines">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Quantity</th>
              <th className="num">Unit price</th>
              <th>Expiry (optional)</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map(line => {
              const item = items.find(entry => entry.id === line.itemId)
              const change = item && line.unitCost ? priceChange({ itemId: item.id, itemName: item.name, unit: item.unit, unitCostCents: Math.round(Number(line.unitCost) * 100) }, item) : null
              return (
                <tr key={line.key}>
                  <td>
                    <ItemSelect items={items} value={line.itemId} taken={lines.map(l => l.itemId)} onChange={itemId => update(line.key, { itemId })} onCreated={reload} />
                  </td>
                  <td className="num">
                    <div className="with-unit">
                      <input type="number" min="0" step="any" inputMode="decimal" value={line.qty} onChange={e => update(line.key, { qty: e.target.value })} aria-label="Quantity" />
                      <small>{item?.unit}</small>
                    </div>
                  </td>
                  <td className="num">
                    <input type="number" min="0" step="any" inputMode="decimal" value={line.unitCost} onChange={e => update(line.key, { unitCost: e.target.value })} aria-label="Unit price" />
                    {change !== null && (
                      <small className="price-flag">
                        {change > 0 ? '▲' : '▼'} {Math.round(Math.abs(change) * 100)}% vs last
                      </small>
                    )}
                  </td>
                  <td>
                    <input type="date" value={line.expiry} min={today()} onChange={e => update(line.key, { expiry: e.target.value })} aria-label="Expiry date" />
                  </td>
                  <td className="num">{money(Math.round((Number(line.qty) || 0) * Math.round((Number(line.unitCost) || 0) * 100)))}</td>
                  <td className="actions">
                    {lines.length > 1 && (
                      <button type="button" className="icon-btn" aria-label="Remove line" onClick={() => setLines(prev => prev.filter(l => l.key !== line.key))}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>
                <button type="button" className="store-btn ghost small" onClick={() => setLines(prev => [...prev, blankReceive()])}>
                  <Plus size={13} /> Add item
                </button>
              </td>
              <td className="num">
                <strong>{money(total)}</strong>
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      <Field label="Note for admin (optional)">
        <textarea maxLength={500} rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. 2 crates short, supplier will send tomorrow" />
      </Field>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button className="store-btn" disabled={busy || uploading > 0}>
          {busy ? 'Sending…' : 'Send for approval'}
        </button>
      </div>
    </form>
  )
}

function ItemSelect({
  items,
  value,
  taken,
  onChange,
  onCreated,
}: {
  items: StoreItem[]
  value: string
  taken: string[]
  onChange: (id: string) => void
  /** When given, the list offers "+ Add new item" and calls this after the item is created. */
  onCreated?: () => void
}) {
  const [adding, setAdding] = useState(false)
  // A just-created item is not in the list until the store data reloads; show its name meanwhile.
  const [justCreated, setJustCreated] = useState<{ id: string; name: string } | null>(null)
  const known = items.some(item => item.id === value)
  return (
    <div className="item-select">
      <select
        value={value}
        onChange={e => {
          if (e.target.value === '__new__') setAdding(true)
          else onChange(e.target.value)
        }}
        aria-label="Item"
      >
        <option value="">Choose item…</option>
        {!known && justCreated?.id === value && <option value={value}>{justCreated.name}</option>}
        {items.map(item => (
          <option key={item.id} value={item.id} disabled={item.id !== value && taken.includes(item.id)}>
            {item.name} ({qtyText(item.quantity)} {item.unit})
          </option>
        ))}
        {onCreated && <option value="__new__">+ Add new item…</option>}
      </select>
      {adding && onCreated && (
        <NewItemForm
          items={items}
          onCancel={() => setAdding(false)}
          onCreated={item => {
            setAdding(false)
            setJustCreated({ id: item.id, name: item.name })
            onChange(item.id)
            onCreated()
          }}
        />
      )}
    </div>
  )
}

function NewItemForm({ items, onCancel, onCreated }: { items: StoreItem[]; onCancel: () => void; onCreated: (item: StoreItem) => void }) {
  const [form, setForm] = useState({ name: '', unit: 'kg', category: 'General', minLevel: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (key: keyof typeof form) => (value: string) => setForm(prev => ({ ...prev, [key]: value }))

  // Not a <form>: this sits inside the Stock in form, and nested forms are not allowed.
  async function create() {
    if (!form.name.trim()) return setError('Type the item name.')
    if (!form.category.trim()) return setError('Choose or type a category.')
    setBusy(true)
    setError('')
    try {
      const { item } = await storeApi<{ item: StoreItem }>('items', { name: form.name.trim(), unit: form.unit, category: form.category.trim(), minLevel: Number(form.minLevel) || 0 })
      onCreated(item)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not add the item.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="new-item-inline" role="group" aria-label="New item">
      <strong>New item</strong>
      <input autoFocus maxLength={120} value={form.name} onChange={e => set('name')(e.target.value)} placeholder="Item name, e.g. Chicken" aria-label="Item name" />
      <label>
        Measured in
        <UnitSelect value={form.unit} onChange={set('unit')} />
      </label>
      <label>
        Category
        <CategoryPicker value={form.category} categories={categoryList(items)} onChange={set('category')} />
      </label>
      <label>
        Warn me below ({form.unit})
        <input type="number" min={0} step="any" inputMode="decimal" value={form.minLevel} onChange={e => set('minLevel')(e.target.value)} placeholder="e.g. 5" />
      </label>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <button type="button" className="store-btn ghost small" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="store-btn small" disabled={busy} onClick={() => void create()}>
          {busy ? 'Adding…' : 'Add item'}
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- issue (immediate) and waste / count (approval)

type QtyLine = { key: string; itemId: string; qty: string }
const blankQty = (): QtyLine => ({ key: newId(), itemId: '', qty: '' })

function QtyLines({
  items,
  lines,
  setLines,
  label,
  showStock = true,
  onCreated,
}: {
  items: StoreItem[]
  lines: QtyLine[]
  setLines: (fn: (prev: QtyLine[]) => QtyLine[]) => void
  label: string
  showStock?: boolean
  onCreated?: () => void
}) {
  const update = (key: string, patch: Partial<QtyLine>) => setLines(prev => prev.map(line => (line.key === key ? { ...line, ...patch } : line)))
  return (
    <div className="store-table-wrap">
      <table className="store-table lines">
        <thead>
          <tr>
            <th>Item</th>
            {showStock && <th className="num">In stock</th>}
            <th className="num">{label}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {lines.map(line => {
            const item = items.find(entry => entry.id === line.itemId)
            const over = showStock && item && Number(line.qty) > item.quantity
            return (
              <tr key={line.key}>
                <td>
                  <ItemSelect items={items} value={line.itemId} taken={lines.map(l => l.itemId)} onChange={itemId => update(line.key, { itemId })} onCreated={onCreated} />
                </td>
                {showStock && <td className="num">{item ? `${qtyText(item.quantity)} ${item.unit}` : '—'}</td>}
                <td className="num">
                  <div className="with-unit">
                    <input type="number" min="0" step="any" inputMode="decimal" value={line.qty} onChange={e => update(line.key, { qty: e.target.value })} aria-label={label} className={over ? 'invalid' : ''} />
                    <small>{item?.unit}</small>
                  </div>
                  {over && <small className="price-flag">More than in stock</small>}
                </td>
                <td className="actions">
                  {lines.length > 1 && (
                    <button type="button" className="icon-btn" aria-label="Remove line" onClick={() => setLines(prev => prev.filter(l => l.key !== line.key))}>
                      <Trash2 size={14} />
                    </button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4}>
              <button type="button" className="store-btn ghost small" onClick={() => setLines(prev => [...prev, blankQty()])}>
                <Plus size={13} /> Add item
              </button>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function IssueForm({ items, onDone }: { items: StoreItem[]; onDone: (message: string, tab?: Tab) => void }) {
  const [department, setDepartment] = useState('Kitchen')
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<QtyLine[]>([blankQty()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    const filled = lines.filter(line => line.itemId)
    if (!filled.length) return setError('Add at least one item.')
    if (filled.some(line => !(Number(line.qty) > 0))) return setError('Enter a quantity for every item.')
    setBusy(true)
    setError('')
    try {
      const result = await storeApi<{ ref: string }>('issue', { department, note, lines: filled.map(line => ({ itemId: line.itemId, qty: Number(line.qty) })) })
      setLines([blankQty()])
      setNote('')
      onDone(`${result.ref}: ${filled.length} item(s) issued to ${department}.`)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not issue stock.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="store-card wide store-form"
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="store-card-head">
        <h2>Issue stock to kitchen / department</h2>
        <span className="store-chip ok">Deducted immediately</span>
      </div>
      <div className="store-fields">
        <Field label="Issued to">
          <input list="store-departments" required maxLength={60} value={department} onChange={e => setDepartment(e.target.value)} />
          <datalist id="store-departments">
            {DEPARTMENTS.map(name => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </Field>
        <Field label="Note (optional)">
          <input maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Dinner prep, received by Chef Usman" />
        </Field>
      </div>
      <QtyLines items={items} lines={lines} setLines={setLines} label="Issue quantity" />
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button className="store-btn" disabled={busy}>
          {busy ? 'Issuing…' : 'Issue stock'}
        </button>
      </div>
    </form>
  )
}

function AdjustForm({ items, onDone, reload }: { items: StoreItem[]; onDone: (message: string, tab?: Tab) => void; reload: () => void }) {
  const [kind, setKind] = useState<'waste' | 'count'>('waste')
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<QtyLine[]>([blankQty()])
  const [requestId, setRequestId] = useState(newId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    const filled = lines.filter(line => line.itemId && line.qty !== '')
    if (!filled.length) return setError('Add at least one item with a quantity.')
    if (kind === 'waste' && !note.trim()) return setError('Write the reason for the wastage.')
    setBusy(true)
    setError('')
    try {
      await storeApi('requests', {
        id: requestId,
        kind,
        note,
        lines: filled.map(line => (kind === 'waste' ? { itemId: line.itemId, qty: Number(line.qty) } : { itemId: line.itemId, counted: Number(line.qty) })),
      })
      setRequestId(newId())
      setLines([blankQty()])
      setNote('')
      onDone(kind === 'waste' ? 'Wastage sent for approval.' : 'Stock count sent for approval.', 'approvals')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not submit.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="store-card wide store-form"
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="store-card-head">
        <div className="store-segment" role="tablist">
          <button type="button" role="tab" aria-selected={kind === 'waste'} className={kind === 'waste' ? 'active' : ''} onClick={() => setKind('waste')}>
            Wastage / damage
          </button>
          <button type="button" role="tab" aria-selected={kind === 'count'} className={kind === 'count' ? 'active' : ''} onClick={() => setKind('count')}>
            Physical stock count
          </button>
        </div>
        <span className="store-chip">Needs admin approval</span>
      </div>
      <p className="store-muted">
        {kind === 'waste'
          ? 'Spoiled, expired or damaged stock. It is removed after the admin approves.'
          : 'Enter what you physically counted on the shelf. On approval the stock is corrected to your count and the difference is recorded.'}
      </p>
      <QtyLines items={items} lines={lines} setLines={setLines} label={kind === 'waste' ? 'Wasted quantity' : 'Counted quantity'} showStock={kind === 'waste'} onCreated={kind === 'count' ? reload : undefined} />
      <Field label={kind === 'waste' ? 'Reason (required)' : 'Note (optional)'}>
        <textarea maxLength={500} rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={kind === 'waste' ? 'e.g. Milk expired, fridge failure overnight' : 'e.g. Month-end count'} />
      </Field>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button className="store-btn" disabled={busy}>
          {busy ? 'Sending…' : 'Send for approval'}
        </button>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------- approvals

function Approvals({ data, money, onDone }: { data: StoreData; money: Money; onDone: (message: string) => void }) {
  const [status, setStatus] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending')
  const [lightbox, setLightbox] = useState<string | null>(null)
  useEffect(() => {
    if (!lightbox) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLightbox(null)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [lightbox])
  const rows = data.requests.filter(request => status === 'all' || request.status === status)
  const count = (s: string) => data.requests.filter(request => request.status === s).length

  return (
    <section className="store-approvals">
      <div className="store-segment">
        {(['pending', 'approved', 'rejected', 'all'] as const).map(s => (
          <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>
            {s[0].toUpperCase() + s.slice(1)}
            {s !== 'all' && ` (${count(s)})`}
          </button>
        ))}
      </div>
      {rows.length === 0 && <p className="store-card pad store-muted">{status === 'pending' ? 'Nothing is waiting for approval.' : 'No requests here yet.'}</p>}
      {rows.map(request => (
        <RequestCard key={request.id} request={request} data={data} money={money} onDone={onDone} onPhoto={setLightbox} />
      ))}
      {lightbox && (
        <div className="store-lightbox" role="dialog" aria-label="Invoice photo" onClick={() => setLightbox(null)}>
          <img src={photoUrl(lightbox)} alt="Invoice" />
          <div className="lightbox-bar">
            <a href={photoUrl(lightbox)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>
              Open full size
            </a>
            <button aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

function RequestCard({ request, data, money, onDone, onPhoto }: { request: StoreRequest; data: StoreData; money: Money; onDone: (message: string) => void; onPhoto: (id: string) => void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const canReview = data.permissions.approve && request.status === 'pending'
  const flags = request.lines.filter(line => priceChange(line, data.items.find(item => item.id === line.itemId)) !== null).length

  async function review(action: 'approve' | 'reject') {
    if (action === 'reject' && !note.trim()) return setError('Write why you are rejecting, so the store keeper can fix it.')
    setBusy(true)
    setError('')
    try {
      await storeApi(`requests/${request.id}/${action}`, { note })
      onDone(`${requestTitle(request)} ${action === 'approve' ? 'approved — stock updated' : 'rejected'}.`)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save the decision.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={'store-card request ' + request.status}>
      <header className="request-head">
        <div>
          <span className={'kind ' + request.kind}>{request.kind === 'receive' ? 'Delivery' : request.kind === 'waste' ? 'Wastage' : 'Stock count'}</span>
          <h3>{requestTitle(request)}</h3>
          <small>
            Sent by {request.submittedBy.name} · {dateTime(request.submittedAt)}
            {request.invoiceDate && ` · Invoice date ${request.invoiceDate}`}
          </small>
        </div>
        <div className="request-meta">
          <span className={'status ' + request.status}>{request.status}</span>
          {request.kind !== 'count' && <strong>{money(request.totalCents)}</strong>}
        </div>
      </header>

      {request.photos.length > 0 && (
        <div className="photo-row">
          {request.photos.map(id => (
            <button key={id} className="photo-thumb" onClick={() => onPhoto(id)} aria-label="View invoice photo">
              <img src={photoUrl(id)} alt="Invoice" loading="lazy" />
            </button>
          ))}
        </div>
      )}

      {flags > 0 && request.status === 'pending' && (
        <p className="store-warn">
          <AlertTriangle size={14} /> {flags} price{flags === 1 ? '' : 's'} changed by 10% or more since the last delivery — check against the invoice photo.
        </p>
      )}

      <div className="store-table-wrap">
        <table className="store-table compact">
          <thead>
            <tr>
              <th>Item</th>
              {request.kind === 'count' ? (
                <>
                  <th className="num">System</th>
                  <th className="num">Counted</th>
                  <th className="num">Difference</th>
                </>
              ) : (
                <>
                  <th className="num">Qty</th>
                  <th className="num">Unit price</th>
                  {request.kind === 'receive' && <th>Expiry</th>}
                  <th className="num">Amount</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {request.lines.map(line => {
              const item = data.items.find(entry => entry.id === line.itemId)
              const change = request.kind === 'receive' ? priceChange(line, item) : null
              const expected = request.status === 'pending' && item ? item.quantity : line.expected ?? 0
              return (
                <tr key={line.itemId}>
                  <td>{line.itemName}</td>
                  {request.kind === 'count' ? (
                    <>
                      <td className="num">
                        {qtyText(expected)} {line.unit}
                      </td>
                      <td className="num">
                        {qtyText(line.counted ?? 0)} {line.unit}
                      </td>
                      <td className={'num ' + ((line.counted ?? 0) - expected < 0 ? 'minus' : 'plus')}>
                        {(line.counted ?? 0) - expected > 0 ? '+' : ''}
                        {qtyText((line.counted ?? 0) - expected)}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="num">
                        {qtyText(line.qty ?? 0)} {line.unit}
                      </td>
                      <td className="num">
                        {money(line.unitCostCents ?? 0)}
                        {change !== null && request.status === 'pending' && (
                          <small className="price-flag">
                            {change > 0 ? '▲' : '▼'} {Math.round(Math.abs(change) * 100)}% (was {money(item!.lastCostCents)})
                          </small>
                        )}
                      </td>
                      {request.kind === 'receive' && <td>{line.expiry || '—'}</td>}
                      <td className="num">{money(Math.round((line.qty ?? 0) * (line.unitCostCents ?? 0)))}</td>
                    </>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {request.note && (
        <p className="request-note">
          <strong>Store note:</strong> {request.note}
        </p>
      )}
      {request.reviewedBy && (
        <p className="request-note">
          <strong>
            {request.status === 'approved' ? 'Approved' : 'Rejected'} by {request.reviewedBy.name}
          </strong>{' '}
          · {dateTime(request.reviewedAt!)}
          {request.reviewNote && ` — ${request.reviewNote}`}
        </p>
      )}

      {request.status === 'pending' && !data.permissions.approve && data.settings.alerts.numbers.length > 0 && (
        <div className="request-whatsapp">
          <span>{data.whatsapp.mode === 'live' ? 'Admin was alerted on WhatsApp. Remind again:' : 'Tell the admin on WhatsApp:'}</span>
          {data.settings.alerts.numbers.map(number => (
            <a key={number} className="store-btn whatsapp small" href={whatsappLink(number, reminderText(request, money, data.settings.alerts.branch))} target="_blank" rel="noreferrer">
              <MessageCircle size={13} /> {showNumber(number)}
            </a>
          ))}
        </div>
      )}

      {canReview && (
        <div className="request-review">
          <input value={note} maxLength={500} onChange={e => setNote(e.target.value)} placeholder="Comment (required to reject)" aria-label="Review comment" />
          <button className="store-btn danger" disabled={busy} onClick={() => void review('reject')}>
            <X size={14} /> Reject
          </button>
          <button className="store-btn approve" disabled={busy} onClick={() => void review('approve')}>
            <Check size={14} /> Approve
          </button>
        </div>
      )}
      {error && <p className="store-error">{error}</p>}
    </article>
  )
}

// ---------------------------------------------------------------- ledger & settings

function Ledger({ data }: { data: StoreData }) {
  const [itemId, setItemId] = useState('')
  const [type, setType] = useState('all')
  const [movements, setMovements] = useState(data.movements)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    storeApi<{ movements: StoreData['movements'] }>('movements?limit=2000' + (itemId ? '&itemId=' + encodeURIComponent(itemId) : ''))
      .then(result => {
        if (alive) setMovements(result.movements)
      })
      .catch(problem => {
        if (alive) setError(problem instanceof Error ? problem.message : 'Could not load the ledger.')
      })
    return () => {
      alive = false
    }
  }, [itemId, data.movements])

  const rows = movements.filter(move => type === 'all' || move.type === type)
  return (
    <section className="store-card wide">
      <div className="store-toolbar">
        <select value={itemId} onChange={e => setItemId(e.target.value)} aria-label="Item">
          <option value="">All items</option>
          {data.items.map(item => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <select value={type} onChange={e => setType(e.target.value)} aria-label="Movement type">
          <option value="all">All movements</option>
          <option value="receive">Received</option>
          <option value="issue">Issued</option>
          <option value="waste">Wasted</option>
          <option value="count">Count corrections</option>
        </select>
        <span className="spacer" />
        <button
          className="store-btn ghost"
          onClick={() =>
            downloadCsv('stock-ledger-' + today() + '.csv', [
              ['Date', 'Item', 'Type', 'Quantity', 'Unit', 'Balance', 'Reference', 'Department', 'Note', 'By'],
              ...rows.map(move => [move.at, move.itemName, moveLabel(move.type), move.qty, move.unit, move.balance, move.ref, move.department, move.note, move.actorName]),
            ])
          }
        >
          <Download size={14} /> CSV
        </button>
      </div>
      {error && <p className="store-error pad">{error}</p>}
      {rows.length === 0 ? (
        <p className="store-muted pad">No movements yet.</p>
      ) : (
        <div className="store-table-wrap">
          <table className="store-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Item</th>
                <th>Type</th>
                <th className="num">Change</th>
                <th className="num">Balance</th>
                <th>Reference</th>
                <th>By</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(move => (
                <tr key={move.id}>
                  <td>{dateTime(move.at)}</td>
                  <td>{move.itemName}</td>
                  <td>
                    <span className={'kind ' + move.type}>{moveLabel(move.type)}</span>
                    {move.department && <small> → {move.department}</small>}
                  </td>
                  <td className={'num ' + (move.qty >= 0 ? 'plus' : 'minus')}>
                    {move.qty >= 0 ? '+' : ''}
                    {qtyText(move.qty)} {move.unit}
                  </td>
                  <td className="num">
                    {qtyText(move.balance)} {move.unit}
                  </td>
                  <td>
                    {move.ref}
                    {move.note && <small> · {move.note}</small>}
                  </td>
                  <td>{move.actorName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function reminderText(request: StoreRequest, money: Money, branch: string) {
  const where = branch ? ` (${branch})` : ''
  const what =
    request.kind === 'receive'
      ? `new delivery ${requestTitle(request)}, ${request.lines.length} item(s), total ${money(request.totalCents)}`
      : request.kind === 'waste'
      ? `wastage report, ${request.lines.length} item(s), value ${money(request.totalCents)}, reason: ${request.note}`
      : `stock count, ${request.lines.length} item(s)`
  return `Store${where}: ${what} is waiting for your approval. Sent by ${request.submittedBy.name}. Please review: ${window.location.origin}/store`
}

function StoreSettings({ data, onDone }: { data: StoreData; onDone: (message: string) => void }) {
  const [currency, setCurrency] = useState(data.settings.currency)
  const [error, setError] = useState('')
  return (
    <div className="store-settings">
      <form
        className="store-card wide store-form"
        onSubmit={async event => {
          event.preventDefault()
          try {
            await storeApi('settings', { currency })
            onDone('Store currency set to ' + currency + '.')
          } catch (problem) {
            setError(problem instanceof Error ? problem.message : 'Could not save.')
          }
        }}
      >
        <div className="store-card-head">
          <h2>Store settings</h2>
        </div>
      <div className="store-fields">
        <Field label="Currency for purchase prices">
          <select value={currency} onChange={e => setCurrency(e.target.value)}>
            {data.currencies.map(code => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </Field>
      </div>
        <p className="store-muted">Dates, times and number formats follow each device’s own language and region settings. Existing amounts are not converted.</p>
        {error && <p className="store-error">{error}</p>}
        <div className="store-form-actions">
          <span className="spacer" />
          <button className="store-btn">Save settings</button>
        </div>
      </form>
      <p className="store-muted pad">Admin WhatsApp alert numbers are set by the owner in Admin → Settings &amp; Backup.</p>
    </div>
  )
}
