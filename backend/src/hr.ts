import express, { Router, type Request, type Response } from 'express'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { networkInterfaces } from 'node:os'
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
import { MAIN_BRANCH, branchPath, listBranches } from './branches.js'
import { broadcastEvent } from './realtime.js'
import { addDocument, documentCounts, getDocument, listDocuments, migrateDocuments, removeDocument, sniffDocument } from './hr-documents.js'

// Each branch has its own staff register, attendance and payroll.
const handles = new Map<string, DatabaseSync>()
function database(branch: string) {
  let db = handles.get(branch)
  if (!db) {
    const path = branchPath(branch, 'HR_DATABASE_PATH', 'hr.sqlite')
    mkdirSync(dirname(path), { recursive: true })
    db = new DatabaseSync(path)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
    migrateHr(db)
    migrateDocuments(db)
    handles.set(branch, db)
  }
  return db
}
export function closeHrDatabase() {
  for (const db of handles.values()) db.close()
  handles.clear()
}
/** The restaurant the signed-in person is working in. */
const branchOf = (req: Request) => req.session.user?.branch || MAIN_BRANCH

/** Just enough of an employee to give them a staff login (no pay or personal details). */
export function employeeBrief(id: string, branch: string = MAIN_BRANCH): { id: string; name: string; active: boolean } | undefined {
  const employee = getEmployees(database(branch)).find(item => item.id === id)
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

/**
 * Where an attendance machine on the same network finds this server, for the "connect the machine" steps:
 * the port, the computer's own addresses, and whether the server answers other devices at all (HOST).
 */
function networkInfo() {
  const host = process.env.HOST || '127.0.0.1'
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter(entry => entry && entry.family === 'IPv4' && !entry.internal)
    .map(entry => entry!.address)
  return { port: Number(process.env.PORT) || 3001, open: !['127.0.0.1', 'localhost', '::1'].includes(host), addresses }
}

hrRouter.get('/hr/bootstrap', (req, res) => {
  try {
    const store = database(branchOf(req))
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
      network: networkInfo(),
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
    res.json(attendance(database(branchOf(req)), from, to))
  } catch (error) {
    fail(res, error)
  }
})

hrRouter.get('/hr/payroll', (req, res) => {
  try {
    const actor = actorOf(req)
    if (!canSeePay(actor)) throw new HrError(403, 'Payroll is for the owner only.')
    const month = text(req.query.month)
    const store = database(branchOf(req))
    const saved = getPayrolls(store).find(p => p.month === month)
    res.json(saved ? { month, status: saved.status, lines: saved.lines, finalizedAt: saved.finalizedAt, paidAt: saved.paidAt } : { month, status: 'draft', lines: computePayroll(store, month) })
  } catch (error) {
    fail(res, error)
  }
})

// ---------------------------------------------------------------- employee documents (ID card, contract, photo…)

/** An alert (and Chrome notification) on the owner's and managers' screens. Never carries pay or bank details. */
const tellAdmins = (req: Request, message: string) => {
  const actor = actorOf(req)
  broadcastEvent({ branch: branchOf(req), type: 'hr:updated', audience: ['owner', 'manager'], actorName: actor.name, actorRole: actor.role, message })
}
const nameOf = (store: DatabaseSync, employeeId: string) => getEmployees(store).find(employee => employee.id === employeeId)?.name || 'an employee'

/** Files sit next to the branch's HR database, in their own folder. */
const documentDir = (branch: string) => {
  const dir = join(dirname(branchPath(branch, 'HR_DATABASE_PATH', 'hr.sqlite')), 'hr-documents')
  mkdirSync(dir, { recursive: true })
  return dir
}

hrRouter.get('/hr/employee-documents', (req, res) => {
  try {
    const store = database(branchOf(req))
    const employeeId = text(req.query.employeeId)
    res.json(employeeId ? { documents: listDocuments(store, employeeId) } : { counts: documentCounts(store) })
  } catch (error) {
    fail(res, error)
  }
})

/** The file is the request body itself; what it is (kind, title) travels in the address. */
hrRouter.post(
  '/hr/employee-documents/:employeeId',
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], limit: '8mb' }),
  async (req, res) => {
    try {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
      const kind = sniffDocument(body)
      if (!kind) throw new HrError(400, 'Only photos (JPG, PNG, WebP) and PDF files can be uploaded, up to 8 MB.')
      const branch = branchOf(req)
      const store = database(branch)
      const document = addDocument(
        store,
        actorOf(req),
        { employeeId: String(req.params.employeeId), kind: text(req.query.kind), title: text(req.query.title) },
        { ...kind, size: body.length }
      )
      try {
        await writeFile(join(documentDir(branch), document.fileName), body, { flag: 'wx' })
      } catch (error) {
        // No file, no record: a document that can not be opened must not be listed.
        removeDocument(store, actorOf(req), document.id)
        throw error
      }
      tellAdmins(req, `${document.title} added to ${nameOf(store, document.employeeId)}'s documents by ${actorOf(req).name}`)
      res.status(201).json({ document })
    } catch (error) {
      fail(res, error)
    }
  }
)

