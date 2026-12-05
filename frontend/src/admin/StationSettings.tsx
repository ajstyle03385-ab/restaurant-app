import { useEffect, useState } from 'react'
import { AlertTriangle, ChefHat, Pencil, Plus, Trash2 } from 'lucide-react'
import type { Entry, Station } from './model'
import { blankStation, categoriesWithoutStation, menuCategories, placeBrands, stationForMenuItem, takesCategoryFrom, upsertStation } from './stations'
import { serviceRequest } from './service'
import '../Store.css'
import './TaxSettings.css'
import './StationSettings.css'

type KitchenLogin = { id: string; name: string; username: string }
const EXAMPLES = ['Pizza', 'Grill', 'Bar']

/**
 * Admin → Menu: the parts of the kitchen that have their own KDS screen (Pizza, Grill, Bar…).
 * A station cooks whole menu categories, so a new dish only needs its category to reach the right screen.
 */
export default function StationSettings({
  stations,
  menu,
  onSave,
}: {
  stations: Station[]
  menu: Entry[]
  onSave: (stations: Station[]) => boolean | void
}) {
  const [editing, setEditing] = useState<Station | null>(null)
  const [logins, setLogins] = useState<KitchenLogin[]>([])
  const placedLogins = stations.flatMap(station => station.staff).join(',')

  useEffect(() => {
    let alive = true
    serviceRequest('kitchen-logins')
      .then(data => {
        if (alive && Array.isArray(data.logins)) setLogins(data.logins)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
    // Read again when a login is placed on or taken off a station, so new logins show by name.
  }, [placedLogins])

  const brands = placeBrands()
  const brandName = (id: string) => brands.find(brand => brand.id === id)?.name
  const loose = stations.length ? categoriesWithoutStation(stations, menu) : []
  const blank = blankStation
  const loginName = (id: string) => logins.find(login => login.id === id)?.name || 'Removed login'

  function save(station: Station) {
    onSave(upsertStation(stations, station))
    setEditing(null)
  }

  return (
    <section className="store-shell embedded store-card tax-settings station-settings">
      <div className="store-card-head">
        <div>
          <h2>
            <ChefHat size={16} /> Kitchen stations (KDS screens)
          </h2>
          <small className="store-muted">
            Give each part of the kitchen its own screen. Choose the menu categories a station cooks: every dish in those
            categories goes to that screen by itself, so a new dish only needs its category.
            {brands.length > 0 &&
              ` If ${brands.map(brand => brand.name).join(' and ')} have separate kitchens, make a station for each and choose its restaurant. If they share one kitchen, leave the restaurant on "All".`}
          </small>
        </div>
        <button type="button" className="store-btn small" onClick={() => setEditing(blank())}>
          <Plus size={13} /> Add station
        </button>
      </div>

      {stations.length === 0 && !editing && (
        <div className="tax-empty">
          <p className="store-muted">No stations yet: all orders show on one kitchen screen. Start from a common one:</p>
          <div className="tax-examples">
            {EXAMPLES.map(name => (
              <button key={name} type="button" className="store-btn ghost small" onClick={() => setEditing(blank(name))}>
                <Plus size={12} /> {name}
              </button>
            ))}
          </div>
        </div>
      )}

      {stations.length > 0 && (
        <ul className="tax-list">
          {stations.map(station => {
            const dishes = menu.filter(item => !item.archived && stationForMenuItem(stations, item.values)?.id === station.id)
            return (
            <li key={station.id}>
              <span>
                <strong>{station.name}</strong>
                {brands.length > 0 && (
                  <small className="station-brand-line">
                    {(station.brands || []).some(brandName)
                      ? 'Cooks for: ' + (station.brands || []).map(brandName).filter(Boolean).join(', ')
                      : 'Cooks for: all restaurants'}
                  </small>
                )}
                {station.categories.length ? (
                  <span className="station-cats">
                    {station.categories.map(category => (
                      <span key={category} className="station-chip">
                        {category}
                      </span>
                    ))}
                  </span>
                ) : (station.brands || []).some(brandName) ? (
                  <small>Every dish of {(station.brands || []).map(brandName).filter(Boolean).join(' and ')}, except categories given to another station</small>
                ) : (
                  <small>No categories yet — nothing is sent here</small>
                )}
                <small>
                  {station.serveNow ? 'Served as soon as ready · ' : 'Served with the rest of the order · '}
                  {station.staff.length
                    ? 'Logins: ' + station.staff.map(loginName).join(', ')
                    : 'no login placed here — only kitchen logins without a station see it'}
                </small>
                <details className="station-dishes">
                  <summary>
                    See dishes ({dishes.length})
                  </summary>
                  {dishes.length ? (
                    <ul>
                      {dishes.map(item => (
                        <li key={item.id}>
                          {item.values.name}
                          <em>
                            {brands.length > 0 ? (brandName(item.values.brand) || brands[0].name) + ' · ' : ''}
                            {item.values.category}
                            {item.values.station === station.id ? ' · set on the dish' : ''}
                          </em>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No dish on the menu goes to this station yet.</p>
                  )}
                </details>
              </span>
              <span className="tax-actions">
                <button type="button" className="icon-btn" aria-label={'Edit ' + station.name} onClick={() => setEditing(station)}>
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={'Delete ' + station.name}
                  onClick={() => {
                    if (window.confirm(`Delete the ${station.name} station? Its dishes will show on every kitchen screen until you give their categories to another station.`)) {
                      onSave(stations.filter(item => item.id !== station.id))
                    }
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </span>
            </li>
            )
          })}
        </ul>
      )}

      {loose.length > 0 && !editing && (
        <p className="station-warning" role="status">
          <AlertTriangle size={14} />
          <span>
            No station for: <strong>{loose.join(', ')}</strong>. Until you add these categories to a station, their dishes
            show on every kitchen screen so nothing is missed.
          </span>
        </p>
      )}

      {editing && (
        <StationForm
          key={editing.id}
          station={editing}
          isNew={!stations.some(item => item.id === editing.id)}
          taken={name => stations.some(item => item.id !== editing.id && item.name.trim().toLowerCase() === name.toLowerCase())}
          categoriesFor={picked => [...new Set([...menuCategories(menu, picked), ...editing.categories])]}
          ownerOf={(category, picked) =>
            stations.find(item => item.id !== editing.id && item.categories.includes(category) && takesCategoryFrom({ brands: picked }, item))?.name
          }
          logins={logins}
          stationOf={id => stations.find(item => item.id !== editing.id && item.staff.includes(id))?.name}
          onCancel={() => setEditing(null)}
          onSave={save}
        />
      )}
    </section>
  )
}

/**
 * Name, categories and serving rule of one station. Also used inside the staff login form,
 * where the logins are chosen by that form instead (showStaff = false).
 */
export function StationForm({
  station,
  isNew,
  taken,
  categoriesFor,
  ownerOf,
  logins = [],
  stationOf = () => undefined,
  showStaff = true,
  onCancel,
  onSave,
}: {
  station: Station
  isNew: boolean
  taken: (name: string) => boolean
  /** The menu categories to offer, given the restaurants ticked on the form (none ticked = all restaurants). */
  categoriesFor: (brands: string[]) => string[]
  /** The other station that would lose this category if it is ticked here. */
  ownerOf: (category: string, brands: string[]) => string | undefined
  logins?: KitchenLogin[]
  stationOf?: (loginId: string) => string | undefined
  showStaff?: boolean
  onCancel: () => void
  onSave: (station: Station) => void
}) {
  const [name, setName] = useState(station.name)
  const [picked, setPicked] = useState<string[]>(station.categories)
  const places = placeBrands()
  const [forBrands, setForBrands] = useState<string[]>((station.brands || []).filter(id => places.some(brand => brand.id === id)))
  const categories = categoriesFor(forBrands)
  const [serveNow, setServeNow] = useState(station.serveNow)
  const [staff, setStaff] = useState<string[]>(station.staff)
  const [error, setError] = useState('')
  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter(item => item !== value) : [...list, value])

  function submit() {
    const clean = name.trim()
    if (!clean) return setError('Give the station a name, e.g. Pizza.')
    if (taken(clean)) return setError('Another station already has this name.')
    // A category ticked before the restaurant was changed, and not on that restaurant's menu, is not kept.
    onSave({ ...station, name: clean, categories: picked.filter(category => categories.includes(category)), serveNow, staff, brands: forBrands })
  }

  return (
    <div className="tax-form">
      <div className="store-fields">
        <label className="store-field">
          <span>Station name</span>
          <input autoFocus maxLength={40} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Pizza, Grill, Bar" />
        </label>
      </div>

      {places.length > 0 && (
        <div className="station-group">
          <span className="store-label">Which restaurant's dishes are cooked here</span>
          <div className="station-picks">
            <label className={'station-pick' + (forBrands.length ? '' : ' on')}>
              <input type="radio" name={'station-brands-' + station.id} checked={!forBrands.length} onChange={() => setForBrands([])} />
              All restaurants <em>one shared kitchen</em>
            </label>
            {places.map(brand => (
              <label key={brand.id} className={'station-pick' + (forBrands.includes(brand.id) ? ' on' : '')}>
                <input type="checkbox" checked={forBrands.includes(brand.id)} onChange={() => setForBrands(toggle(forBrands, brand.id))} />
                {brand.name} only
              </label>
            ))}
          </div>
          <small className="store-muted">
            {forBrands.length
              ? 'Tick categories below to cook only those here. Tick none, and every dish of this restaurant comes here (except categories given to another station).'
              : 'The categories ticked below are cooked here whichever restaurant the dish is from.'}
          </small>
        </div>
      )}

      <div className="station-group">
        <span className="store-label">Menu categories cooked here</span>
        {categories.length ? (
          <div className="station-picks">
            {categories.map(category => {
              const owner = ownerOf(category, forBrands)
              return (
                <label key={category} className={'station-pick' + (picked.includes(category) ? ' on' : '')}>
                  <input type="checkbox" checked={picked.includes(category)} onChange={() => setPicked(toggle(picked, category))} />
                  {category}
                  {owner && <em>{picked.includes(category) ? `moves from ${owner}` : `now at ${owner}`}</em>}
                </label>
              )
            })}
          </div>
        ) : (
          <small className="store-muted">Add menu items first: their categories will be listed here.</small>
        )}
      </div>

      {showStaff && (
      <div className="station-group">
        <span className="store-label">Kitchen logins working here</span>
        {logins.length ? (
          <div className="station-picks">
            {logins.map(login => {
              const elsewhere = stationOf(login.id)
              return (
                <label key={login.id} className={'station-pick' + (staff.includes(login.id) ? ' on' : '')}>
                  <input type="checkbox" checked={staff.includes(login.id)} onChange={() => setStaff(toggle(staff, login.id))} />
                  {login.name} <em>@{login.username}{elsewhere ? ` · also on ${elsewhere}` : ''}</em>
                </label>
              )
            })}
          </div>
        ) : (
          <small className="store-muted">No kitchen logins found. Create a staff login with the kitchen role first.</small>
        )}
        <small className="store-muted">
          A login placed on a station sees only that station's dishes. A kitchen login on no station (head chef) sees all stations.
        </small>
      </div>
      )}

      <label className="store-check">
        <input type="checkbox" checked={serveNow} onChange={e => setServeNow(e.target.checked)} /> Serve as soon as ready — the waiter is
        called for these items straight away (drinks), without waiting for the rest of the order
      </label>

      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button type="button" className="store-btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="store-btn" onClick={submit}>
          {isNew ? 'Add station' : 'Save station'}
        </button>
      </div>
    </div>
  )
}
