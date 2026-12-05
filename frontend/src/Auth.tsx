import { builtInLogo, logoFor } from './admin/brand-logos'
import { useEffect, useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  BellRing,
  ChefHat,
  CreditCard,
  Eye,
  EyeOff,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Radio,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  UserRound,
  Users,
  UtensilsCrossed,
  Warehouse,
} from 'lucide-react'
import App from './App'
import Waiter from './Waiter'
import Admin from './Admin'
import Kitchen from './Kitchen'
import Cashier from './Cashier'
import Manager from './Manager'
import Store from './Store'
import AvailabilityBoard from './admin/AvailabilityBoard'
import NotifyBanner from './NotifyBanner'
import TodayBookings from './admin/TodayBookings'
import HrKiosk from './hr/HrKiosk'
import {
  subscribeRealtime,
  playNotificationChime,
  alertDevice,
  enableDeviceAlerts,
  setSession,
  claimBranchCache,
  switchBranch,
  deviceName,
  setDeviceName,
  type RealtimeEvent,
} from './admin/service'
import { loadDemoWorkspace, setBranchName, setSampleData } from './admin/demo-data'
import { bookingReminders } from './admin/bookings'
import { MAIN_STATION, assignedStations, savedStations } from './admin/stations'
import './Auth.css'
import './admin/OrderSources.css'

type Role = 'owner' | 'manager' | 'cashier' | 'waiter' | 'kitchen' | 'store'
type User = { hosted?: boolean; id: string; name: string; role: Role; branch?: string }
type BranchOption = { id: string; name: string }
type DemoRoleOption = { id: string; username: string; name: string; role: Role; badge: string }

const homes: Record<Role, string> = {
  owner: '/admin',
  manager: '/manager',
  cashier: '/cashier',
  waiter: '/waiter',
  kitchen: '/kitchen',
  store: '/store',
}

