import { useEffect, useState } from 'react'
import { Ban, KeyRound, Pencil, Plus, RotateCcw } from 'lucide-react'
import type { Entry, Station } from './model'
import { serviceRequest } from './service'
import { blankStation, menuCategories, upsertStation } from './stations'
import { StationForm } from './StationSettings'
import PasswordField from './PasswordField'
import { minPasswordLength as minLength, suggestUsername, when, type Login, type Role } from './staff-logins'
import { hrApi, type HrData } from '../hr/api'
import '../Store.css'
import './StaffLogins.css'

type Person = { id: string; name: string; designation: string; active: boolean }
type Open = { kind: 'new' } | { kind: 'edit'; login: Login } | { kind: 'password'; login: Login } | null

const ROLES: { id: Exclude<Role, 'owner'>; label: string; opens: string }[] = [
  { id: 'waiter', label: 'Waiter', opens: 'Waiter tablet and POS. Sees only their own orders.' },
  { id: 'cashier', label: 'Cashier', opens: 'Cashier counter, bills and POS.' },
  { id: 'kitchen', label: 'Kitchen', opens: 'A cook or head chef who signs in to the kitchen screen under their own name. (A tablet on the wall gets its login in Kitchen Screens.)' },
  { id: 'store', label: 'Store keeper', opens: 'Store room: stock in, issue, waste and counts.' },
  { id: 'manager', label: 'Manager', opens: 'Manager hub and admin, without the cash drawer, settings or staff logins.' },
]
const roleLabel = (role: Role) => (role === 'owner' ? 'Owner' : ROLES.find(item => item.id === role)?.label || role)

/**
 * Admin → Staff Logins (owner only): the people who can sign in, with which role, and on which kitchen station.
 * A login is made for a person from the employee list. Kitchen tablets on the wall are not people:
 * their logins are made in Admin → Kitchen Screens (KDS).
 */
