import express, { Router, type Request, type Response } from 'express'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import {
  HrError,
  canUseHr,
  canSeePay,
  migrateHr,
  transaction,
  getSettings,
  getEmployees,
  getShifts,
  getLeaves,
  getAdjustments,
  getDevices,
  getPayrolls,
  attendance,
  computePayroll,
  finalizePayroll,
  markPayrollPaid,
  reopenPayroll,
  saveShift,
  saveEmployee,
  manualPunch,
  deletePunch,
  kioskPunch,
  addLeave,
  deleteLeave,
  addAdjustment,
  deleteAdjustment,
  saveSettings,
  saveDevice,
  seeDevice,
  importPunches,
  nowLocal,
  type Actor,
  type Employee,
} from './hr-service.js'
import { staffDatabase } from './staff-store.js'
import { syncEmployee } from './staff-service.js'

let db: DatabaseSync | undefined
function database() {
  if (!db) {
    const path = resolve(process.env.HR_DATABASE_PATH || 'data/hr.sqlite')
    mkdirSync(dirname(path), { recursive: true })
    db = new DatabaseSync(path)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
    migrateHr(db)
  }
  return db
}
export function closeHrDatabase() {
  db?.close()
  db = undefined
}

/** Just enough of an employee to give them a staff login (no pay or personal details). */
export function employeeBrief(id: string): { id: string; name: string; active: boolean } | undefined {
  const employee = getEmployees(database()).find(item => item.id === id)
  return employee ? { id: employee.id, name: employee.name, active: employee.active } : undefined
}

function fail(res: Response, error: unknown) {
  if (error instanceof HrError) {
    res.status(error.status).json({ error: error.message })
    return
  }
  console.error('HR request failed', error)
  res.status(503).json({ error: 'HR storage unavailable. Try again shortly.' })
}

// Salaries are for the owner only: managers get employees without pay fields.
const forActor = (actor: Actor, employees: Employee[]) =>
  canSeePay(actor) ? employees : employees.map(({ salaryCents: _s, bank: _b, ...rest }) => ({ ...rest, salaryCents: 0 }))

// ---------------------------------------------------------------- staff-facing API (/api/auth/hr/…)

export const hrRouter = Router()
const actorOf = (req: Request) => req.session.user as Actor
const text = (value: unknown) => (typeof value === 'string' ? value : '')

hrRouter.use('/hr', (req, res, next) => {
  const actor = req.session?.user as Actor | undefined
  if (!actor) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  if (!canUseHr(actor)) {
    res.status(403).json({ error: 'HR is for the owner and managers.' })
    return
  }
  res.setHeader('Cache-Control', 'no-store')
  next()
})

hrRouter.get('/hr/bootstrap', (req, res) => {
  try {
    const store = database()
    const actor = actorOf(req)
    const settings = getSettings(store)
    res.json({
      employees: forActor(actor, getEmployees(store)),
      shifts: getShifts(store),
      leaves: getLeaves(store),
      adjustments: canSeePay(actor) ? getAdjustments(store) : [],
      devices: getDevices(store),
      payrolls: canSeePay(actor) ? getPayrolls(store) : getPayrolls(store).map(p => ({ ...p, lines: [] })),
      settings,
      now: nowLocal(settings.timeZone),
      permissions: { pay: canSeePay(actor), deletePunch: actor.role === 'owner' },
    })
  } catch (error) {
    fail(res, error)
  }
})

hrRouter.get('/hr/attendance', (req, res) => {
  try {
    const from = text(req.query.from)
    const to = text(req.query.to)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) throw new HrError(400, 'Choose valid dates.')
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > 62) throw new HrError(400, 'Choose at most two months at a time.')
    res.json(attendance(database(), from, to))
  } catch (error) {
    fail(res, error)
  }
})

hrRouter.get('/hr/payroll', (req, res) => {
  try {
    const actor = actorOf(req)
    if (!canSeePay(actor)) throw new HrError(403, 'Payroll is for the owner only.')
    const month = text(req.query.month)
    const store = database()
    const saved = getPayrolls(store).find(p => p.month === month)
    res.json(saved ? { month, status: saved.status, lines: saved.lines, finalizedAt: saved.finalizedAt, paidAt: saved.paidAt } : { month, status: 'draft', lines: computePayroll(store, month) })
  } catch (error) {
    fail(res, error)
  }
})

