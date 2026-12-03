import { Router, type Request } from 'express'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { sameOrigin } from './web.js'
import { ordersRouter } from './orders.js'
import { whatsappRouter } from './whatsapp.js'
import { storeRouter } from './store.js'
import { hrRouter } from './hr.js'
import { staffRouter } from './staff.js'
import { SqliteSessionStore, closeStaffDatabase, staffDatabase } from './staff-store.js'
import { findForSignIn, listLogins, recordSignIn, sessionState } from './staff-service.js'
import { frontendOrigins } from './origins.js'
import { MAIN_BRANCH, getBranch, listBranches, usableBranch } from './branches.js'
import { branchRouter } from './branch-routes.js'
import session from 'express-session'
import connectPgSimple from 'connect-pg-simple'
import type { Pool } from 'pg'
import { compare } from 'bcryptjs'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'

export const roles = ['owner', 'manager', 'cashier', 'waiter', 'kitchen', 'store'] as const
/** `branch` is the restaurant the person is working in right now (missing on sign-ins from before branches). */
export type User = { id: string; name: string; role: typeof roles[number]; branch?: string }
declare module 'express-session' {
  interface SessionData {
    user?: User
  }
}

export const DEMO_STAFF_ACCOUNTS: Record<typeof roles[number], User & { username: string; badge: string }> = {
  owner: { id: 'local-owner', username: 'admin', name: 'Restaurant Admin', role: 'owner', badge: 'Full System & Admin' },
  manager: { id: 'demo-manager-1', username: 'manager', name: 'Bilal Ahmed (Manager)', role: 'manager', badge: 'Floor & Shift Control' },
  waiter: { id: 'demo-waiter-1', username: 'waiter', name: 'Ali Raza (Waiter)', role: 'waiter', badge: 'Tablet Order & Service' },
  kitchen: { id: 'demo-kitchen-1', username: 'kitchen', name: 'Chef Usman (Kitchen)', role: 'kitchen', badge: 'Kitchen Display (KDS)' },
  cashier: { id: 'demo-cashier-1', username: 'cashier', name: 'Sara Khan (Cashier)', role: 'cashier', badge: 'Counter & Billing' },
  store: { id: 'demo-store-1', username: 'store', name: 'Hamza Iqbal (Store Keeper)', role: 'store', badge: 'Store, Stock In & Issue' },
}

export const authRouter = Router()
let authPool: Pool | undefined
const localDemo =
  process.env.LOCAL_DEMO_AUTH === 'true' &&
  process.env.NODE_ENV !== 'production' &&
  process.env.HOST === '127.0.0.1' &&
  Boolean(process.env.DEMO_PASSWORD_HASH)
const sessionSecretSet = Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32)
const databaseConfigured = Boolean(process.env.DATABASE_URL && sessionSecretSet)
// Without PostgreSQL the restaurant still runs: logins (Admin → Staff Logins) and sessions live in data/staff.sqlite.
const localAccounts = !databaseConfigured && !localDemo && sessionSecretSet
const configured = databaseConfigured || localDemo || localAccounts

/**
 * Hosted demo (HOSTED_DEMO=true): the one-click station buttons also work on a public host, so the app can be
 * shown from any laptop or phone. It is a showcase with sample data, never a real restaurant: it is refused
 * when PostgreSQL staff accounts are configured. DEMO_ACCESS_CODE, when set, must be typed once per browser
 * before the buttons appear.
 */
const hostedDemo = process.env.HOSTED_DEMO === 'true' && localAccounts
const demoMode = localDemo || hostedDemo
const demoCode = hostedDemo ? (process.env.DEMO_ACCESS_CODE || '').trim() : ''
const DEMO_COOKIE = 'restaurant.demo'
const demoPass = (code: string) =>
  createHmac('sha256', process.env.SESSION_SECRET || '').update('demo-access:' + code).digest('hex')
