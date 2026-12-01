import { useState } from 'react'
import { ClipboardList, Pencil, Plus, Trash2 } from 'lucide-react'
import type { Brand, Entry } from './model'
import { BRAND_COLORS, brandOfItem, brandStyle, newBrandId } from './brands'
import LogoPicker from './LogoPicker'
import './Restaurants.css'

/** The settings keep at most this many restaurants in one place. */
const MOST = 6

/** The form's fields. An empty id means a restaurant that is being added. */
type Draft = { id: string; name: string; logo: string; address: string; phone: string; receiptFooter: string; color: string }
const blank: Draft = { id: '', name: '', logo: '', address: '', phone: '', receiptFooter: '', color: '' }

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0].toUpperCase())
    .join('') || '?'
const dishWord = (n: number) => `${n} ${n === 1 ? 'dish' : 'dishes'}`

/**
 * Admin → Settings: the restaurants that share this place (same tables, staff and cash drawer), each with its
 * own menu tab, bill heading and sales figures. With fewer than two the place is simply one restaurant.
 */
export default function Restaurants({
  brands,
  menu,
  onSave,
  onOpenMenu,
}: {
  /** The list as saved, also while it has fewer than two. */
  brands: Brand[]
  menu: Entry[]
  onSave: (brands: Brand[]) => boolean
  /** Goes to Menu & Pricing, where a dish is given to a restaurant. */
  onOpenMenu?: () => void
}) {
  const [draft, setDraft] = useState<Draft | null>(null)
  /** The row whose "remove?" question (or the reason it can not be removed) is open. */
  const [asking, setAsking] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const shared = brands.length >= 2
  const dishes = menu.filter(item => !item.archived)
  const dishesOf = (brand: Brand) => dishes.filter(item => brandOfItem(brands, item.values)?.id === brand.id).length
  // Dishes that were never given a restaurant count as the first one's.
  const loose = shared ? dishes.filter(item => !brands.some(brand => brand.id === item.values.brand)).length : 0

  function open(next: Draft) {
    setDraft(next)
    setAsking('')
    setError('')
    setNotice('')
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!draft) return
    const name = draft.name.trim()
    if (!name) return setError('Give the restaurant a name.')
    if (brands.some(brand => brand.id !== draft.id && brand.name.trim().toLowerCase() === name.toLowerCase())) {
      return setError(`There is already a restaurant called ${name}.`)
    }
    const details = {
      name,
      logo: draft.logo || undefined,
      address: draft.address.trim() || undefined,
      phone: draft.phone.trim() || undefined,
      receiptFooter: draft.receiptFooter.trim() || undefined,
      color: draft.color || undefined,
    }
    const next = draft.id
      ? brands.map(brand => (brand.id === draft.id ? { id: brand.id, ...details } : brand))
      : [...brands, { id: newBrandId(name, brands.map(brand => brand.id)), ...details }]
    if (!onSave(next)) return setError('The restaurant could not be saved. Try again.')
    setDraft(null)
    setError('')
    setNotice(
      draft.id
        ? `${name} is saved.`
        : next.length >= 2
        ? `${name} is added and has its own menu tab. Give it dishes in Menu & Pricing.`
        : `${name} is added.`
    )
  }

  function remove(brand: Brand) {
    if (!onSave(brands.filter(item => item.id !== brand.id))) return setError(`${brand.name} could not be removed. Try again.`)
    setAsking('')
    setError('')
    setNotice(`${brand.name} is removed.`)
  }

  const form = draft && (
    <form className="restaurant-form" onSubmit={submit} aria-label={draft.id ? 'Edit restaurant' : 'Add a restaurant'}>
      <h3>{draft.id ? 'Edit restaurant' : 'Add a restaurant'}</h3>
      <div className="restaurant-fields">
        <label>
          Restaurant name
          <input
            autoFocus
            required
            maxLength={60}
            placeholder="e.g. Pave Cafe"
            value={draft.name}
            onChange={event => setDraft({ ...draft, name: event.target.value })}
          />
        </label>
        <label>
          Phone number (optional)
          <input maxLength={40} value={draft.phone} onChange={event => setDraft({ ...draft, phone: event.target.value })} />
        </label>
        <label>
          Address (optional)
          <input maxLength={250} value={draft.address} onChange={event => setDraft({ ...draft, address: event.target.value })} />
        </label>
        <label>
          Line at the bottom of its bills (optional)
          <input
            maxLength={160}
            placeholder="Thank you, come again"
            value={draft.receiptFooter}
            onChange={event => setDraft({ ...draft, receiptFooter: event.target.value })}
          />
        </label>
      </div>
      <fieldset className="restaurant-colors">
        <legend>Colour of its menu tab</legend>
        <div role="radiogroup" aria-label="Colour of its menu tab">
          {BRAND_COLORS.map(color => {
            const on = (draft.color || BRAND_COLORS[0].value) === color.value
            return (
              <button
                key={color.value}
                type="button"
                role="radio"
                aria-checked={on}
                className={'restaurant-color' + (on ? ' on' : '')}
                style={{ background: color.value }}
                title={color.name}
                aria-label={color.name}
                onClick={() => setDraft(current => (current ? { ...current, color: color.value === BRAND_COLORS[0].value ? '' : color.value } : current))}
              />
            )
          })}
        </div>
      </fieldset>
      <LogoPicker
        logo={draft.logo}
        onChange={logo => setDraft(current => (current ? { ...current, logo } : current))}
        hint="Shown on this restaurant's menu tab and at the top of its bills. A square PNG or JPG works best; it is made smaller for you."
      />
      {error && (
        <p className="restaurants-error" role="alert">
          {error}
        </p>
      )}
      <div className="restaurant-form-actions">
        <button
          type="button"
          className="outline-button"
          onClick={() => {
            setDraft(null)
            setError('')
          }}
        >
          Cancel
        </button>
        <button type="submit" className="primary">
          {draft.id ? 'Save restaurant' : 'Add restaurant'}
        </button>
      </div>
    </form>
  )

  return (
    <section className="exec-panel restaurants">
      <div className="exec-panel-header">
        <div>
          <h2>Restaurants in this place</h2>
          <p>Use this when two or more restaurants share the same tables, staff and cash drawer.</p>
          <p>Each one gets its own menu tab, its own bill heading and its own sales figures.</p>
        </div>
        {brands.length < MOST && !draft && (
          <button type="button" className="primary" onClick={() => open(blank)}>
            <Plus size={16} /> Add restaurant
          </button>
        )}
      </div>

      {notice && (
        <p className="restaurants-notice" role="status">
          {notice}
        </p>
      )}
      {error && !draft && (
        <p className="restaurants-error" role="alert">
          {error}
        </p>
      )}

      {brands.length === 0 && !draft && (
        <p className="restaurants-empty">This place runs as one restaurant. Add restaurants here only when two or more share it.</p>
      )}

      {brands.length === 1 && (
        <p className="restaurants-hint warn" role="note">
          Add a second restaurant. Menu tabs, separate bill headings and separate sales figures appear once there are two.
        </p>
      )}

      {loose > 0 && (
        <div className="restaurants-hint" role="note">
          <span>
            {loose === dishes.length
              ? `All ${dishWord(loose)} already on the menu now belong to ${brands[0].name}.`
              : `${dishWord(loose)} with no restaurant set ${loose === 1 ? 'belongs' : 'belong'} to ${brands[0].name}.`}{' '}
            Move the ones that are another restaurant's in Menu &amp; Pricing.
          </span>
          {onOpenMenu && (
            <button type="button" className="outline-button" onClick={onOpenMenu}>
              <ClipboardList size={15} /> Open Menu &amp; Pricing
            </button>
          )}
        </div>
      )}

      {brands.length > 0 && (
        <ul className="restaurant-list">
          {brands.map(brand => {
            const count = dishesOf(brand)
            // A restaurant is only taken away once its dishes are moved; the last one can always go.
            const blocked = shared && count > 0
            if (draft?.id === brand.id) return <li key={brand.id}>{form}</li>
            return (
              <li key={brand.id}>
                <div className="restaurant-row">
                  <span className={'restaurant-logo' + (brand.logo ? ' has-logo' : '')} style={brandStyle(brand)} aria-hidden="true">
                    {brand.logo ? <img src={brand.logo} alt="" /> : initials(brand.name)}
                  </span>
                  <div className="restaurant-row-main">
                    <div className="restaurant-row-title">
                      <strong>{brand.name}</strong>
                      {shared && <span className="restaurant-count">{dishWord(count)}</span>}
                    </div>
                    <dl className="restaurant-facts">
                      <div>
                        <dt>Address</dt>
                        <dd className={brand.address ? '' : 'unset'}>{brand.address || 'Not set'}</dd>
                      </div>
                      <div>
                        <dt>Phone</dt>
                        <dd className={brand.phone ? '' : 'unset'}>{brand.phone || 'Not set'}</dd>
                      </div>
                      <div>
                        <dt>Bill footer</dt>
                        <dd className={brand.receiptFooter ? '' : 'unset'}>{brand.receiptFooter || 'Not set'}</dd>
                      </div>
                    </dl>
                  </div>
                  <div className="restaurant-row-actions">
                    <button
                      type="button"
                      className="outline-button"
                      aria-label={'Edit ' + brand.name}
                      onClick={() =>
                        open({
                          id: brand.id,
                          name: brand.name,
                          logo: brand.logo || '',
                          address: brand.address || '',
                          phone: brand.phone || '',
                          receiptFooter: brand.receiptFooter || '',
                          color: brand.color || '',
                        })
                      }
                    >
                      <Pencil size={15} /> Edit
                    </button>
                    <button
                      type="button"
                      className="outline-button"
                      aria-label={'Remove ' + brand.name}
                      aria-expanded={asking === brand.id}
                      onClick={() => {
                        setAsking(asking === brand.id ? '' : brand.id)
                        setError('')
                        setNotice('')
                      }}
                    >
                      <Trash2 size={15} /> Remove
                    </button>
                  </div>
                </div>

                {asking === brand.id &&
                  (blocked ? (
                    <div className="restaurant-confirm refused" role="alert">
                      <p>
                        <strong>{brand.name} can not be removed yet.</strong> {dishWord(count)} on the menu still{' '}
                        {count === 1 ? 'belongs' : 'belong'} to it. Move {count === 1 ? 'it' : 'them'} to another restaurant in Menu &amp;
                        Pricing first, then remove {brand.name}.
                      </p>
                      <div className="restaurant-confirm-actions">
                        <button type="button" className="outline-button" onClick={() => setAsking('')}>
                          Close
                        </button>
                        {onOpenMenu && (
                          <button type="button" className="outline-button" onClick={onOpenMenu}>
                            <ClipboardList size={15} /> Open Menu &amp; Pricing
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="restaurant-confirm" role="group" aria-label={'Remove ' + brand.name}>
                      <p>
                        <strong>Remove {brand.name}?</strong>{' '}
                        {brands.length === 2
                          ? 'With one restaurant left, the menu tabs and the separate figures go away.'
                          : 'Its menu tab and its bill heading go away.'}
                      </p>
                      <div className="restaurant-confirm-actions">
                        <button type="button" className="outline-button" onClick={() => setAsking('')}>
                          Keep it
                        </button>
                        <button type="button" className="outline-button danger-outline" onClick={() => remove(brand)}>
                          Remove restaurant
                        </button>
                      </div>
                    </div>
                  ))}
              </li>
            )
          })}
        </ul>
      )}

      {draft && !draft.id && form}

      {brands.length >= MOST && <p className="restaurants-empty">One place can have up to {MOST} restaurants.</p>}
    </section>
  )
}