/** All write actions in one place: each runs in a single transaction. */
const actions: Record<string, (store: DatabaseSync, actor: Actor, req: Request) => unknown> = {
  'shifts': (s, a, r) => saveShift(s, a, r.params.id ? String(r.params.id) : undefined, r.body),
  'employees': (s, a, r) => saveEmployee(s, a, r.params.id ? String(r.params.id) : undefined, r.body),
  'punches': (s, a, r) => manualPunch(s, a, r.body),
  'punches/delete': (s, a, r) => deletePunch(s, a, String(r.params.id)),
  'kiosk': (s, a, r) => kioskPunch(s, a, r.body),
  'leaves': (s, a, r) => addLeave(s, a, r.body),
  'leaves/delete': (s, a, r) => deleteLeave(s, a, String(r.params.id)),
  'adjustments': (s, a, r) => addAdjustment(s, a, r.body),
  'adjustments/delete': (s, a, r) => deleteAdjustment(s, a, String(r.params.id)),
  'settings': (s, a, r) => saveSettings(s, a, r.body),
  'devices': (s, a, r) => saveDevice(s, a, r.body),
  'import': (s, a, r) => {
    if (!canUseHr(a)) throw new HrError(403, 'Owner or manager access required.')
    const body = text((r.body as { text?: unknown })?.text)
    if (!body.trim()) throw new HrError(400, 'The file is empty.')
    if (body.length > 5_000_000) throw new HrError(400, 'File too large (max 5 MB).')
    return importPunches(s, body, 'import', '', a.name)
  },
  'payroll/finalize': (s, a, r) => finalizePayroll(s, a, String(r.params.id)),
  'payroll/paid': (s, a, r) => markPayrollPaid(s, a, String(r.params.id)),
  'payroll/reopen': (s, a, r) => reopenPayroll(s, a, String(r.params.id)),
}

hrRouter.post(['/hr/:kind', '/hr/:kind/:id', '/hr/:kind/:id/:action'], express.json({ limit: '6mb' }), (req, res) => {
  const kind = String(req.params.kind)
  const action = req.params.action ? `${kind}/${req.params.action}` : kind
  const handler = actions[action] || (req.params.id && !req.params.action ? actions[kind] : undefined)
  if (!handler) {
    res.status(404).json({ error: 'Unknown HR action.' })
    return
  }
  try {
    const store = database()
    const result = transaction(store, () => handler(store, actorOf(req), req))
    if (handler === actions.employees) {
      // Someone marked as left can no longer sign in; a corrected name follows to their login.
      try {
        syncEmployee(staffDatabase(), result as Employee)
      } catch (error) {
        console.error('Could not update the staff login for an employee', error)
      }
    }
    res.json({ ok: true, result: result ?? null })
  } catch (error) {
    fail(res, error)
  }
})

// ---------------------------------------------------------------- attendance devices: ZKTeco ADMS / "Push" protocol

/**
 * ZKTeco devices with ADMS (Comm → Cloud Server Setting) call these URLs on their own.
 * A new device shows up in Admin → HR → Devices and must be approved before its punches are accepted.
 * Responses are plain text, as the devices expect.
 */
// Mounted at /iclock only, so this plain-text body parser never touches the JSON API.
export const iclockRouter = Router()
iclockRouter.use(express.text({ type: () => true, limit: '5mb' }))

const sn = (req: Request) => text(req.query.SN).trim().slice(0, 40)
const plain = (res: Response, body: string) => res.type('text/plain').send(body)

iclockRouter.get('/cdata', (req, res) => {
  const serial = sn(req)
  if (!serial) return plain(res, 'ERROR: SN required')
  try {
    seeDevice(database(), serial)
  } catch {
    return plain(res, 'ERROR')
  }
  plain(
    res,
    [
      `GET OPTION FROM: ${serial}`,
      'ATTLOGStamp=None',
      'OPERLOGStamp=9999',
      'ATTPHOTOStamp=None',
      'ErrorDelay=30',
      'Delay=10',
      'TransTimes=00:00;14:05',
      'TransInterval=1',
      'TransFlag=TransData AttLog',
      'Realtime=1',
      'Encrypt=None',
    ].join('\n')
  )
})

iclockRouter.post('/cdata', (req, res) => {
  const serial = sn(req)
  if (!serial) return plain(res, 'ERROR: SN required')
  try {
    const store = database()
    const device = seeDevice(store, serial)
    const table = text(req.query.table).toUpperCase()
    const body = typeof req.body === 'string' ? req.body : ''
    // Only attendance from approved devices is kept; other tables (user info, logs) are acknowledged and ignored.
    if (table === 'ATTLOG' && device.approved) {
      const result = transaction(store, () => importPunches(store, body, 'device', serial))
      return plain(res, `OK: ${result.read}`)
    }
    plain(res, 'OK')
  } catch (error) {
    console.error('Device upload failed', error)
    plain(res, 'ERROR')
  }
})

iclockRouter.get('/getrequest', (req, res) => {
  if (sn(req)) {
    try {
      seeDevice(database(), sn(req))
    } catch {
      // ignore
    }
  }
  plain(res, 'OK')
})
iclockRouter.post('/devicecmd', (_req, res) => plain(res, 'OK'))