const sameText = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
function demoUnlocked(req: Request): boolean {
  if (!demoCode) return true
  const cookie = (req.headers.cookie || '')
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(DEMO_COOKIE + '='))
  return Boolean(cookie) && sameText(cookie!.slice(DEMO_COOKIE.length + 1), demoPass(demoCode))
}
if (hostedDemo) {
  console.warn(
    'HOSTED DEMO MODE: one-click station logins are ON' +
      (demoCode ? ' (access code required).' : ' for anyone with the link. Set DEMO_ACCESS_CODE to protect it.')
  )
}

const cookie = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: process.env.NODE_ENV === 'production',
  maxAge: 8 * 60 * 60 * 1000,
}
/** The one session reader: the API uses it, and so does the live-event socket (realtime.ts). */
export let sessionMiddleware: ReturnType<typeof session> | undefined
if (databaseConfigured) {
  authPool = (await import('./db.js')).pool
  const Store = connectPgSimple(session)
  sessionMiddleware = session({
    name: 'restaurant.sid',
    secret: process.env.SESSION_SECRET!,
    resave: false,
    saveUninitialized: false,
    store: new Store({ pool: authPool, createTableIfMissing: true }),
    cookie,
  })
} else if (localDemo) {
  sessionMiddleware = session({
    name: 'restaurant.sid',
    secret:
      process.env.SESSION_SECRET ||
      (() => {
        throw new Error('SESSION_SECRET required')
      })(),
    resave: false,
    saveUninitialized: false,
    cookie: { ...cookie, secure: false },
  })
} else if (localAccounts) {
  sessionMiddleware = session({
    name: 'restaurant.sid',
    secret: process.env.SESSION_SECRET!,
    resave: false,
    saveUninitialized: false,
    store: new SqliteSessionStore(staffDatabase()),
    cookie,
  })
}
if (sessionMiddleware) authRouter.use(sessionMiddleware)
if (!configured) {
  console.error('STAFF LOGIN IS OFF: set SESSION_SECRET to a random secret of at least 32 characters, then restart.')
}

/**
 * Who a saved session belongs to right now, or why it is no longer good. Demo accounts have no saved login:
 * they exist only in demo mode, never on a real install.
 */
export function currentUser(user: User): { user: User } | { refused: string } {
  const state = sessionState(staffDatabase(), user.id)
  if (!state) {
    // PostgreSQL staff (older installs) have no row in the staff file either.
    if (!demoMode && !authPool) return { refused: 'Please sign in.' }
    return { user: { ...user, branch: usableBranch(staffDatabase(), user.branch) } }
  }
  if (!state.active) return { refused: 'This login has been blocked. Ask the owner.' }
  // Staff work where their login is placed. Only the owner chooses a branch, with the switch in the top bar.
  const branch = usableBranch(staffDatabase(), state.role === 'owner' ? user.branch || state.branch : state.branch)
  return { user: { ...user, role: state.role, name: state.name, branch } }
}

authRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

// A blocked login is signed out on its next request, and a changed role or name applies at once.
authRouter.use((req, res, next) => {
  const user = req.session?.user
  if (!user) {
    next()
    return
  }
  let now: ReturnType<typeof currentUser>
  try {
    now = currentUser(user)
  } catch {
    res.status(503).json({ error: 'Staff logins are unavailable. Try again shortly.' })
    return
  }
  if ('refused' in now) {
    const error = now.refused
    req.session.destroy(() => {
      res.status(401).json({ error })
    })
    return
  }
  Object.assign(user, now.user)
  next()
})

authRouter.use((req, res, next) => {
  if (!configured) {
    res.status(503).json({
      error: 'Staff login is not configured yet. Ask the owner to connect the database and create your account.',
    })
    return
  }
  if (
    req.method !== 'GET' &&
    !frontendOrigins.includes(req.headers.origin ?? '') &&
    !sameOrigin(req.headers.origin, req.headers.host)
  ) {
    res.status(403).json({ error: 'Request origin not allowed' })
    return
  }
  next()
})

authRouter.use(ordersRouter)
authRouter.use(whatsappRouter)
authRouter.use(storeRouter)
authRouter.use(hrRouter)
authRouter.use(staffRouter)
authRouter.use(branchRouter)

const loginSchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(72),
})

authRouter.get('/demo-roles', (req, res) => {
  const open = demoMode && demoUnlocked(req)
  res.json({
    // The name on the sign-in page, before anyone has signed in to a branch. Set APP_NAME to the company's name.
    appName: (process.env.APP_NAME || '').trim().slice(0, 60) || 'Bonwei',
    enabled: demoMode,
    // The demo is on, but this browser has not typed the access code yet.
    locked: demoMode && !open,
    roles: open ? Object.values(DEMO_STAFF_ACCOUNTS) : [],
  })
})

authRouter.post(
  '/demo-unlock',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    message: { error: 'Too many attempts. Try again in 15 minutes.' },
  }),
  (req, res) => {
    const parsed = z.object({ code: z.string().trim().min(1).max(80) }).safeParse(req.body)
    if (!demoCode || !parsed.success || !sameText(demoPass(parsed.data.code), demoPass(demoCode))) {
      res.status(401).json({ error: 'Wrong demo access code.' })
      return
    }
    res.cookie(DEMO_COOKIE, demoPass(demoCode), {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    })
    res.json({ roles: Object.values(DEMO_STAFF_ACCOUNTS) })
  }
)

authRouter.post('/demo-switch', (req, res, next) => {
  if (!demoMode) {
    res.status(403).json({ error: 'Demo role switching is only available in demo mode.' })
    return
  }
  if (!demoUnlocked(req)) {
    res.status(401).json({ error: 'Enter the demo access code first.' })
    return
  }
  const parsed = z.object({ role: z.enum(roles) }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Choose a valid staff role.' })
    return
  }
  const account = DEMO_STAFF_ACCOUNTS[parsed.data.role]
  // Switching station in the demo keeps the branch that was being looked at (read before the session is renewed).
  const branch = usableBranch(staffDatabase(), req.session.user?.branch)
  req.session.regenerate(error => {
    if (error) {
      next(error)
      return
    }
    req.session.user = { id: account.id, name: account.name, role: account.role, branch }
    req.session.save(err => (err ? next(err) : res.json({ user: req.session.user })))
  })
})

authRouter.post(
  '/login',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    // Only wrong passwords count: a whole branch signs in from one internet address at shift change.
    skipSuccessfulRequests: true,
    message: { error: 'Too many attempts. Try again in 15 minutes.' },
  }),
  async (req, res, next) => {
    const input = loginSchema.safeParse(req.body)
    if (!input.success) {
      res.status(400).json({ error: 'Enter a valid username and password.' })
      return
    }
    try {
      const uname = input.data.username.toLowerCase()
      const demoAccount = Object.values(DEMO_STAFF_ACCOUNTS).find(a => a.username === uname)
      // Logins made in Admin → Staff Logins come first; a blocked one is refused like a wrong password.
      const staffLogin = findForSignIn(staffDatabase(), uname)
      const result = staffLogin
        ? {
            rows: staffLogin.active
              ? [{ id: staffLogin.id, name: staffLogin.name, role: staffLogin.role, password_hash: staffLogin.passwordHash, branch: staffLogin.branch }]
              : [],
          }
        : authPool
        ? await authPool.query(
            'SELECT id, name, role, password_hash FROM staff_users WHERE username = $1 AND active = true',
            [uname]
          )
        : {
            // The built-in demo names sign in only on a local demo, with the demo password. Never on a real install.
            rows:
              localDemo && uname === (process.env.DEMO_USERNAME || 'admin').toLowerCase()
                ? [{ id: 'local-owner', name: 'Restaurant Admin', role: 'owner', password_hash: process.env.DEMO_PASSWORD_HASH }]
                : localDemo && demoAccount
                ? [{ id: demoAccount.id, name: demoAccount.name, role: demoAccount.role, password_hash: process.env.DEMO_PASSWORD_HASH }]
                : [],
          }
      const row = result.rows[0]
      // Unknown accounts follow the same expensive path, but the result of that comparison is never used.
      const matches = await compare(
        input.data.password,
        row?.password_hash || '$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW'
      )
      const valid = matches && Boolean(row?.password_hash)
      if (!row || !valid || !roles.includes(row.role)) {
        res.status(401).json({ error: 'Incorrect username or password.' })
        return
      }
      if (staffLogin) recordSignIn(staffDatabase(), staffLogin.id)
      req.session.regenerate(error => {
        if (error) {
          next(error)
          return
        }
        req.session.user = { id: row.id, name: row.name, role: row.role, branch: usableBranch(staffDatabase(), (row as { branch?: string }).branch) }
        req.session.save(error => (error ? next(error) : res.json({ user: req.session.user })))
      })
    } catch {
      res.status(503).json({ error: 'Login service unavailable. Please try again shortly.' })
    }
  }
)

