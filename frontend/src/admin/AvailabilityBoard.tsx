import { useEffect, useState } from 'react'
import { AlertOctagon, CircleCheck, CircleSlash, Search, TriangleAlert, UtensilsCrossed, X } from 'lucide-react'
import { serviceRequest } from './service'
import { MANAGE_AVAILABILITY_ROLES, QUICK_REASONS, availabilityMap, sinceText, updateAvailability, useAvailability, type Availability } from './availability'
import './AvailabilityBoard.css'

type MenuItem = { id: number; name: string; category: string }

/**
 * Strip under the station bar on EVERY screen (waiter, POS, cashier, kitchen, store, manager, admin):
 * shows which dishes are finished or running low, and lets kitchen/store/manager/owner update them.
 */
export default function AvailabilityBoard({ role }: { role: string }) {
  const list = useAvailability()
  const [open, setOpen] = useState(false)
  const canManage = MANAGE_AVAILABILITY_ROLES.includes(role)
  if (!list.length && !canManage) return null

  const out = list.filter(entry => entry.status === 'out')
  const low = list.filter(entry => entry.status === 'low')
  return (
    <>
      <div className={'availability-strip' + (out.length ? ' has-out' : low.length ? ' has-low' : ' all-ok')} role="status" aria-live="polite">
        {list.length === 0 ? (
          <span className="availability-ok">
            <CircleCheck size={14} /> All dishes available
          </span>
        ) : (
          <div className="availability-chips">
            {out.map(entry => (
              <span key={entry.itemId} className="avail-chip out" title={describe(entry)}>
                <CircleSlash size={13} /> <strong>{entry.name}</strong> FINISHED
                {entry.reason && <em> · {entry.reason}</em>}
              </span>
            ))}
            {low.map(entry => (
              <span key={entry.itemId} className="avail-chip low" title={describe(entry)}>
                <TriangleAlert size={13} /> <strong>{entry.name}</strong> {entry.portions ? `only ${entry.portions} left` : 'running low'}
                {entry.reason && <em> · {entry.reason}</em>}
              </span>
            ))}
          </div>
        )}
        {canManage && (
          <button type="button" className="availability-manage" onClick={() => setOpen(true)}>
            <UtensilsCrossed size={14} /> Mark dish finished / low
          </button>
        )}
      </div>
      {open && <AvailabilityPanel list={list} onClose={() => setOpen(false)} />}
    </>
  )
}

const describe = (entry: Availability) => `Marked by ${entry.by} (${entry.byRole}) at ${sinceText(entry.at)}${entry.reason ? ' — ' + entry.reason : ''}`

