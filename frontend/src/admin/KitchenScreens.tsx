import { useEffect, useState } from 'react'
import { Ban, KeyRound, MonitorSmartphone, Plus, RotateCcw } from 'lucide-react'
import type { Entry, Station } from './model'
import { serviceRequest } from './service'
import StationSettings from './StationSettings'
import PasswordField from './PasswordField'
import { minPasswordLength, suggestUsername, when, type Login } from './staff-logins'
import '../Store.css'
import './StationSettings.css'

/** Screens that show every station (head chef / pass) are kept under this key. */
const ALL = ''
type Open = { kind: 'new'; station: string } | { kind: 'password'; login: Login } | null

/**
 * Admin → Kitchen Screens (KDS): the kitchen stations, what each one cooks, and the login of each kitchen
 * tablet. A screen login is a device, not a person, so it lives here and not under Staff Logins.
 * Managers can arrange stations; only the owner makes or changes screen logins.
 */
export default function KitchenScreens({
  stations,
  menu,
  isOwner,
  onSaveStations,
}: {
  stations: Station[]
  menu: Entry[]
  isOwner: boolean
  onSaveStations: (stations: Station[]) => boolean | void
}) {
  return (
    <section className="store-shell embedded kitchen-screens">
      <div className="module-header-bar">
        <div className="module-caption">
          <h1>Kitchen Screens (KDS)</h1>
          <p>
            Each part of the kitchen gets its own screen. Set up the stations and the menu categories they cook, then give each
            kitchen tablet its own login so it shows only its station's dishes.
          </p>
        </div>
      </div>
      <StationSettings stations={stations} menu={menu} onSave={onSaveStations} />
      {isOwner ? (
        <ScreenLogins stations={stations} onSaveStations={onSaveStations} />
      ) : (
        <p className="store-muted">Screen logins are made by the owner.</p>
      )}
    </section>
  )
}