authRouter.get('/me', (req, res) => {
  if (!req.session.user) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  const user = req.session.user
  const all = listBranches(staffDatabase()).filter(branch => branch.active)
  const current = getBranch(staffDatabase(), user.branch || MAIN_BRANCH)
  res.json({
    user,
    demoMode,
    branch: { id: current?.id || MAIN_BRANCH, name: current?.name || 'Main branch' },
    // The owner can move between restaurants; everyone else has just their own.
    branches: user.role === 'owner' ? all.map(branch => ({ id: branch.id, name: branch.name })) : [],
  })
})

/** The owner moves to another restaurant: every screen then shows that branch's menu, orders and money. */
authRouter.post('/branch', (req, res, next) => {
  const user = req.session.user
  if (!user) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  if (user.role !== 'owner') {
    res.status(403).json({ error: 'Only the owner can switch between branches.' })
    return
  }
  const wanted = (req.body as { branch?: unknown } | undefined)?.branch
  const branch = typeof wanted === 'string' ? getBranch(staffDatabase(), wanted) : undefined
  if (!branch?.active) {
    res.status(404).json({ error: 'That branch does not exist or is closed.' })
    return
  }
  user.branch = branch.id
  req.session.save(error => (error ? next(error) : res.json({ user, branch: { id: branch.id, name: branch.name } })))
})

authRouter.get('/admin/summary', (req, res) => {
  if (!req.session.user) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  if (!['owner', 'manager'].includes(req.session.user.role)) {
    res.status(403).json({ error: 'Admin access required.' })
    return
  }
  res.json({ demo: true, sales: 0, orders: 0, average: 0, tables: 12, staff: demoMode ? 5 : null })
})

/** Kitchen logins, so the admin can put each one on a kitchen station (Pizza, Grill, Bar…). No passwords. */
authRouter.get('/kitchen-logins', async (req, res) => {
  if (!req.session.user) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  if (!['owner', 'manager'].includes(req.session.user.role)) {
    res.status(403).json({ error: 'Admin access required.' })
    return
  }
  try {
    // A manager sees the kitchen screens of their own branch.
    const branch = req.session.user.branch || MAIN_BRANCH
    const rows: { id: string; name: string; username: string }[] = listLogins(staffDatabase()).filter(
      login => login.role === 'kitchen' && login.active && (login.branch || MAIN_BRANCH) === branch
    )
    if (authPool) {
      rows.push(...(await authPool.query("SELECT id, name, username FROM staff_users WHERE role = 'kitchen' AND active = true ORDER BY name")).rows)
    } else if (demoMode) {
      rows.push(DEMO_STAFF_ACCOUNTS.kitchen)
    }
    res.json({ logins: rows.map(row => ({ id: String(row.id), name: row.name, username: row.username })) })
  } catch {
    res.status(503).json({ error: 'Staff list unavailable. Please try again shortly.' })
  }
})

authRouter.post('/logout', (req, res, next) => {
  req.session.destroy(error => {
    if (error) {
      next(error)
      return
    }
    res.clearCookie('restaurant.sid', {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
    })
    res.sendStatus(204)
  })
})

export async function closeAuthDatabase() {
  closeStaffDatabase()
  await authPool?.end()
}