export default function StaffLogins({
  stations,
  menu,
  onSaveStations,
}: {
  stations: Station[]
  /** Menu items, for the categories a new kitchen station can cook. */
  menu: Entry[]
  onSaveStations: (stations: Station[]) => boolean | void
}) {
  const [logins, setLogins] = useState<Login[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState<Open>(null)

  async function load() {
    try {
      const [staff, hr] = await Promise.all([
        serviceRequest('staff-logins') as Promise<{ logins: Login[] }>,
        hrApi<HrData>('bootstrap').catch(() => null),
      ])
      setLogins(staff.logins.filter(login => !login.screen))
      if (hr) setPeople(hr.employees.map(e => ({ id: e.id, name: e.name, designation: e.designation, active: e.active })))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Staff logins could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const first = window.setTimeout(load, 0)
    return () => clearTimeout(first)
  }, [])

  const stationsOf = (id: string) => stations.filter(station => station.staff.includes(id))

  /** Puts a kitchen login on exactly the picked stations (none = every station), and takes other roles off all. */
  function placeOnStations(loginId: string, picked: string[]) {
    const next = stations.map(station => {
      const has = station.staff.includes(loginId)
      const wanted = picked.includes(station.id)
      return has === wanted ? station : { ...station, staff: wanted ? [...station.staff, loginId] : station.staff.filter(id => id !== loginId) }
    })
    if (next.some((station, index) => station !== stations[index])) onSaveStations(next)
  }

  async function done(message: string, loginId?: string, picked?: string[]) {
    if (loginId && picked) placeOnStations(loginId, picked)
    setOpen(null)
    setNotice(message)
    await load()
  }

  async function setActive(login: Login, active: boolean) {
    if (!active && !window.confirm(`Block ${login.name} (${login.username})? They are signed out at once and can not sign in until you unblock them.`)) return
    try {
      await serviceRequest('staff-logins/' + encodeURIComponent(login.id), { active })
      await done(active ? `${login.name} can sign in again.` : `${login.name} is blocked and signed out.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the login.')
    }
  }

  const kitchen: Kitchen = { stations, menu, onCreate: station => void onSaveStations(upsertStation(stations, station)) }
  const taken = new Set(logins.map(login => login.employeeId).filter(Boolean))
  const free = people.filter(person => person.active && !taken.has(person.id))

  return (
    <section className="store-shell embedded staff-logins">
      <div className="module-header-bar">
        <div className="module-caption">
          <h1>Staff Logins</h1>
          <p>
            Who can sign in to the waiter tablet, kitchen screens, cashier, store and admin. Choose a person from your employee list, give
            them a role and set a password to hand over. Passwords are never shown again: if someone forgets theirs, set a new one.
          </p>
        </div>
        <div className="module-header-actions">
          <button className="primary" onClick={() => setOpen({ kind: 'new' })}>
            <Plus size={16} /> Add login
          </button>
        </div>
      </div>

      {error && (
        <p className="store-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="store-notice" role="status">
          {notice}
        </p>
      )}

      {open?.kind === 'new' && <NewLogin people={free} kitchen={kitchen} onCancel={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'edit' && (
        <EditLogin key={open.login.id} login={open.login} kitchen={kitchen} current={stationsOf(open.login.id).map(s => s.id)} onCancel={() => setOpen(null)} onDone={done} />
      )}
      {open?.kind === 'password' && <ResetPassword key={open.login.id} login={open.login} onCancel={() => setOpen(null)} onDone={done} />}

      <div className="store-card wide">
        {loading ? (
          <p role="status">Loading logins…</p>
        ) : logins.length === 0 ? (
          <div className="store-empty">
            <KeyRound size={28} />
            <p>No staff logins yet. Add one for each person who uses a screen, and one for each kitchen tablet.</p>
          </div>
        ) : (
          <div className="store-table-wrap">
            <table className="store-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Kitchen station</th>
                  <th>Status</th>
                  <th>Last sign-in</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {logins.map(login => {
                  const person = people.find(item => item.id === login.employeeId)
                  const placed = stationsOf(login.id)
                  return (
                    <tr key={login.id} className={login.active ? '' : 'blocked'}>
                      <td>
                        <strong>{login.name}</strong>
                        <small>
                          {login.role === 'owner'
                            ? 'Owner account'
                            : login.employeeId
                            ? 'Employee' + (person?.designation ? ' · ' + person.designation : '')
                            : 'Not in the employee list'}
                        </small>
                      </td>
                      <td>
                        <code>{login.username}</code>
                      </td>
                      <td>{roleLabel(login.role)}</td>
                      <td>
                        {login.role !== 'kitchen' ? (
                          '—'
                        ) : placed.length ? (
                          placed.map(station => station.name).join(', ')
                        ) : (
                          <small className="store-muted">{stations.length ? 'All stations (head chef)' : 'No stations set up'}</small>
                        )}
                      </td>
                      <td>
                        <span className={'store-chip' + (login.active ? ' ok' : '')}>
                          {login.active ? 'Active' : person && !person.active ? 'Blocked · employee left' : 'Blocked'}
                        </span>
                      </td>
                      <td>{when(login.lastLoginAt)}</td>
                      <td className="actions">
                        {login.role === 'owner' ? (
                          <small className="store-muted">Managed on the server</small>
                        ) : (
                          <>
                            <button className="icon-btn" title="Change role or station" aria-label={'Edit ' + login.username} onClick={() => setOpen({ kind: 'edit', login })}>
                              <Pencil size={14} />
                            </button>
                            <button className="icon-btn" title="Set a new password" aria-label={'New password for ' + login.username} onClick={() => setOpen({ kind: 'password', login })}>
                              <KeyRound size={14} />
                            </button>
                            <button
                              className="icon-btn"
                              title={login.active ? 'Block this login' : 'Unblock this login'}
                              aria-label={(login.active ? 'Block ' : 'Unblock ') + login.username}
                              onClick={() => void setActive(login, !login.active)}
                            >
                              {login.active ? <Ban size={14} /> : <RotateCcw size={14} />}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}

/** Stations and the menu's categories, plus a way to add a station without leaving the login form. */
type Kitchen = { stations: Station[]; menu: Entry[]; onCreate: (station: Station) => void }

/** Shown only for the Kitchen role: which station this login cooks for, with a way to make a new station here. */
function StationPicker({ kitchen, picked, onChange }: { kitchen: Kitchen; picked: string[]; onChange: (picked: string[]) => void }) {
  const { stations, menu, onCreate } = kitchen
  const [adding, setAdding] = useState<Station | null>(null)
  return (
    <div className="staff-stations">
      <span className="store-label">Which kitchen station does this login cook for?</span>
      <div className="staff-picks">
        {stations.map(station => (
          <label key={station.id} className={'staff-pick' + (picked.includes(station.id) ? ' on' : '')}>
            <input
              type="checkbox"
              checked={picked.includes(station.id)}
              onChange={() => onChange(picked.includes(station.id) ? picked.filter(id => id !== station.id) : [...picked, station.id])}
            />
            {station.name}
            {station.categories.length > 0 && <em>{station.categories.join(', ')}</em>}
          </label>
        ))}
        {!adding && (
          <button type="button" className="staff-pick add" onClick={() => setAdding(blankStation())}>
            <Plus size={12} /> New station
          </button>
        )}
      </div>
      {adding && (
        // Enter in the station name must not send the login form around it.
        <div
          onKeyDown={event => {
            if (event.key === 'Enter') event.preventDefault()
          }}
        >
          <StationForm
            key={adding.id}
            station={adding}
            isNew
            showStaff={false}
            taken={name => stations.some(item => item.name.trim().toLowerCase() === name.toLowerCase())}
            categories={menuCategories(menu)}
            ownerOf={category => stations.find(item => item.categories.includes(category))?.name}
            onCancel={() => setAdding(null)}
            onSave={station => {
              onCreate(station)
              onChange([...picked, station.id])
              setAdding(null)
            }}
          />
        </div>
      )}
      <small className="store-muted">
        {stations.length
          ? 'This login sees only the ticked station on its kitchen screen. Tick nothing for a head chef who sees every station.'
          : 'No stations yet, so every kitchen login sees all orders. Make one with "New station" (e.g. Pizza, Grill, Bar) and choose the menu categories it cooks.'}
      </small>
    </div>
  )
}

/** The role is chosen first: the rest of the form follows from it. */
function RolePicker({ value, onChange }: { value: Role; onChange: (role: Exclude<Role, 'owner'>) => void }) {
  return (
    <div className="staff-stations">
      <span className="store-label">What will this login do?</span>
      <div className="staff-picks" role="radiogroup" aria-label="Role">
        {ROLES.map(role => (
          <button
            key={role.id}
            type="button"
            role="radio"
            aria-checked={value === role.id}
            className={'staff-pick' + (value === role.id ? ' on' : '')}
            onClick={() => onChange(role.id)}
          >
            {role.label}
          </button>
        ))}
      </div>
      <small className="store-muted">{ROLES.find(role => role.id === value)?.opens}</small>
    </div>
  )
}

type Done = (message: string, loginId?: string, picked?: string[]) => Promise<void>

function NewLogin({ people, kitchen, onCancel, onDone }: { people: Person[]; kitchen: Kitchen; onCancel: () => void; onDone: Done }) {
  const [employeeId, setEmployeeId] = useState('')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [typedUsername, setTypedUsername] = useState(false)
  const [role, setRole] = useState<Exclude<Role, 'owner'>>('waiter')
  const [picked, setPicked] = useState<string[]>([])
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const person = people.find(item => item.id === employeeId)
  const displayName = person ? person.name : name

  function chooseEmployee(id: string) {
    setEmployeeId(id)
    const chosen = people.find(item => item.id === id)
    if (!typedUsername) setUsername(suggestUsername(chosen ? chosen.name : name))
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!displayName.trim()) return setError("Choose an employee or type the person's name.")
    if (password.length < minLength(role)) return setError(`The password needs at least ${minLength(role)} characters for this role.`)
    setBusy(true)
    setError('')
    try {
      const { login } = (await serviceRequest('staff-logins', { username, name: displayName, role, employeeId, password })) as { login: Login }
      await onDone(
        `Login created for ${login.name}. Username: ${login.username}. Give them the password you set — it can not be shown again.`,
        login.id,
        role === 'kitchen' ? picked : []
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the login.')
      setBusy(false)
    }
  }

  return (
    <form className="store-card staff-form" onSubmit={submit}>
      <h2>New staff login</h2>
      <RolePicker value={role} onChange={setRole} />
      {role === 'kitchen' && <StationPicker kitchen={kitchen} picked={picked} onChange={setPicked} />}
      <div className="store-fields">
        <label className="store-field">
          <span>Who is this login for?</span>
          <select value={employeeId} onChange={e => chooseEmployee(e.target.value)}>
            <option value="">Someone not in the employee list (type the name)</option>
            {people.map(item => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.designation ? ' — ' + item.designation : ''}
              </option>
            ))}
          </select>
          <small className="store-muted">
            {people.length
              ? 'Employees without a login are listed. Add new people in Employees first.'
              : 'No employees without a login. Add the person in Employees first, or type their name.'}
          </small>
        </label>
        {!person && (
          <label className="store-field">
            <span>Person's name</span>
            <input
              maxLength={120}
              value={name}
              onChange={e => {
                setName(e.target.value)
                if (!typedUsername) setUsername(suggestUsername(e.target.value))
              }}
              placeholder="e.g. Bilal Ahmed"
            />
            <small className="store-muted">Shown on their orders and bills. For a kitchen tablet on the wall, use Kitchen Screens (KDS) instead.</small>
          </label>
        )}
        <label className="store-field">
          <span>Username</span>
          <input
            required
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
            value={username}
            onChange={e => {
              setTypedUsername(true)
              setUsername(e.target.value.toLowerCase())
            }}
            placeholder="e.g. ali.raza or pizza-kds"
          />
          <small className="store-muted">Small letters, numbers, dot or dash. This is what they type to sign in.</small>
        </label>
      </div>
      <PasswordField role={role} value={password} onChange={setPassword} />
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button type="button" className="store-btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="store-btn" disabled={busy}>
          {busy ? 'Creating…' : 'Create login'}
        </button>
      </div>
    </form>
  )
}

function EditLogin({ login, kitchen, current, onCancel, onDone }: { login: Login; kitchen: Kitchen; current: string[]; onCancel: () => void; onDone: Done }) {
  const [name, setName] = useState(login.name)
  const [role, setRole] = useState<Exclude<Role, 'owner'>>(login.role === 'owner' ? 'manager' : login.role)
  const [picked, setPicked] = useState<string[]>(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await serviceRequest('staff-logins/' + encodeURIComponent(login.id), login.employeeId ? { role } : { role, name })
      const moved = role !== login.role && (role === 'manager' || login.role === 'manager')
      await onDone(
        `${login.username} updated.` + (moved ? ' If the new role needs a longer password, set a new one now.' : ''),
        login.id,
        role === 'kitchen' ? picked : []
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the login.')
      setBusy(false)
    }
  }

  return (
    <form className="store-card staff-form" onSubmit={submit}>
      <h2>
        Change login <code>{login.username}</code>
      </h2>
      <RolePicker value={role} onChange={setRole} />
      {role === 'kitchen' && <StationPicker kitchen={kitchen} picked={picked} onChange={setPicked} />}
      <div className="store-fields">
        {login.employeeId ? (
          <label className="store-field">
            <span>Name</span>
            <input value={login.name} disabled />
            <small className="store-muted">Comes from the employee list; change it there.</small>
          </label>
        ) : (
          <label className="store-field">
            <span>Person's name</span>
            <input required maxLength={120} value={name} onChange={e => setName(e.target.value)} />
            <small className="store-muted">Shown on their orders and bills.</small>
          </label>
        )}
      </div>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button type="button" className="store-btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="store-btn" disabled={busy}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}

function ResetPassword({ login, onCancel, onDone }: { login: Login; onCancel: () => void; onDone: Done }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (password.length < minLength(login.role)) return setError(`The password needs at least ${minLength(login.role)} characters for this role.`)
    setBusy(true)
    setError('')
    try {
      await serviceRequest('staff-logins/' + encodeURIComponent(login.id) + '/password', { password })
      await onDone(`New password set for ${login.name} (${login.username}). The old one no longer works.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not set the password.')
      setBusy(false)
    }
  }

  return (
    <form className="store-card staff-form" onSubmit={submit}>
      <h2>
        New password for {login.name} <code>{login.username}</code>
      </h2>
      <PasswordField role={login.role} value={password} onChange={setPassword} />
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button type="button" className="store-btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="store-btn" disabled={busy}>
          {busy ? 'Saving…' : 'Set new password'}
        </button>
      </div>
    </form>
  )
}