function ScreenLogins({ stations, onSaveStations }: { stations: Station[]; onSaveStations: (stations: Station[]) => boolean | void }) {
  const [screens, setScreens] = useState<Login[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState<Open>(null)

  async function load() {
    try {
      const data = (await serviceRequest('staff-logins')) as { logins: Login[] }
      setScreens(data.logins.filter(login => login.screen))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Screen logins could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const first = window.setTimeout(load, 0)
    return () => clearTimeout(first)
  }, [])

  const placed = (login: Login) => stations.some(station => station.staff.includes(login.id))
  const groups = [
    ...stations.map(station => ({
      key: station.id,
      title: station.name + ' screen',
      about: station.categories.length ? 'Shows: ' + station.categories.join(', ') : 'No categories yet — add some to this station above.',
      logins: screens.filter(login => station.staff.includes(login.id)),
    })),
    {
      key: ALL,
      title: stations.length ? 'All stations screen' : 'Kitchen screen',
      about: stations.length ? 'For the head chef or the pass: shows every station.' : 'Shows every kitchen order. Add stations above to split the kitchen.',
      logins: screens.filter(login => !placed(login)),
    },
  ]

  async function created(login: Login, station: string) {
    if (station !== ALL) {
      onSaveStations(stations.map(item => (item.id === station ? { ...item, staff: [...item.staff, login.id] } : item)))
    }
    setOpen(null)
    setNotice(`Screen login created. Username: ${login.username}. Sign in on the tablet with the password you set — it can not be shown again.`)
    await load()
  }

  async function setActive(login: Login, active: boolean) {
    if (!active && !window.confirm(`Block the screen login ${login.username}? The tablet is signed out at once.`)) return
    try {
      await serviceRequest('staff-logins/' + encodeURIComponent(login.id), { active })
      setNotice(active ? `${login.username} can sign in again.` : `${login.username} is blocked and signed out.`)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the screen login.')
    }
  }

  return (
    <>
      <div className="store-card-head">
        <div>
          <h2>
            <MonitorSmartphone size={16} /> Screen logins
          </h2>
          <small className="store-muted">One login per kitchen tablet. The tablet signs in once with it and then shows only its station.</small>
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
      {loading ? (
        <p role="status">Loading screen logins…</p>
      ) : (
        <div className="screen-groups">
          {groups.map(group => (
            <div key={group.key || 'all'} className="store-card screen-group">
              <h3>{group.title}</h3>
              <small>{group.about}</small>
              {group.logins.map(login => (
                <div key={login.id} className={'screen-row' + (login.active ? '' : ' blocked')}>
                  <span>
                    <strong>{login.name}</strong>
                    <code>{login.username}</code>
                    <small>
                      {login.active ? 'Last sign-in: ' + when(login.lastLoginAt) : 'Blocked'}
                    </small>
                  </span>
                  <span className="screen-actions">
                    <button className="icon-btn" title="Set a new password" aria-label={'New password for ' + login.username} onClick={() => setOpen({ kind: 'password', login })}>
                      <KeyRound size={14} />
                    </button>
                    <button
                      className="icon-btn"
                      title={login.active ? 'Block this screen' : 'Unblock this screen'}
                      aria-label={(login.active ? 'Block ' : 'Unblock ') + login.username}
                      onClick={() => void setActive(login, !login.active)}
                    >
                      {login.active ? <Ban size={14} /> : <RotateCcw size={14} />}
                    </button>
                  </span>
                </div>
              ))}
              {open?.kind === 'password' && group.logins.some(login => login.id === open.login.id) && (
                <ScreenPassword
                  key={open.login.id}
                  login={open.login}
                  onCancel={() => setOpen(null)}
                  onDone={async () => {
                    setOpen(null)
                    setNotice(`New password set for ${open.login.username}. Sign in again on that tablet.`)
                    await load()
                  }}
                />
              )}
              {open?.kind === 'new' && open.station === group.key ? (
                <NewScreen key={group.key} station={stations.find(station => station.id === group.key)} onCancel={() => setOpen(null)} onDone={login => created(login, group.key)} />
              ) : (
                <button type="button" className="store-btn ghost small" onClick={() => setOpen({ kind: 'new', station: group.key })}>
                  <Plus size={13} /> Add screen login
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  )
}

function NewScreen({ station, onCancel, onDone }: { station?: Station; onCancel: () => void; onDone: (login: Login) => Promise<void> }) {
  const base = station ? station.name : 'Kitchen'
  const [name, setName] = useState(base + ' screen')
  const [username, setUsername] = useState(suggestUsername(base + '-kds'))
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!name.trim()) return setError('Give the screen a name, e.g. "Pizza screen".')
    if (password.length < minPasswordLength('kitchen')) return setError(`The password needs at least ${minPasswordLength('kitchen')} characters.`)
    setBusy(true)
    setError('')
    try {
      const { login } = (await serviceRequest('staff-logins', { username, name, role: 'kitchen', screen: true, password })) as { login: Login }
      await onDone(login)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the screen login.')
      setBusy(false)
    }
  }

  return (
    <form className="screen-form" onSubmit={submit}>
      <label className="store-field">
        <span>Screen name</span>
        <input required maxLength={120} value={name} onChange={e => setName(e.target.value)} />
        <small className="store-muted">Only a label, so you know which tablet this is.</small>
      </label>
      <label className="store-field">
        <span>Username</span>
        <input required autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={40} value={username} onChange={e => setUsername(e.target.value.toLowerCase())} />
      </label>
      <PasswordField role="kitchen" value={password} onChange={setPassword} hint="Type it once on the tablet to sign in. It is stored scrambled and can not be shown again." />
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button type="button" className="store-btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="store-btn" disabled={busy}>
          {busy ? 'Creating…' : 'Create screen login'}
        </button>
      </div>
    </form>
  )
}

function ScreenPassword({ login, onCancel, onDone }: { login: Login; onCancel: () => void; onDone: () => Promise<void> }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (password.length < minPasswordLength('kitchen')) return setError(`The password needs at least ${minPasswordLength('kitchen')} characters.`)
    setBusy(true)
    setError('')
    try {
      await serviceRequest('staff-logins/' + encodeURIComponent(login.id) + '/password', { password })
      await onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not set the password.')
      setBusy(false)
    }
  }

  return (
    <form className="screen-form" onSubmit={submit}>
      <strong>New password for {login.username}</strong>
      <PasswordField role="kitchen" value={password} onChange={setPassword} hint="The old password stops working. Sign in again on that tablet." />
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