hrRouter.get('/hr/employee-documents/:id/file', (req, res) => {
  try {
    const branch = branchOf(req)
    const document = getDocument(database(branch), String(req.params.id))
    if (!document || !existsSync(join(documentDir(branch), document.fileName))) throw new HrError(404, 'Document not found.')
    res.setHeader('Content-Type', document.mime)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    // Shown in the browser (photo or PDF viewer), never run: the type was checked from the file's content.
    res.setHeader('Content-Disposition', 'inline; filename="' + document.fileName + '"')
    res.setHeader('Cache-Control', 'private, no-store')
    res.sendFile(document.fileName, { root: documentDir(branch), dotfiles: 'deny' })
  } catch (error) {
    fail(res, error)
  }
})

hrRouter.post('/hr/employee-documents/:id/delete', async (req, res) => {
  try {
    const branch = branchOf(req)
    const document = removeDocument(database(branch), actorOf(req), String(req.params.id))
    await rm(join(documentDir(branch), document.fileName), { force: true })
    res.json({ ok: true })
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
    const store = database(branchOf(req))
    const before = handler === actions.employees && req.params.id ? getEmployees(store).find(employee => employee.id === String(req.params.id)) : undefined
    const result = transaction(store, () => handler(store, actorOf(req), req))
    if (handler === actions.employees) {
      const employee = result as Employee
      const job = employee.designation ? ` (${employee.designation})` : ''
      // Ordinary edits stay quiet; joining, leaving and coming back are what the owner wants to hear about.
      if (!before) tellAdmins(req, `New employee added: ${employee.name}${job} by ${actorOf(req).name}`)
      else if (before.active && !employee.active) tellAdmins(req, `${employee.name}${job} marked as left by ${actorOf(req).name}`)
      else if (!before.active && employee.active) tellAdmins(req, `${employee.name}${job} brought back by ${actorOf(req).name}`)
      // Someone marked as left can no longer sign in; a corrected name follows to their login.
      try {
        syncEmployee(staffDatabase(), result as Employee, branchOf(req))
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
// A machine sends its punches in small batches; 1 MB is already some 30,000 lines.
iclockRouter.use(express.text({ type: () => true, limit: '1mb' }))

const sn = (req: Request) => text(req.query.SN).trim().slice(0, 40)

/**
 * A machine only knows the server's address, not which restaurant it hangs in. So: once a branch has approved
 * a serial number, that machine belongs to that branch. Until then it is shown as "new" in every open branch,
 * and the branch whose manager approves it gets it.
 */
function deviceStores(serial: string): { store: DatabaseSync; approved: boolean }[] {
  const branches = listBranches(staffDatabase()).filter(branch => branch.active)
  const owners = branches.filter(branch => getDevices(database(branch.id)).some(device => device.sn === serial && device.approved))
  if (owners.length) return [{ store: database(owners[0].id), approved: true }]
  return branches.map(branch => ({ store: database(branch.id), approved: false }))
}
const seeEverywhere = (serial: string) => deviceStores(serial).map(target => ({ ...target, device: seeDevice(target.store, serial) }))
const plain = (res: Response, body: string) => res.type('text/plain').send(body)

iclockRouter.get('/cdata', (req, res) => {
  const serial = sn(req)
  if (!serial) return plain(res, 'ERROR: SN required')
  try {
    seeEverywhere(serial)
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
    const [{ store, device }] = seeEverywhere(serial)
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
      seeEverywhere(sn(req))
    } catch {
      // ignore
    }
  }
  plain(res, 'OK')
})
iclockRouter.post('/devicecmd', (_req, res) => plain(res, 'OK'))