async function request(path: string, body?: object) {
  const response = await fetch('/api/auth/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  const data =
    response.status === 204
      ? {}
      : await response.json().catch(() => ({ error: 'Login service is unavailable. Please try again shortly.' }))
  if (!response.ok) throw new Error(data.error || 'Unable to complete request.')
  return data
}

function Login({
  appName,
  demoOn,
  sessionEnded = false,
  onLogin,
  demoRoles,
  demoLocked,
  onDemoUnlock,
}: {
  /** The company's name for the sign-in page (APP_NAME on the server). */
  appName: string
  /** Demo install: one-click stations and the demo wording are shown. */
  demoOn: boolean
  /** The person was signed out while working (time limit, blocked login or a server restart). */
  sessionEnded?: boolean
  onLogin: (user: User) => void
  demoRoles: DemoRoleOption[]
  /** Hosted demo that still needs its access code on this browser. */
  demoLocked: boolean
  onDemoUnlock: (roles: DemoRoleOption[]) => void
}) {
  const [demoCode, setDemoCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { user } = await request('login', { username, password })
      onLogin(user)
      navigate(homes[user.role as Role], { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect to the login service.')
    } finally {
      setBusy(false)
    }
  }

  async function unlockDemo(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { roles } = await request('demo-unlock', { code: demoCode })
      setDemoCode('')
      onDemoUnlock(roles)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check the demo access code.')
    } finally {
      setBusy(false)
    }
  }

  async function quickDemoSignIn(role: Role) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { user } = await request('demo-switch', { role })
      onLogin(user)
      navigate(homes[user.role as Role], { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quick station sign-in unavailable.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login-page">
      <section className="login-story">
        <div className="login-brand">
          {builtInLogo(appName) ? <img className="login-logo" src={builtInLogo(appName)} alt={appName} /> : <UtensilsCrossed size={29} />}
          <div>
            {builtInLogo(appName) ? 'Restaurant system' : appName}
            <small>Orders · Kitchen · Billing · Stock · Staff</small>
          </div>
        </div>
        <div className="story-copy">
          <span className="story-kicker">One connected service, from the table to the till</span>
          <h1>
            Waiter Tablet.<br />
            Kitchen KDS.<br />
            <em>Cashier & Admin.</em>
          </h1>
          <p>
            Order taken at the table goes straight to the Kitchen Display, alerts the Waiter when ready to serve,
            streams the bill to Cashier, and updates Manager & Admin analytics in real time.
          </p>
          <div className="pipeline-preview">
            <div className="pipeline-step">
              <Tablet size={18} />
              <div>
                <strong>1. Waiter Tablet</strong>
                <small>Punches table order & modifiers</small>
              </div>
            </div>
            <div className="pipeline-step">
              <ChefHat size={18} />
              <div>
                <strong>2. Kitchen KDS</strong>
                <small>Cooks items & marks order Ready</small>
              </div>
            </div>
            <div className="pipeline-step">
              <Bell size={18} />
              <div>
                <strong>3. Table Served & Bill</strong>
                <small>Waiter receives food & requests bill</small>
              </div>
            </div>
            <div className="pipeline-step">
              <CreditCard size={18} />
              <div>
                <strong>4. Cashier & Admin</strong>
                <small>80mm receipt, payment & live KPIs</small>
              </div>
            </div>
          </div>
        </div>
        <div className="story-bottom">
          <span>Every station updates live</span>
        </div>
      </section>
      <section className="login-panel">
        <div className="login-top">
          <span className="login-branch">
            <span className="live-dot" />
            Connected
          </span>
          <span>Staff sign in</span>
        </div>
        <div className="login-form-wrap">
          <div className="welcome-icon">
            <LockKeyhole size={25} />
          </div>
          <p className="login-eyebrow">Welcome back</p>
          <h2>Sign in to your station</h2>
          <p className="login-intro">
            {demoOn ? 'Choose a station below for instant access or sign in with your staff credentials.' : 'Sign in with the username and password your manager gave you.'}
          </p>
          {sessionEnded && (
            <div className="login-error" role="alert">
              You were signed out. Please sign in again to continue; orders already sent are safe.
            </div>
          )}

          {demoLocked && !demoRoles.length && (
            <form className="quick-station-box demo-unlock" onSubmit={unlockDemo}>
              <div className="quick-station-header">
                <Sparkles size={15} />
                <strong>Live Demo — enter the access code to open all stations</strong>
              </div>
              <div className="demo-unlock-row">
                <div className="login-input">
                  <LockKeyhole size={18} />
                  <input
                    aria-label="Demo access code"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="Demo access code"
                    required
                    maxLength={80}
                    value={demoCode}
                    onChange={event => setDemoCode(event.target.value)}
                  />
                </div>
                <button className="demo-unlock-btn" disabled={busy} type="submit">
                  Open demo <ArrowRight size={15} />
                </button>
              </div>
            </form>
          )}

          {demoRoles.length > 0 && (
            <div className="quick-station-box">
              <div className="quick-station-header">
                <Sparkles size={15} />
                <strong>Instant Station Launch (1-Click Role Access)</strong>
              </div>
              <div className="quick-station-grid">
                {demoRoles.map(item => (
                  <button
                    key={item.role}
                    type="button"
                    disabled={busy}
                    className={'quick-role-btn role-' + item.role}
                    onClick={() => void quickDemoSignIn(item.role)}
                  >
                    <div>
                      <strong>{item.role.toUpperCase()}</strong>
                      <span>{item.name}</span>
                      <small>{item.badge}</small>
                    </div>
                    <ArrowRight size={15} />
                  </button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={submit}>
            <label htmlFor="username">Username</label>
            <div className="login-input">
              <UserRound size={18} />
              <input
                id="username"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Your username"
                required
                maxLength={80}
                value={username}
                onChange={event => setUsername(event.target.value)}
              />
            </div>
            <label htmlFor="password">Password</label>
            <div className="login-input">
              <LockKeyhole size={18} />
              <input
                id="password"
                name="password"
                type={show ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Enter your password"
                required
                maxLength={72}
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
              <button
                type="button"
                aria-label={show ? 'Hide password' : 'Show password'}
                aria-pressed={show}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {error && (
              <div className="login-error" role="alert">
                {error}
              </div>
            )}
            <button className="login-submit" disabled={busy} type="submit">
              {busy ? 'Signing in…' : 'Sign in with password'}
              <ArrowRight size={18} />
            </button>
          </form>
          <div className="role-help">
            <ShieldCheck size={19} />
            <p>
              Your screen depends on your login: waiter, kitchen, cashier, store or admin.
              <br />
              <span>Forgot your password? Ask the owner to set a new one.</span>
            </p>
          </div>
        </div>
        <div className="login-bottom">
          <span>{appName}</span>
          <span>Restaurant management system</span>
        </div>
      </section>
    </main>
  )
}

/** Whether the server is the demo install. Known after the first answer from the server, before any screen is drawn. */
let demoInstall = false

/** Heading of the device notification for an alert; the alert's own sentence is the body. */
function alertTitle(event: RealtimeEvent) {
  switch (event.type) {
    case 'booking:reminder':
      return event.title || 'Booking'
    case 'order:waiter-called':
      return 'Pick up now'
    case 'order:cancelled':
      return 'Order cancelled'
    case 'order:created':
      return 'New order'
    case 'order:items-added':
      return 'Items added to an order'
    case 'order:advanced':
      return event.status === 'Ready' ? 'Order ready' : 'Kitchen update'
    case 'order:bill-requested':
      return 'Bill requested'
    case 'order:bill-printed':
      return 'Bill is ready at the counter'
    case 'order:paid':
      return 'Bill paid'
    case 'order:refunded':
      return 'Refund given'
    case 'menu:availability':
      return 'Dish availability'
    case 'cash:updated':
      return 'Cash drawer'
    case 'store:submitted':
      return 'Store request'
    case 'store:reviewed':
      return 'Store request answered'
    case 'hr:updated':
      return 'Staff records'
    default:
      return 'Restaurant alert'
  }
}

function AuthenticatedApp() {
  const [user, setUser] = useState<User | null>(null)
  const [demoRoles, setDemoRoles] = useState<DemoRoleOption[]>([])
  const [demoLocked, setDemoLocked] = useState(false)
  const [appName, setAppName] = useState('Bonwei')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [liveToast, setLiveToast] = useState<RealtimeEvent | null>(null)
  /** Recent alerts for this station, newest first, shown under the bell in the top bar. */
  const [alerts, setAlerts] = useState<RealtimeEvent[]>([])
  const [unread, setUnread] = useState(0)
  const [alertsOpen, setAlertsOpen] = useState(false)
  /** The sign-in ended while a screen was open; the sign-in page explains it once. */
  const [sessionEnded, setSessionEnded] = useState(false)
  /** Restaurants the owner can move between (empty for everyone else) and the one being worked in. */
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [branch, setBranch] = useState<BranchOption>({ id: 'main', name: '' })
  /** Name and logo of this branch, from its settings; refreshed whenever the settings change. */
  const [brand, setBrand] = useState<{ name: string; logo: string }>({ name: '', logo: '' })
  const [canNotify, setCanNotify] = useState(() => typeof Notification !== 'undefined' && Notification.permission === 'granted')
  const navigate = useNavigate()
  const location = useLocation()

  /**
   * Everything that must be settled before a screen is drawn for someone: this browser's cached menu and
   * orders belong to their branch (or are thrown away), and sample data is only ever used on the demo.
   */
  function enter(next: User) {
    const id = next.branch || 'main'
    claimBranchCache(id)
    setSession({ branch: id, demo: demoInstall })
    setSampleData(demoInstall)
    setBranch(current => (current.id === id ? current : { id, name: '' }))
    setUser(next)
  }

  /** Branch names for the top bar; the owner also gets the list to switch between. */
  function loadBranches() {
    request('me')
      .then(data => {
        if (data.branch) {
          setBranch(data.branch)
          // A new branch shows and prints its own name until its settings are saved.
          setBranchName(data.branch.name === 'Main branch' ? '' : data.branch.name || '')
        }
        setBranches(Array.isArray(data.branches) ? data.branches : [])
      })
      .catch(() => {})
  }

  useEffect(() => {
    let alive = true
    Promise.all([
      request('me').then(data => {
        if (!alive) return
        demoInstall = Boolean(data.demoMode)
        enter(data.user)
        if (data.branch) {
          setBranch(data.branch)
          // A new branch shows and prints its own name until its settings are saved.
          setBranchName(data.branch.name === 'Main branch' ? '' : data.branch.name || '')
        }
        setBranches(Array.isArray(data.branches) ? data.branches : [])
      }).catch(() => {}),
      request('demo-roles').then(data => {
        if (!alive) return
        demoInstall = demoInstall || Boolean(data.enabled)
        if (typeof data.appName === 'string' && data.appName) {
          setAppName(data.appName)
          document.title = data.appName
        }
        if (Array.isArray(data.roles)) setDemoRoles(data.roles)
        setDemoLocked(Boolean(data.locked))
      }).catch(() => {}),
    ]).finally(() => {
      if (alive) setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [])

  // The branch's own name and logo in the top bar, kept in step with its settings.
  useEffect(() => {
    if (!user) return
    const read = () => {
      try {
        const settings = loadDemoWorkspace().data.settings
        const logo = logoFor(settings.name, settings.logo)
        setBrand(current => (current.name === settings.name && current.logo === logo ? current : { name: settings.name, logo }))
      } catch {
        // The top bar simply keeps what it showed.
      }
    }
    read()
    const events = ['restaurant-payments-changed', 'restaurant-workspace-changed', 'storage']
    for (const name of events) window.addEventListener(name, read)
    return () => {
      for (const name of events) window.removeEventListener(name, read)
    }
  }, [user])

  useEffect(() => {
    if (!user) return
    return subscribeRealtime(event => {
      if (event.audience && !event.audience.includes(user.role)) return
      if (event.forUser && user.role === 'waiter' && event.forUser !== user.id) return
      // A cook placed on a station is not interrupted by new work for other stations.
      const mine = user.role === 'kitchen' ? assignedStations(savedStations(), user.id) : null
      const newWork = event.type === 'order:created' || event.type === 'order:items-added'
      if (mine && newWork && event.stations && !event.stations.some(id => id === MAIN_STATION || mine.includes(id))) return
      if (event.message) {
        setLiveToast(event)
        // Kept in the bell menu, so an alert missed while away from the screen can still be read.
        setAlerts(current => [event, ...current].slice(0, 30))
        setUnread(count => count + 1)
        // A Chrome notification too, so it is seen with the tablet on another tab or the screen dimmed.
        // The kitchen and waiter screens already send their own for the alerts they handle in detail.
        const own =
          (user.role === 'kitchen' && newWork) ||
          (user.role === 'waiter' && ['order:advanced', 'order:waiter-called', 'order:item-toggled'].includes(event.type))
        if (!own) alertDevice(alertTitle(event), event.message, 'restaurant-' + event.type)
        if (event.type === 'order:waiter-called' || event.type === 'order:cancelled') {
          playNotificationChime('ready')
          window.setTimeout(() => playNotificationChime('ready'), 450)
        } else if (event.type === 'order:advanced' && (event.status === 'Ready' || event.serveNow)) {
          playNotificationChime('ready')
        } else if (event.type === 'order:created' || event.type === 'order:items-added') {
          playNotificationChime('new')
        } else if (event.type === 'menu:availability') {
          playNotificationChime(event.status === 'available' ? 'ready' : 'bill')
        } else if (event.type === 'order:bill-printed') {
          playNotificationChime('ready')
          window.setTimeout(() => playNotificationChime('ready'), 450)
        } else if (event.type === 'order:bill-requested' || event.type === 'store:submitted' || event.type === 'hr:updated') {
          playNotificationChime('bill')
        }
      }
    })
  }, [user])

  // Booking reminders for the people who run the floor: 15 minutes before, at the booked time, and when the guest
  // is 15 minutes late. Worked out on each device from its own copy of the bookings and the clock, so nothing
  // depends on the server staying awake; each device shows each reminder once.
  useEffect(() => {
    if (!user || !['owner', 'manager', 'cashier'].includes(user.role)) return
    const check = () => {
      let due: ReturnType<typeof bookingReminders>
      try {
        due = bookingReminders(loadDemoWorkspace().data.records.reservations)
      } catch {
        return
      }
      if (!due.length) return
      const storeKey = 'restaurant.booking-reminders.' + (user.branch || 'main')
      let seen: string[] = []
      try {
        seen = JSON.parse(localStorage.getItem(storeKey) || '[]')
      } catch {
        seen = []
      }
      const fresh = due.filter(reminder => !seen.includes(reminder.key))
      if (!fresh.length) return
      try {
        localStorage.setItem(storeKey, JSON.stringify([...fresh.map(reminder => reminder.key), ...seen].slice(0, 300)))
      } catch {
        // Without storage the reminder may repeat after a reload; better than not showing it.
      }
      for (const reminder of fresh) {
        const event: RealtimeEvent = { type: 'booking:reminder', title: reminder.title, message: reminder.message, table: reminder.table, timestamp: new Date().toISOString() }
        setLiveToast(event)
        setAlerts(current => [event, ...current].slice(0, 30))
        setUnread(count => count + 1)
        alertDevice(reminder.title, reminder.message, 'restaurant-booking-' + reminder.key)
      }
      playNotificationChime('bill')
      window.setTimeout(() => playNotificationChime('bill'), 450)
    }
    // A moment after opening, so the screen has fetched today's bookings first.
    const first = window.setTimeout(check, 4000)
    const timer = window.setInterval(check, 30000)
    window.addEventListener('restaurant-workspace-changed', check)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(timer)
      window.removeEventListener('restaurant-workspace-changed', check)
    }
  }, [user])

  // A screen found out its sign-in is no longer valid: go back to the sign-in page and say why.
  useEffect(() => {
    const signedOut = () => {
      setUser(current => {
        if (current) setSessionEnded(true)
        return null
      })
    }
    window.addEventListener('restaurant-signed-out', signedOut)
    // Admin → Branches added, renamed or closed a branch: refresh the switcher.
    window.addEventListener('restaurant-branches-changed', loadBranches)
    return () => {
      window.removeEventListener('restaurant-signed-out', signedOut)
      window.removeEventListener('restaurant-branches-changed', loadBranches)
    }
  }, [])

  useEffect(() => {
    if (!liveToast) return
    const timer = window.setTimeout(() => setLiveToast(null), 6000)
    return () => clearTimeout(timer)
  }, [liveToast])

  async function turnOnNotifications() {
    const result = await enableDeviceAlerts()
    setCanNotify(result === 'granted')
    if (result === 'granted') alertDevice('Notifications are on', 'Alerts for this station will also show here.', 'restaurant-test')
    else setError(result === 'unsupported' ? 'This browser can not show notifications.' : 'Notifications are blocked. Allow them for this site in the browser settings.')
  }

  async function logout() {
    if (user?.hosted) {
      window.location.href = '/signout-with-chatgpt?return_to=/'
      return
    }
    try {
      await request('logout', {})
      setUser(null)
      setError('')
    } catch {
      setError('Logout failed. Please try again.')
    }
  }

  async function switchStationRole(role: Role, targetPath?: string) {
    try {
      const { user: switched } = await request('demo-switch', { role })
      enter(switched)
      setError('')
      navigate(targetPath || homes[switched.role as Role])
    } catch {
      setError('Could not switch station role.')
    }
  }

  if (loading) return <div className="auth-loading">Opening your connected restaurant workspace…</div>

  const navItems = [
    { path: '/waiter', label: 'Waiter', role: 'waiter' as Role, icon: Smartphone },
    { path: '/pos', label: 'POS', role: 'waiter' as Role, icon: Tablet },
    { path: '/kitchen', label: 'Kitchen', role: 'kitchen' as Role, icon: ChefHat },
    { path: '/cashier', label: 'Cashier', role: 'cashier' as Role, icon: CreditCard },
    { path: '/manager', label: 'Manager', role: 'manager' as Role, icon: Users },
    { path: '/admin', label: 'Admin', role: 'owner' as Role, icon: LayoutDashboard },
    { path: '/store', label: 'Store', role: 'store' as Role, icon: Warehouse },
  ]
  const shownBranch = brand.name || branch.name
  const alertTime = (event: RealtimeEvent) =>
    new Date(event.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
  /** Colour group of an alert: what kind of attention it needs. */
  const alertTone = (event: RealtimeEvent) =>
    event.type === 'order:waiter-called' || event.type === 'order:cancelled'
      ? 'urgent'
      : event.type === 'order:advanced' || event.type === 'order:paid'
      ? 'ok'
      : event.type === 'order:bill-requested' || event.type === 'store:submitted' || event.type === 'menu:availability'
      ? 'warn'
      : 'info'

  const protect = (roles: Role[], content: React.ReactNode) =>
    !user ? (
      <Navigate to="/login" replace />
    ) : !roles.includes(user.role) ? (
      <Navigate to={homes[user.role]} replace />
    ) : (
      <>
        <div className="session-bar">
          <span className={'session-brand' + (brand.logo ? ' has-logo' : '')} aria-hidden="true">
            {brand.logo ? <img src={brand.logo} alt="" /> : <UtensilsCrossed size={18} />}
          </span>
          {branches.length > 1 ? (
            <select
              className="session-branch"
              aria-label="Restaurant branch"
              value={branch.id}
              onChange={event => {
                void switchBranch(event.target.value).catch(() => setError('Could not switch branch.'))
              }}
            >
              {branches.map(option => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          ) : (
            shownBranch && <span className="session-branch-name">{shownBranch}</span>
          )}
          <div className="session-pipeline">
            {navItems.map(item => {
              const Icon = item.icon
              const isCurrent = location.pathname === item.path
              const canAccessDirectly =
                user.role === 'owner' ||
                user.role === 'manager' ||
                (item.path === '/waiter' && user.role === 'waiter') ||
                (item.path === '/pos' && ['waiter', 'cashier'].includes(user.role)) ||
                (item.path === '/kitchen' && user.role === 'kitchen') ||
                (item.path === '/cashier' && user.role === 'cashier') ||
                (item.path === '/store' && user.role === 'store')

              return canAccessDirectly ? (
                <Link
                  key={item.path}
                  to={item.path}
                  className={'session-nav-pill ' + (isCurrent ? 'active' : '')}
                >
                  <Icon size={13} />
                  <span>{item.label}</span>
                </Link>
              ) : demoRoles.length > 0 ? (
                <button
                  key={item.path}
                  type="button"
                  className={'session-nav-pill switch-pill ' + (isCurrent ? 'active' : '')}
                  onClick={() => void switchStationRole(item.role, item.path)}
                  title={`Switch role to ${item.role} and open ${item.label}`}
                >
                  <Icon size={13} />
                  <span>{item.label}</span>
                </button>
              ) : null
            })}
          </div>
          <div className="session-user-controls">
            <span className="session-live-badge" title="Connected to the restaurant server">
              <Radio size={13} /> Live
            </span>
            <div className="session-alerts">
              <button
                type="button"
                className={'session-bell' + (unread ? ' has-unread' : '')}
                aria-label={unread ? `${unread} new alerts` : 'Alerts'}
                aria-expanded={alertsOpen}
                onClick={() => {
                  setAlertsOpen(open => !open)
                  setUnread(0)
                }}
              >
                {unread ? <BellRing size={18} /> : <Bell size={18} />}
                {unread > 0 && <span className="session-bell-count">{unread > 9 ? '9+' : unread}</span>}
              </button>
              {alertsOpen && (
                <div className="session-alert-panel" role="dialog" aria-label="Recent alerts">
                  <div className="session-alert-head">
                    <strong>Alerts</strong>
                    {alerts.length > 0 && (
                      <button type="button" onClick={() => setAlerts([])}>
                        Clear all
                      </button>
                    )}
                    <button type="button" aria-label="Close alerts" onClick={() => setAlertsOpen(false)}>
                      ×
                    </button>
                  </div>
                  <label className="session-device">
                    This device (shown on the orders sent from it)
                    <input maxLength={40} defaultValue={deviceName()} placeholder="e.g. Tablet 1, Counter PC" onBlur={event => setDeviceName(event.target.value)} />
                  </label>
                  {!canNotify && typeof Notification !== 'undefined' && (
                    <button type="button" className="session-notify" onClick={() => void turnOnNotifications()}>
                      <BellRing size={16} /> Turn on notifications on this device
                    </button>
                  )}
                  {alerts.length === 0 ? (
                    <p className="session-alert-empty">Nothing yet. New orders, ready dishes and kitchen calls show up here.</p>
                  ) : (
                    <ul>
                      {alerts.map((event, index) => (
                        <li key={event.timestamp + index} className={'alert-' + alertTone(event)}>
                          <span className="session-alert-dot" aria-hidden="true" />
                          <div>
                            <p>{event.message}</p>
                            <small>
                              {alertTime(event)}
                              {event.actorName ? ' · ' + event.actorName : ''}
                            </small>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            {demoRoles.length > 0 && (
              <label className="role-switcher-label" title="Switch active staff role">
                <span>Role:</span>
                <select
                  aria-label="Switch active staff role"
                  value={user.role}
                  onChange={e => void switchStationRole(e.target.value as Role)}
                >
                  {demoRoles.map(r => (
                    <option key={r.role} value={r.role}>
                      {r.name} ({r.role.toUpperCase()})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!demoRoles.length && (
              <span className="session-user-tag">
                {user.name} · <strong>{user.role.toUpperCase()}</strong>
              </span>
            )}
            {error && <span role="alert" className="session-error">{error}</span>}
            <button className="session-logout-btn" onClick={logout} aria-label="Sign out">
              <LogOut size={16} /> <span>Sign out</span>
            </button>
          </div>
        </div>
        <AvailabilityBoard role={user.role} />
        <NotifyBanner on={canNotify} onEnabled={() => setCanNotify(true)} />
        {/* Not in the stock room: the store has nothing to do with tables. */}
        {user.role !== 'store' && location.pathname !== '/store' && <TodayBookings />}
        {liveToast && (
          <div
            className={'realtime-toast toast-' + liveToast.type.replace(':', '-') + ' tone-' + alertTone(liveToast)}
            role={liveToast.type === 'order:waiter-called' ? 'alert' : 'status'}
            aria-live={liveToast.type === 'order:waiter-called' ? 'assertive' : 'polite'}
          >
            <div className="realtime-toast-body">
              <span className="realtime-toast-icon">
                <BellRing size={18} />
              </span>
              <span>{liveToast.message}</span>
            </div>
            <button type="button" onClick={() => setLiveToast(null)} aria-label="Dismiss notification">
              ×
            </button>
          </div>
        )}
        {content}
      </>
    )

  return (
    <Routes>
      <Route
        path="/login"
        element={user ? <Navigate to={homes[user.role]} replace /> : <Login appName={appName} demoOn={demoRoles.length > 0 || demoLocked} sessionEnded={sessionEnded} onLogin={next => { setSessionEnded(false); enter(next); loadBranches() }} demoRoles={demoRoles} demoLocked={demoLocked} onDemoUnlock={roles => { setDemoRoles(roles); setDemoLocked(false) }} />}
      />
      <Route path="/manager" element={protect(['owner', 'manager'], <Manager />)} />
      <Route
        path="/cashier"
        element={protect(
          ['owner', 'manager', 'cashier'],
          <Cashier cashierName={user?.name} management={user?.role === 'owner' || user?.role === 'manager'} />
        )}
      />
      {/* Full-screen PIN pad for staff attendance, opened on a tablet signed in as owner or manager. */}
      <Route
        path="/attendance-kiosk"
        element={!user ? <Navigate to="/login" replace /> : ['owner', 'manager'].includes(user.role) ? <HrKiosk /> : <Navigate to={homes[user.role]} replace />}
      />
      <Route path="/store" element={protect(['owner', 'manager', 'store'], <Store />)} />
      <Route
        path="/pos"
        element={protect(
          ['owner', 'manager', 'cashier', 'waiter'],
          <App
            cashierName={user?.name}
            canBill={user?.role !== 'waiter'}
            management={user?.role === 'owner' || user?.role === 'manager'}
          />
        )}
      />
      <Route path="/admin" element={protect(['owner', 'manager'], <Admin role={user?.role === 'owner' ? 'owner' : 'manager'} />)} />
      <Route
        path="/waiter"
        element={protect(
          ['owner', 'manager', 'waiter'],
          <Waiter
            userId={user?.id}
            waiterName={user?.name}
            management={user?.role === 'owner' || user?.role === 'manager'}
          />
        )}
      />
      <Route
        path="/kitchen"
        element={protect(
          ['owner', 'manager', 'kitchen'],
          <Kitchen userId={user?.id} management={user?.role === 'owner' || user?.role === 'manager'} />
        )}
      />
      <Route path="*" element={<Navigate to={user ? homes[user.role] : '/login'} replace />} />
    </Routes>
  )
}

export default function Auth() {
  return (
    <BrowserRouter>
      <AuthenticatedApp />
    </BrowserRouter>
  )
}
