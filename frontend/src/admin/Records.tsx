import { useRef, useState } from 'react'
import Pager from './Pager'
import { usePage } from './usePage'
import { prepareMenuPhoto } from './menu-photo'
import { Archive, CheckCircle2, Pencil, Plus, RotateCcw, Search, Sparkles } from 'lucide-react'
import { money, validateEntry, type Brand, type Entry, type Module, type Station } from './model'
import { stationForMenuItem } from './stations'
import { brandOfItem } from './brands'
import BrandChip from './BrandChip'

export default function Records({
  module,
  entries,
  stations = [],
  brands = [],
  onSave,
}: {
  module: Module
  entries: Entry[]
  /** Kitchen stations, for the menu: shows which KDS screen each dish goes to. */
  stations?: Station[]
  /** Restaurants sharing the place, for the menu: each dish belongs to one. Empty for a single restaurant. */
  brands?: Brand[]
  onSave: (entries: Entry[]) => boolean
}) {
  const showStations = module.id === 'menu' && stations.length > 0
  const showBrands = module.id === 'menu' && brands.length > 0
  const uploadVersion = useRef(0)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('All')
  /** The restaurant whose menu is being worked on: its id, or 'all'. */
  const [brandChoice, setBrandChoice] = useState('all')
  const brandFilter = showBrands ? brands.find(brand => brand.id === brandChoice) : undefined
  const brandOf = (item: Entry) => brandOfItem(brands, item.values)
  const [archived, setArchived] = useState(false)
  const [editing, setEditing] = useState<Entry | null>(null)
  const [error, setError] = useState('')

  async function uploadPhoto(file?: File) {
    if (!file || !editing) return
    const version = ++uploadVersion.current
    const recordId = editing.id
    setPhotoBusy(true)
    setError('')
    try {
      const photo = await prepareMenuPhoto(file)
      if (version === uploadVersion.current) {
        setEditing(current =>
          current?.id === recordId ? { ...current, values: { ...current.values, photo } } : current
        )
      }
    } catch (err) {
      if (version === uploadVersion.current) {
        setError(err instanceof Error ? err.message : 'Unable to upload photo.')
      }
    } finally {
      if (version === uploadVersion.current) setPhotoBusy(false)
    }
  }

  function cancelEdit() {
    uploadVersion.current++
    setPhotoBusy(false)
    setEditing(null)
  }

  function open(entry?: Entry) {
    uploadVersion.current++
    setPhotoBusy(false)
    setError('')
    setEditing(
      entry
        ? { ...entry, values: { ...entry.values } }
        : {
            id: module.id === 'menu' ? String(Date.now()) : crypto.randomUUID(),
            archived: false,
            values: {
              ...Object.fromEntries(module.fields.map(field => [field.key, field.options?.[0] ?? ''])),
              // A new dish starts in the restaurant whose menu is open, or in the first one.
              ...(showBrands ? { brand: (brandFilter || brands[0]).id } : {}),
            },
          }
    )
  }

  function save(event: React.FormEvent) {
    event.preventDefault()
    if (!editing || photoBusy) return
    const values = Object.fromEntries(Object.entries(editing.values).map(([key, value]) => [key, value.trim()]))
    // Every dish says which restaurant it belongs to, also one that was saved before there were two.
    if (showBrands) values.brand = brandOfItem(brands, values)!.id
    const problem = validateEntry(module, values)
    if (problem) {
      setError(problem)
      return
    }
    const twin = ['menu', 'tables', 'inventory'].includes(module.id)
      ? entries.find(
          item =>
            item.id !== editing.id && !item.archived && item.values.name.toLowerCase() === values.name.toLowerCase()
        )
      : undefined
    if (twin) {
      // With several menus the other dish may be out of sight: say whose menu it is on.
      setError(
        showBrands
          ? `"${twin.values.name}" is already on the menu of ${brandOf(twin)!.name}. Give this dish a different name.`
          : 'An active record with this name already exists.'
      )
      return
    }
    const next = { ...editing, values }
    if (
      onSave(
        entries.some(item => item.id === next.id)
          ? entries.map(item => (item.id === next.id ? next : item))
          : [...entries, next]
      )
    ) {
      setEditing(null)
    }
  }

  // Inline quick updates (1-click toggle availability, status, or stock count)
  function quickUpdateField(item: Entry, key: string, nextValue: string) {
    const updated: Entry = {
      ...item,
      values: { ...item.values, [key]: nextValue },
    }
    onSave(entries.map(row => (row.id === item.id ? updated : row)))
  }

  function quickAdjustStock(item: Entry, delta: number) {
    const current = Number(item.values.quantity) || 0
    const nextQty = Math.max(0, Math.round((current + delta) * 1000) / 1000)
    quickUpdateField(item, 'quantity', String(nextQty))
  }

  // With a restaurant chosen, the figures, categories and list are about that restaurant's menu only.
  const scopedEntries = brandFilter ? entries.filter(item => brandOf(item)?.id === brandFilter.id) : entries
  const activeEntries = scopedEntries.filter(item => !item.archived)
  const filterCategories =
    module.id === 'menu' || module.id === 'expenses'
      ? ['All', ...new Set(activeEntries.map(e => e.values.category).filter(Boolean))]
      : module.id === 'tables'
      ? ['All', ...new Set(activeEntries.map(e => e.values.area).filter(Boolean))]
      : module.id === 'staff'
      ? ['All', ...new Set(activeEntries.map(e => e.values.role).filter(Boolean))]
      : []

  const visible = scopedEntries.filter(item => {
    if (item.archived !== archived) return false
    if (categoryFilter !== 'All') {
      const groupVal = item.values.category || item.values.area || item.values.role || ''
      if (groupVal !== categoryFilter) return false
    }
    const searchable = Object.entries(item.values)
      .filter(([key]) => key !== 'photo' && key !== 'brand')
      .map(([, value]) => value)
      .join(' ')
      .toLowerCase()
    return searchable.includes(query.toLowerCase())
  })
  // Thirty rows at a time: a menu of 300 dishes or 5,000 members stays quick to scroll and search.
  const listPage = usePage(visible, 30, [module.id, query, categoryFilter, archived].join('|'))

  // Module-specific summary metrics
  const renderSummaryCards = () => {
    if (module.id === 'menu') {
      const avail = activeEntries.filter(e => e.values.available === 'Available').length
      const unavail = activeEntries.length - avail
      const avgPrice = activeEntries.length
        ? activeEntries.reduce((s, e) => s + Number(e.values.price || 0), 0) / activeEntries.length
        : 0
      return (
        <div className="module-kpi-strip">
          <div>
            <span>Total Dishes</span>
            <strong>{activeEntries.length}</strong>
          </div>
          <div>
            <span>Available in POS</span>
            <strong className="kpi-good">{avail}</strong>
          </div>
          <div>
            <span>Sold Out / Hidden</span>
            <strong className={unavail ? 'kpi-warn' : ''}>{unavail}</strong>
          </div>
          <div>
            <span>Avg Dish Price</span>
            <strong>{money(avgPrice)}</strong>
          </div>
        </div>
      )
    }
    if (module.id === 'inventory') {
      const lowCount = activeEntries.filter(e => Number(e.values.quantity) <= Number(e.values.minimum)).length
      return (
        <div className="module-kpi-strip">
          <div>
            <span>Total Ingredients</span>
            <strong>{activeEntries.length}</strong>
          </div>
          <div>
            <span>Healthy Stock</span>
            <strong className="kpi-good">{activeEntries.length - lowCount}</strong>
          </div>
          <div>
            <span>Low Stock Alerts</span>
            <strong className={lowCount ? 'kpi-warn' : ''}>{lowCount}</strong>
          </div>
        </div>
      )
    }
    if (module.id === 'expenses' || module.id === 'purchases') {
      const totalAmt = activeEntries.reduce((s, e) => s + Number(e.values.amount || 0), 0)
      const unpaidAmt =
        module.id === 'purchases'
          ? activeEntries.filter(e => e.values.status === 'Unpaid').reduce((s, e) => s + Number(e.values.amount || 0), 0)
          : 0
      return (
        <div className="module-kpi-strip">
          <div>
            <span>Active Entries</span>
            <strong>{activeEntries.length}</strong>
          </div>
          <div>
            <span>Total Recorded Value</span>
            <strong>{money(totalAmt)}</strong>
          </div>
          {module.id === 'purchases' && (
            <div>
              <span>Unpaid Supplier Invoices</span>
              <strong className={unpaidAmt ? 'kpi-warn' : ''}>{money(unpaidAmt)}</strong>
            </div>
          )}
        </div>
      )
    }
    return null
  }

  return (
    <section className="records-view">
      <div className="module-header-bar">
        <div className="module-caption">
          <h2>{module.title}</h2>
          <p>{module.description}</p>
        </div>
        <div className="module-header-actions">
          <button className="outline-button" onClick={() => setArchived(!archived)}>
            {archived ? `Active (${activeEntries.length})` : `Archived (${scopedEntries.length - activeEntries.length})`}
          </button>
          <button className="primary" onClick={() => open()}>
            <Plus size={16} />
            Add {module.singular}
          </button>
        </div>
      </div>

      {showBrands && (
        <div className="record-brand-filter">
          <span id="record-brand-filter-label">Menu of</span>
          <div className="record-brand-tabs" role="group" aria-labelledby="record-brand-filter-label">
            {[undefined, ...brands].map(brand => {
              const on = brandFilter?.id === brand?.id
              const count = entries.filter(item => !item.archived && (!brand || brandOf(item)?.id === brand.id)).length
              return (
                <button
                  key={brand?.id || 'all'}
                  type="button"
                  className={on ? 'on' : ''}
                  aria-pressed={on}
                  onClick={() => {
                    setBrandChoice(brand?.id || 'all')
                    setCategoryFilter('All')
                  }}
                >
                  {brand?.logo && <img src={brand.logo} alt="" />}
                  <span>{brand ? brand.name : 'All restaurants'}</span>
                  <b>{count}</b>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {renderSummaryCards()}

      <div className="record-toolbar">
        <label className="record-search-box">
          <Search size={17} />
          <input
            aria-label={'Search ' + module.title}
            placeholder={'Search ' + module.title.toLowerCase() + '…'}
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        {filterCategories.length > 1 && (
          <div className="record-filter-pills">
            {filterCategories.map(cat => (
              <button
                key={cat}
                type="button"
                className={categoryFilter === cat ? 'active' : ''}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </div>

      {editing && (
        <form className="record-form" onSubmit={save}>
          <div className="form-heading">
            <h3>
              {entries.some(item => item.id === editing.id) ? 'Edit' : 'New'} {module.singular}
            </h3>
            <button type="button" className="outline-button" onClick={cancelEdit}>
              Cancel
            </button>
          </div>
          {module.id === 'menu' && (
            <div className="menu-photo-editor">
              <div className="menu-photo-preview">
                {editing.values.photo ? (
                  <img src={editing.values.photo} alt="Menu item preview" />
                ) : (
                  <span>No photo yet</span>
                )}
              </div>
              <div>
                <label className="photo-upload-label">
                  Item photo (optional)
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={photoBusy}
                    onChange={event => {
                      const file = event.currentTarget.files?.[0]
                      event.currentTarget.value = ''
                      void uploadPhoto(file)
                    }}
                  />
                </label>
                <p>JPG, PNG or WebP · up to 5 MB. Photos automatically sync to Waiter Tablets & POS.</p>
                {photoBusy && <p role="status">Preparing photo…</p>}
                {editing.values.photo && (
                  <button
                    type="button"
                    className="outline-button"
                    disabled={photoBusy}
                    onClick={() =>
                      setEditing(current => (current ? { ...current, values: { ...current.values, photo: '' } } : current))
                    }
                  >
                    Remove photo
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="field-grid">
            {module.fields.map(field => (
              <label key={field.key}>
                {field.label}
                {field.optional ? ' (optional)' : ''}
                {field.options ? (
                  <select
                    required
                    value={editing.values[field.key] ?? ''}
                    onChange={e =>
                      setEditing({ ...editing, values: { ...editing.values, [field.key]: e.target.value } })
                    }
                  >
                    {field.options.map(option => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    autoFocus={field === module.fields[0]}
                    required={!field.optional}
                    type={field.type ?? 'text'}
                    min={field.min}
                    step={field.step}
                    maxLength={250}
                    value={editing.values[field.key] ?? ''}
                    onChange={e =>
                      setEditing({ ...editing, values: { ...editing.values, [field.key]: e.target.value } })
                    }
                  />
                )}
              </label>
            ))}
            {showBrands && (
              <label>
                Restaurant
                <select
                  required
                  value={brandOfItem(brands, editing.values)!.id}
                  onChange={e => setEditing({ ...editing, values: { ...editing.values, brand: e.target.value } })}
                >
                  {brands.map(brand => (
                    <option key={brand.id} value={brand.id}>
                      {brand.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {showStations && (
              <label>
                Kitchen station (KDS screen)
                <select
                  value={stations.some(station => station.id === editing.values.station) ? editing.values.station : ''}
                  onChange={e => setEditing({ ...editing, values: { ...editing.values, station: e.target.value } })}
                >
                  <option value="">
                    Automatic — by category (
                    {stationForMenuItem(stations, { category: editing.values.category || '', brand: editing.values.brand || '' })?.name || 'no station yet: shows on every screen'})
                  </option>
                  {stations.map(station => (
                    <option key={station.id} value={station.id}>
                      Always {station.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <button className="primary" type="submit" disabled={photoBusy}>
            Save {module.singular}
          </button>
        </form>
      )}

      <div className="data-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {module.id === 'menu' && <th>Photo</th>}
              {module.fields
                .filter(field => field.key !== 'notes')
                .map(field => (
                  <th key={field.key}>{field.label}</th>
                ))}
              {module.id === 'inventory' && <th>Stock Status & Quick Adjust</th>}
              {showBrands && <th>Restaurant</th>}
              {showStations && <th>Kitchen station</th>}
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {listPage.rows.map(item => (
              <tr key={item.id}>
                {module.id === 'menu' && (
                  <td>
                    {item.values.photo ? (
                      <img
                        className="menu-photo-thumbnail"
                        src={item.values.photo}
                        alt={item.values.name}
                        loading="lazy"
                      />
                    ) : (
                      <span className="no-photo">🍽️</span>
                    )}
                  </td>
                )}
                {module.fields
                  .filter(field => field.key !== 'notes')
                  .map(field => {
                    const val = item.values[field.key] || '—'
                    // Interactive 1-click toggles for Availability, Reservation Status, Purchase Payment Status
                    if (module.id === 'menu' && field.key === 'available' && !archived) {
                      const isAvail = val === 'Available'
                      return (
                        <td key={field.key}>
                          <button
                            type="button"
                            className={'inline-toggle-pill ' + (isAvail ? 'avail' : 'unavail')}
                            onClick={() => quickUpdateField(item, 'available', isAvail ? 'Unavailable' : 'Available')}
                            title="Click to toggle availability in POS & Waiter Tablet"
                          >
                            {isAvail ? '● Available' : '○ Sold Out'}
                          </button>
                        </td>
                      )
                    }
                    if (module.id === 'menu' && field.key === 'price') {
                      return (
                        <td key={field.key}>
                          <strong>{money(Number(val || 0))}</strong>
                        </td>
                      )
                    }
                    if (module.id === 'reservations' && field.key === 'status' && !archived) {
                      return (
                        <td key={field.key}>
                          <select
                            className={'inline-status-select status-' + val.toLowerCase()}
                            value={val}
                            onChange={e => quickUpdateField(item, 'status', e.target.value)}
                            aria-label={'Change reservation status for ' + item.values.name}
                          >
                            {['Booked', 'Arrived', 'Cancelled'].map(opt => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </td>
                      )
                    }
                    if (module.id === 'purchases' && field.key === 'status' && !archived) {
                      const isPaid = val === 'Paid'
                      return (
                        <td key={field.key}>
                          <button
                            type="button"
                            className={'inline-toggle-pill ' + (isPaid ? 'avail' : 'unavail')}
                            onClick={() => quickUpdateField(item, 'status', isPaid ? 'Unpaid' : 'Paid')}
                          >
                            <CheckCircle2 size={12} /> {val}
                          </button>
                        </td>
                      )
                    }
                    if ((module.id === 'expenses' || module.id === 'purchases') && field.key === 'amount') {
                      return (
                        <td key={field.key}>
                          <strong>{money(Number(val || 0))}</strong>
                        </td>
                      )
                    }
                    return <td key={field.key}>{val.replace(/^Demo · /, '')}</td>
                  })}
                {module.id === 'inventory' && (
                  <td>
                    <div className="inventory-quick-cell">
                      <span
                        className={
                          Number(item.values.quantity) <= Number(item.values.minimum) ? 'pill warning' : 'pill ready'
                        }
                      >
                        {Number(item.values.quantity) <= Number(item.values.minimum) ? 'Low stock' : 'In stock'}
                      </span>
                      {!archived && (
                        <div className="quick-stock-btns">
                          <button type="button" onClick={() => quickAdjustStock(item, -1)} title="Subtract 1">
                            -1
                          </button>
                          <button type="button" onClick={() => quickAdjustStock(item, 1)} title="Add 1">
                            +1
                          </button>
                          <button type="button" onClick={() => quickAdjustStock(item, 10)} title="Add 10">
                            +10
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                )}
                {showBrands && (
                  <td>
                    <BrandChip brand={brandOf(item)!} logo />
                  </td>
                )}
                {showStations && (
                  <td>
                    {(() => {
                      const station = stationForMenuItem(stations, item.values)
                      return station ? (
                        <span className="pill ready">
                          {station.name}
                          {station.id === item.values.station ? ' (set on item)' : ''}
                        </span>
                      ) : (
                        <span className="pill warning" title="Add this category to a kitchen station above">
                          Every screen
                        </span>
                      )
                    })()}
                  </td>
                )}
                <td>
                  <div className="row-actions">
                    {!archived && (
                      <button aria-label={'Edit ' + item.values.name} onClick={() => open(item)} title="Edit record">
                        <Pencil size={15} />
                      </button>
                    )}
                    <button
                      aria-label={(archived ? 'Restore ' : 'Archive ') + item.values.name}
                      onClick={() =>
                        onSave(entries.map(row => (row.id === item.id ? { ...row, archived: !row.archived } : row)))
                      }
                      title={archived ? 'Restore record' : 'Archive record'}
                    >
                      {archived ? <RotateCcw size={15} /> : <Archive size={15} />}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager view={listPage} noun={module.title.toLowerCase()} />
        {!visible.length && (
          <div className="module-empty">
            <Sparkles size={26} />
            <h3>{query ? 'No matches found' : archived ? 'No archived records' : 'Nothing here yet'}</h3>
            <p>{query ? 'Try a different search.' : 'Add your first ' + module.singular + ' to get started.'}</p>
          </div>
        )}
      </div>
      <p className="record-count">
        {visible.length} {module.title.toLowerCase()} · Changes sync automatically to all stations.
      </p>
    </section>
  )
}