function AvailabilityPanel({ list, onClose }: { list: Availability[]; onClose: () => void }) {
  const [menu, setMenu] = useState<MenuItem[] | null>(null)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ item: MenuItem; status: 'low' | 'out' } | null>(null)
  const [error, setError] = useState('')
  const board = availabilityMap(list)

  useEffect(() => {
    let alive = true
    serviceRequest('workspace')
      .then(data => {
        const records = (data.workspace?.records?.menu || []) as { id: string; archived?: boolean; values: Record<string, string> }[]
        if (!alive) return
        setMenu(
          records
            .filter(entry => !entry.archived && entry.values.available === 'Available')
            .map(entry => ({ id: Number(entry.id), name: entry.values.name, category: entry.values.category || '' }))
            .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
        )
      })
      .catch(problem => {
        if (alive) setError(problem instanceof Error ? problem.message : 'Could not load the menu.')
      })
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', close)
    return () => {
      alive = false
      window.removeEventListener('keydown', close)
    }
  }, [onClose])

  async function markAvailable(item: MenuItem) {
    setError('')
    try {
      await updateAvailability({ itemId: item.id, name: item.name, status: 'available' })
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not update.')
    }
  }

  const rows = (menu || []).filter(item => (item.name + ' ' + item.category).toLowerCase().includes(query.trim().toLowerCase()))

  return (
    <div className="availability-overlay" role="dialog" aria-modal="true" aria-label="Dish availability" onClick={onClose}>
      <div className="availability-panel" onClick={event => event.stopPropagation()}>
        <header>
          <div>
            <h2>Dish availability</h2>
            <p>Waiters, POS, cashier, store and admin see changes instantly. Finished dishes can not be ordered from any device.</p>
          </div>
          <button type="button" className="availability-close" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <label className="availability-search">
          <Search size={14} />
          <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Search dish" aria-label="Search dish" />
        </label>
        {error && <p className="availability-error">{error}</p>}
        {!menu ? (
          <p className="availability-muted">Loading menu…</p>
        ) : rows.length === 0 ? (
          <p className="availability-muted">No dishes match.</p>
        ) : (
          <ul className="availability-list">
            {rows.map(item => {
              const entry = board.get(item.id)
              const isEditing = editing?.item.id === item.id
              return (
                <li key={item.id} className={entry ? entry.status : ''}>
                  <div className="availability-row">
                    <span className="availability-name">
                      <strong>{item.name}</strong>
                      <small>
                        {item.category}
                        {entry && ` · ${entry.status === 'out' ? 'Finished' : entry.portions ? `${entry.portions} left` : 'Low'} · ${entry.by}, ${sinceText(entry.at)}`}
                      </small>
                    </span>
                    <div className="availability-actions">
                      <button type="button" className={'seg ok' + (!entry ? ' on' : '')} onClick={() => void markAvailable(item)} disabled={!entry}>
                        Available
                      </button>
                      <button type="button" className={'seg low' + (entry?.status === 'low' ? ' on' : '')} onClick={() => setEditing({ item, status: 'low' })}>
                        Low
                      </button>
                      <button type="button" className={'seg out' + (entry?.status === 'out' ? ' on' : '')} onClick={() => setEditing({ item, status: 'out' })}>
                        Finished
                      </button>
                    </div>
                  </div>
                  {isEditing && (
                    <MarkForm
                      item={item}
                      status={editing.status}
                      current={entry}
                      onCancel={() => setEditing(null)}
                      onSaved={() => setEditing(null)}
                      onError={setError}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

function MarkForm({
  item,
  status,
  current,
  onCancel,
  onSaved,
  onError,
}: {
  item: MenuItem
  status: 'low' | 'out'
  current?: Availability
  onCancel: () => void
  onSaved: () => void
  onError: (message: string) => void
}) {
  const [reason, setReason] = useState(current?.reason || '')
  const [portions, setPortions] = useState(current?.portions ? String(current.portions) : '')
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    onError('')
    try {
      await updateAvailability({
        itemId: item.id,
        name: item.name,
        status,
        reason: reason.trim(),
        portions: status === 'low' && Number(portions) > 0 ? Math.floor(Number(portions)) : undefined,
      })
      onSaved()
    } catch (problem) {
      onError(problem instanceof Error ? problem.message : 'Could not update.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={'availability-form ' + status}
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
    >
      <p>
        {status === 'out' ? <AlertOctagon size={14} /> : <TriangleAlert size={14} />}{' '}
        {status === 'out' ? `Mark ${item.name} as FINISHED — no more orders.` : `Mark ${item.name} as running low.`}
      </p>
      {status === 'low' && (
        <label>
          Portions left (optional — orders count it down and it turns finished at 0)
          <input type="number" min={1} max={999} inputMode="numeric" value={portions} onChange={e => setPortions(e.target.value)} placeholder="e.g. 5" />
        </label>
      )}
      <div className="reason-chips">
        {QUICK_REASONS.map(text => (
          <button key={text} type="button" className={reason === text ? 'on' : ''} onClick={() => setReason(text)}>
            {text}
          </button>
        ))}
      </div>
      <input maxLength={120} value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason (optional), e.g. Chicken finished" aria-label="Reason" />
      <div className="availability-form-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="confirm" disabled={busy}>
          {busy ? 'Saving…' : status === 'out' ? 'Mark finished' : 'Mark low'}
        </button>
      </div>
    </form>
  )
}
