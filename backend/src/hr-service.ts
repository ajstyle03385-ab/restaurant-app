import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

/**
 * HR: employees, shifts, attendance (from a ZKTeco device, a PIN kiosk, a USB file or manual entry),
 * leaves, advances/bonuses and monthly payroll.
 *
 * All times are the restaurant's local wall-clock time ("YYYY-MM-DD HH:MM:SS"), exactly as attendance devices
 * record them, so no time-zone maths is needed. Money is integer cents (paisa).
 */

export class HrError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

export type Actor = { id: string; name: string; role: string }
export const canUseHr = (actor?: Actor) => Boolean(actor && ['owner', 'manager'].includes(actor.role))
export const canSeePay = (actor?: Actor) => actor?.role === 'owner'

// ---------------------------------------------------------------- types

export type Shift = {
  id: string
  name: string
  start: string // HH:MM
  end: string // HH:MM, earlier than start = ends next day
  graceMin: number
  /** Late by more than this many minutes counts as a half day. 0 = never. */
  halfDayLateMin: number
  /** 0 = Sunday … 6 = Saturday */
  offDays: number[]
  active: boolean
}

export type Employee = {
  id: string
  code: string
  name: string
  designation: string
  phone: string
  /** User ID / PIN on the attendance device and the kiosk. */
  pin: string
  shiftId: string
  salaryType: 'monthly' | 'daily' | 'hourly'
  salaryCents: number
  overtime: boolean
  joinDate: string // YYYY-MM-DD
  active: boolean
  /** Full staff profile (most staff never get a software login; this is their HR record). */
  profile?: EmployeeProfile
  /** Owner-only: how the salary is paid. Hidden from managers. */
  bank?: EmployeeBank
}

export type EmployeeProfile = {
  guardianName: string
  idNumber: string
  birthDate: string
  gender: '' | 'male' | 'female' | 'other'
  address: string
  department: string
  employmentType: 'permanent' | 'contract' | 'daily-wage' | 'part-time' | 'probation'
  emergencyName: string
  emergencyPhone: string
  emergencyRelation: string
  leftDate: string
  notes: string
}
export type EmployeeBank = { method: 'cash' | 'bank' | 'mobile-wallet'; bankName: string; accountTitle: string; accountNumber: string }

const EMPTY_PROFILE: EmployeeProfile = {
  guardianName: '',
  idNumber: '',
  birthDate: '',
  gender: '',
  address: '',
  department: '',
  employmentType: 'permanent',
  emergencyName: '',
  emergencyPhone: '',
  emergencyRelation: '',
  leftDate: '',
  notes: '',
}

export type Punch = { id: string; employeeId: string; pin: string; at: string; source: 'device' | 'kiosk' | 'manual' | 'import'; device: string; note: string; by: string }
export type Leave = { id: string; employeeId: string; date: string; kind: 'paid' | 'unpaid' | 'sick'; note: string; by: string }
export type Adjustment = { id: string; employeeId: string; month: string; kind: 'bonus' | 'deduction' | 'advance'; amountCents: number; note: string; by: string; at: string; /** Set on an advance the payroll moved here because that month's pay could not cover it. */ carriedFrom?: string }
export type Device = { sn: string; name: string; approved: boolean; lastSeen: string; lastPunch: string }

export type HrSettings = {
  timeZone: string
  /** Monthly salary ÷ this = one day's pay. 30 is common; 0 = number of days in that month. */
  dayBasis: number
  /** Every N late arrivals cut one day's pay. 0 = no cut. */
  latesPerDayCut: number
  /** Overtime only counts after this many minutes past shift end. */
  overtimeAfterMin: number
  overtimeRate: number
}

export type PayrollRecord = { month: string; status: 'final' | 'paid'; lines: PayLine[]; finalizedBy: string; finalizedAt: string; paidAt?: string }

const DEFAULT_SETTINGS: HrSettings = { timeZone: 'Asia/Karachi', dayBasis: 30, latesPerDayCut: 3, overtimeAfterMin: 30, overtimeRate: 1 }

// ---------------------------------------------------------------- storage

export function migrateHr(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hr_docs (key TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hr_punches (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL DEFAULT '',
      pin TEXT NOT NULL,
      at TEXT NOT NULL,
      source TEXT NOT NULL,
      device TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      by_name TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS hr_punches_unique ON hr_punches (pin, at);
    CREATE INDEX IF NOT EXISTS hr_punches_at ON hr_punches (at);
  `)
}

function readDoc<T>(db: DatabaseSync, key: string, fallback: T): T {
  const row = db.prepare('SELECT data FROM hr_docs WHERE key = ?').get(key) as { data: string } | undefined
  if (!row) return fallback
  try {
    return JSON.parse(row.data) as T
  } catch {
    return fallback
  }
}
function writeDoc(db: DatabaseSync, key: string, value: unknown) {
  db.prepare('INSERT INTO hr_docs (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data').run(key, JSON.stringify(value))
}

export const getSettings = (db: DatabaseSync): HrSettings => ({ ...DEFAULT_SETTINGS, ...readDoc<Partial<HrSettings>>(db, 'settings', {}) })
export const getEmployees = (db: DatabaseSync) => readDoc<Employee[]>(db, 'employees', [])
export const getShifts = (db: DatabaseSync) => readDoc<Shift[]>(db, 'shifts', [])
export const getLeaves = (db: DatabaseSync) => readDoc<Leave[]>(db, 'leaves', [])
export const getAdjustments = (db: DatabaseSync) => readDoc<Adjustment[]>(db, 'adjustments', [])
export const getDevices = (db: DatabaseSync) => readDoc<Device[]>(db, 'devices', [])
export const getPayrolls = (db: DatabaseSync) => readDoc<PayrollRecord[]>(db, 'payrolls', [])

/** The last day someone who has left is paid for; '' while they still work here. */
const lastDay = (employee: Employee) => (employee.active ? '' : employee.profile?.leftDate || '')
/** In the books for a period that starts on `from`: working now, or left on or after its first day. */
const onRegister = (employee: Employee, from: string) => employee.active || lastDay(employee) >= from
const nextMonth = (month: string) => addDays(`${month}-${String(daysInMonth(month)).padStart(2, '0')}`, 1).slice(0, 7)

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new HrError(400, (issue?.path.length ? issue.path.join('.') + ': ' : '') + (issue?.message || 'Invalid data'))
  }
  return result.data
}

// ---------------------------------------------------------------- time helpers (local wall clock)

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const DATETIME = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/

/** Minutes since 1970 for a local wall-clock string — only used for differences. */
export const toMin = (at: string) => {
  const [d, t = '00:00:00'] = at.split(' ')
  const [y, m, day] = d.split('-').map(Number)
  const [h, min, s = 0] = t.split(':').map(Number)
  return Math.floor(Date.UTC(y, m - 1, day, h, min, s) / 60000)
}
export const fromMin = (minutes: number) => {
  const d = new Date(minutes * 60000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:00`
}
export const addDays = (date: string, days: number) => fromMin(toMin(date) + days * 1440).slice(0, 10)
export const weekday = (date: string) => new Date(toMin(date) * 60000).getUTCDay()
export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()

/** Current local time in the restaurant's time zone, as "YYYY-MM-DD HH:MM:SS". */
export function nowLocal(timeZone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const get = (type: string) => parts.find(p => p.type === type)?.value || '00'
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

// ---------------------------------------------------------------- daily attendance

export type DayStatus = 'present' | 'late' | 'half-day' | 'absent' | 'leave' | 'unpaid-leave' | 'off' | 'not-joined' | 'pending' | 'future'

export type DayRecord = {
  employeeId: string
  date: string
  status: DayStatus
  in?: string
  out?: string
  workedMin: number
  lateMin: number
  earlyMin: number
  overtimeMin: number
  missingOut: boolean
  punches: number
  leaveKind?: Leave['kind']
}

/**
 * One employee, one day. First punch = check-in, last punch = check-out. Punches are taken from 4 hours before the
 * shift starts until 8 hours after it ends, so night shifts that end after midnight work too.
 */
export function computeDay(employee: Employee, shift: Shift | undefined, date: string, punches: Punch[], leaves: Leave[], settings: HrSettings, now: string): DayRecord {
  const base: DayRecord = { employeeId: employee.id, date, status: 'absent', workedMin: 0, lateMin: 0, earlyMin: 0, overtimeMin: 0, missingOut: false, punches: 0 }
  if (date < employee.joinDate) return { ...base, status: 'not-joined' }
  // Days after someone left are not theirs: unpaid, and never counted as absent.
  const left = lastDay(employee)
  if (left && date > left) return { ...base, status: 'not-joined' }
  const today = now.slice(0, 10)
  if (date > today) return { ...base, status: 'future' }

  const startMin = shift ? toMin(`${date} ${shift.start}`) : toMin(`${date} 00:00`)
  let endMin = shift ? toMin(`${date} ${shift.end}`) : toMin(`${date} 23:59`)
  if (endMin <= startMin) endMin += 1440
  const windowFrom = shift ? startMin - 240 : startMin
  const windowTo = shift ? endMin + 480 : endMin
  const mine = punches
    .filter(p => p.employeeId === employee.id)
    .map(p => toMin(p.at))
    .filter(m => m >= windowFrom && m <= windowTo)
    .sort((a, b) => a - b)

  const leave = leaves.find(l => l.employeeId === employee.id && l.date === date)
  const isOff = shift ? shift.offDays.includes(weekday(date)) : false

  if (!mine.length) {
    if (leave) return { ...base, status: leave.kind === 'unpaid' ? 'unpaid-leave' : 'leave', leaveKind: leave.kind }
    if (isOff) return { ...base, status: 'off' }
    if (toMin(now) < endMin) return { ...base, status: 'pending' }
    return base
  }

  const inMin = mine[0]
  const outMin = mine.length > 1 && mine[mine.length - 1] - inMin >= 1 ? mine[mine.length - 1] : undefined
  const workedMin = outMin ? outMin - inMin : 0
  const lateMin = shift && inMin > startMin + shift.graceMin ? inMin - startMin : 0
  const earlyMin = shift && outMin && outMin < endMin ? endMin - outMin : 0
  const overtimeMin = shift && employee.overtime && outMin && outMin > endMin + settings.overtimeAfterMin ? outMin - endMin : 0
  const shiftLen = endMin - startMin
  let status: DayStatus = lateMin > 0 ? 'late' : 'present'
  if (shift && shift.halfDayLateMin > 0 && lateMin > shift.halfDayLateMin) status = 'half-day'
  // Left with less than half the shift worked.
  if (shift && outMin && workedMin < shiftLen / 2) status = 'half-day'
  // On an off day, any attendance is extra work: count it all as overtime.
  const offDayOvertime = isOff && employee.overtime && outMin ? workedMin : 0
  return {
    ...base,
    status: isOff ? 'present' : status,
    in: fromMin(inMin),
    out: outMin !== undefined ? fromMin(outMin) : undefined,
    workedMin,
    lateMin: isOff ? 0 : lateMin,
    earlyMin: isOff ? 0 : earlyMin,
    overtimeMin: isOff ? offDayOvertime : overtimeMin,
    missingOut: outMin === undefined && toMin(now) > endMin,
    punches: mine.length,
  }
}

export function punchesBetween(db: DatabaseSync, from: string, to: string): Punch[] {
  return (
    db
      .prepare('SELECT * FROM hr_punches WHERE at >= ? AND at < ? ORDER BY at')
      .all(addDays(from, -1) + ' 00:00:00', addDays(to, 2) + ' 00:00:00') as Array<Record<string, string>>
  ).map(row => ({
    id: row.id,
    employeeId: row.employee_id,
    pin: row.pin,
    at: row.at,
    source: row.source as Punch['source'],
    device: row.device,
    note: row.note,
    by: row.by_name,
  }))
}

export function attendance(db: DatabaseSync, from: string, to: string, now?: string) {
  const settings = getSettings(db)
  const at = now || nowLocal(settings.timeZone)
  const shifts = getShifts(db)
  const leaves = getLeaves(db)
  const punches = punchesBetween(db, from, to)
  const days: DayRecord[] = []
  // Someone who left during the period stays in it up to their last day, so their final pay can be worked out.
  for (const employee of getEmployees(db).filter(e => onRegister(e, from))) {
    const shift = shifts.find(s => s.id === employee.shiftId)
    for (let date = from; date <= to; date = addDays(date, 1)) days.push(computeDay(employee, shift, date, punches, leaves, settings, at))
  }
  return { days, punches: punches.filter(p => p.at.slice(0, 10) >= from && p.at.slice(0, 10) <= to), now: at }
}

// ---------------------------------------------------------------- payroll

export type PayLine = {
  employeeId: string
  name: string
  code: string
  salaryType: Employee['salaryType']
  salaryCents: number
  dailyRateCents: number
  present: number
  late: number
  halfDays: number
  absent: number
  unpaidLeave: number
  paidLeave: number
  offDays: number
  notJoined: number
  workedHours: number
  overtimeHours: number
  baseCents: number
  absentCutCents: number
  lateCutCents: number
  overtimeCents: number
  bonusCents: number
  deductionCents: number
  advanceCents: number
  netCents: number
  /** Advances and deductions the month's pay could not cover. Finalising moves it to the next month as an advance. */
  carryCents: number
  /** Last working day, for someone who left during or after this month. */
  leftDate?: string
}

const round = (n: number) => Math.round(n)

/** Monthly pay for everyone in the books that month (also those who left during it), from attendance up to today or the month's end. */
export function computePayroll(db: DatabaseSync, month: string, now?: string): PayLine[] {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new HrError(400, 'Choose a month.')
  const settings = getSettings(db)
  const at = now || nowLocal(settings.timeZone)
  const from = `${month}-01`
  const to = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`
  const { days } = attendance(db, from, to, at)
  const shifts = getShifts(db)
  const adjustments = getAdjustments(db).filter(a => a.month === month)
  const basis = settings.dayBasis > 0 ? settings.dayBasis : daysInMonth(month)

  return getEmployees(db)
    .filter(e => onRegister(e, from))
    .map(employee => {
      const mine = days.filter(d => d.employeeId === employee.id && d.status !== 'future' && d.status !== 'pending')
      const count = (status: DayStatus) => mine.filter(d => d.status === status).length
      const shift = shifts.find(s => s.id === employee.shiftId)
      let shiftHours = 8
      if (shift) {
        let len = toMin(`2000-01-01 ${shift.end}`) - toMin(`2000-01-01 ${shift.start}`)
        if (len <= 0) len += 1440
        shiftHours = len / 60
      }
      const workedHours = mine.reduce((sum, d) => sum + d.workedMin, 0) / 60
      const overtimeHours = mine.reduce((sum, d) => sum + d.overtimeMin, 0) / 60
      const present = count('present') + count('late')
      const late = mine.filter(d => d.lateMin > 0).length
      const halfDays = count('half-day')
      const absent = count('absent')
      const unpaidLeave = count('unpaid-leave')
      const paidLeave = count('leave')
      const offDays = count('off')
      const notJoined = count('not-joined')

      let dailyRate = 0
      let base = 0
      let absentCut = 0
      let lateCut = 0
      if (employee.salaryType === 'monthly') {
        dailyRate = employee.salaryCents / basis
        base = employee.salaryCents
        absentCut = (absent + unpaidLeave + notJoined + halfDays * 0.5) * dailyRate
        lateCut = settings.latesPerDayCut > 0 ? Math.floor(late / settings.latesPerDayCut) * dailyRate : 0
      } else if (employee.salaryType === 'daily') {
        dailyRate = employee.salaryCents
        base = (present + halfDays * 0.5 + paidLeave) * dailyRate
        lateCut = settings.latesPerDayCut > 0 ? Math.floor(late / settings.latesPerDayCut) * dailyRate : 0
      } else {
        dailyRate = employee.salaryCents * shiftHours
        base = workedHours * employee.salaryCents
      }
      const hourly = employee.salaryType === 'hourly' ? employee.salaryCents : dailyRate / shiftHours
      const overtime = employee.overtime ? overtimeHours * hourly * settings.overtimeRate : 0
      const mineAdj = adjustments.filter(a => a.employeeId === employee.id)
      const sum = (kind: Adjustment['kind']) => mineAdj.filter(a => a.kind === kind).reduce((s, a) => s + a.amountCents, 0)
      const bonus = sum('bonus')
      const deduction = sum('deduction')
      const advance = sum('advance')
      const due = round(base - absentCut - lateCut + overtime + bonus - deduction - advance)
      const net = Math.max(0, due)
      return {
        employeeId: employee.id,
        name: employee.name,
        code: employee.code,
        salaryType: employee.salaryType,
        salaryCents: employee.salaryCents,
        dailyRateCents: round(dailyRate),
        present,
        late,
        halfDays,
        absent,
        unpaidLeave,
        paidLeave,
        offDays,
        notJoined,
        workedHours: Math.round(workedHours * 10) / 10,
        overtimeHours: Math.round(overtimeHours * 10) / 10,
        baseCents: round(base),
        absentCutCents: round(absentCut),
        lateCutCents: round(lateCut),
        overtimeCents: round(overtime),
        bonusCents: bonus,
        deductionCents: deduction,
        advanceCents: advance,
        netCents: net,
        carryCents: due < 0 ? -due : 0,
        ...(lastDay(employee) ? { leftDate: lastDay(employee) } : {}),
      }
    })
}

export function finalizePayroll(db: DatabaseSync, actor: Actor, month: string, now?: string) {
  if (!canSeePay(actor)) throw new HrError(403, 'Only the owner can finalise payroll.')
  const payrolls = getPayrolls(db)
  if (payrolls.some(p => p.month === month)) throw new HrError(409, 'This month is already finalised.')
  const record: PayrollRecord = { month, status: 'final', lines: computePayroll(db, month, now), finalizedBy: actor.name, finalizedAt: new Date().toISOString() }
  writeDoc(db, 'payrolls', [record, ...payrolls])
  // What this month's pay could not cover is taken from the next open month. Someone who has left has no next
  // month: their slip shows what they still owe.
  let target = nextMonth(month)
  while (payrolls.some(p => p.month === target)) target = nextMonth(target)
  const carried: Adjustment[] = record.lines
    .filter(line => line.carryCents > 0 && !line.leftDate)
    .map(line => ({ id: randomUUID(), employeeId: line.employeeId, month: target, kind: 'advance', amountCents: line.carryCents, note: `Not recovered in ${month}`, by: actor.name, at: record.finalizedAt, carriedFrom: month }))
  if (carried.length) writeDoc(db, 'adjustments', [...getAdjustments(db), ...carried])
  return record
}

export function markPayrollPaid(db: DatabaseSync, actor: Actor, month: string) {
  if (!canSeePay(actor)) throw new HrError(403, 'Only the owner can mark payroll paid.')
  const payrolls = getPayrolls(db)
  const record = payrolls.find(p => p.month === month)
  if (!record) throw new HrError(404, 'Finalise the month first.')
  record.status = 'paid'
  record.paidAt = new Date().toISOString()
  writeDoc(db, 'payrolls', payrolls)
  return record
}

export function reopenPayroll(db: DatabaseSync, actor: Actor, month: string) {
  if (!canSeePay(actor)) throw new HrError(403, 'Only the owner can reopen payroll.')
  const payrolls = getPayrolls(db)
  const record = payrolls.find(p => p.month === month)
  if (!record) throw new HrError(404, 'Not finalised.')
  if (record.status === 'paid') throw new HrError(409, 'Paid months can not be reopened.')
  // Finalising again works the carried advances out afresh, so the ones made last time go.
  const adjustments = getAdjustments(db)
  const locked = adjustments.find(a => a.carriedFrom === month && payrolls.some(p => p.month === a.month))
  if (locked) throw new HrError(409, `Reopen ${locked.month} first: it holds an advance carried over from ${month}.`)
  if (adjustments.some(a => a.carriedFrom === month)) writeDoc(db, 'adjustments', adjustments.filter(a => a.carriedFrom !== month))
  writeDoc(db, 'payrolls', payrolls.filter(p => p.month !== month))
}

/** Changes to attendance, leaves or advances are refused for months that are already finalised. */
function assertOpen(db: DatabaseSync, date: string) {
  if (getPayrolls(db).some(p => p.month === date.slice(0, 7))) throw new HrError(409, `Payroll for ${date.slice(0, 7)} is finalised. Reopen it first.`)
}

// ---------------------------------------------------------------- edits

const shiftSchema = z.object({
  name: z.string().trim().min(1).max(60),
  start: z.string().regex(TIME, 'use HH:MM'),
  end: z.string().regex(TIME, 'use HH:MM'),
  graceMin: z.number().int().min(0).max(240).default(10),
  halfDayLateMin: z.number().int().min(0).max(720).default(120),
  offDays: z.array(z.number().int().min(0).max(6)).max(6).default([]),
  active: z.boolean().default(true),
})

export function saveShift(db: DatabaseSync, actor: Actor, id: string | undefined, input: unknown): Shift {
  if (!canUseHr(actor)) throw new HrError(403, 'Owner or manager access required.')
  const data = parse(shiftSchema, input)
  if (data.start === data.end) throw new HrError(400, 'Start and end can not be the same time.')
  const shifts = getShifts(db)
  const shift: Shift = { id: id || randomUUID(), ...data, offDays: [...new Set(data.offDays)].sort() }
  writeDoc(db, 'shifts', id ? shifts.map(s => (s.id === id ? shift : s)) : [...shifts, shift])
  return shift
}

const employeeSchema = z.object({
  code: z.string().trim().max(20).default(''),
  name: z.string().trim().min(1).max(100),
  designation: z.string().trim().max(60).default(''),
  phone: z.string().trim().max(30).default(''),
  pin: z.string().trim().regex(/^\d{1,9}$/, 'device ID / PIN must be 1–9 digits'),
  shiftId: z.string().default(''),
  salaryType: z.enum(['monthly', 'daily', 'hourly']).default('monthly'),
  salary: z.number().finite().min(0).max(100_000_000).optional(),
  overtime: z.boolean().default(false),
  joinDate: z.string().regex(DATE, 'use YYYY-MM-DD'),
  active: z.boolean().default(true),
  profile: z
    .object({
      guardianName: z.string().trim().max(100).optional(),
      idNumber: z.string().trim().max(30).optional(),
      birthDate: z.string().regex(DATE, 'use YYYY-MM-DD').or(z.literal('')).optional(),
      gender: z.enum(['', 'male', 'female', 'other']).optional(),
      address: z.string().trim().max(250).optional(),
      department: z.string().trim().max(60).optional(),
      employmentType: z.enum(['permanent', 'contract', 'daily-wage', 'part-time', 'probation']).optional(),
      emergencyName: z.string().trim().max(100).optional(),
      emergencyPhone: z.string().trim().max(30).optional(),
      emergencyRelation: z.string().trim().max(40).optional(),
      leftDate: z.string().regex(DATE, 'use YYYY-MM-DD').or(z.literal('')).optional(),
      notes: z.string().trim().max(1000).optional(),
    })
    .optional(),
  bank: z
    .object({
      method: z.enum(['cash', 'bank', 'mobile-wallet']).default('cash'),
      bankName: z.string().trim().max(80).default(''),
      accountTitle: z.string().trim().max(100).default(''),
      accountNumber: z.string().trim().max(40).default(''),
    })
    .optional(),
})

export function saveEmployee(db: DatabaseSync, actor: Actor, id: string | undefined, input: unknown): Employee {
  if (!canUseHr(actor)) throw new HrError(403, 'Owner or manager access required.')
  const data = parse(employeeSchema, input)
  const employees = getEmployees(db)
  const current = id ? employees.find(e => e.id === id) : undefined
  if (id && !current) throw new HrError(404, 'Employee not found.')
  if (employees.some(e => e.active && e.id !== id && e.pin === data.pin)) throw new HrError(409, `Device ID / PIN ${data.pin} is already used by another employee.`)
  if (data.shiftId && !getShifts(db).some(s => s.id === data.shiftId)) throw new HrError(400, 'Choose a valid shift.')
  // Only the owner sets or changes pay; a manager's edit keeps the current salary.
  const salaryCents = canSeePay(actor) && data.salary !== undefined ? Math.round(data.salary * 100) : current?.salaryCents ?? 0
  const { salary: _salary, bank, profile, ...rest } = data
  void _salary
  const employee: Employee = {
    id: id || randomUUID(),
    ...rest,
    salaryCents,
    salaryType: canSeePay(actor) ? data.salaryType : current?.salaryType ?? data.salaryType,
    profile: { ...EMPTY_PROFILE, ...current?.profile, ...Object.fromEntries(Object.entries(profile || {}).filter(([, value]) => value !== undefined)) } as EmployeeProfile,
    // Bank details are owner-only, like salary: a manager's edit keeps what the owner saved.
    bank: canSeePay(actor) && bank ? bank : current?.bank,
  }
  // The leaving date decides the last day that is paid: it is always there for someone who left, and never
  // left over on someone who came back.
  const profileNow = employee.profile!
  // A date still there from an earlier leaving is not this one's.
  const leavingNow = !employee.active && current?.active !== false
  if (employee.active) profileNow.leftDate = ''
  // Only the save that marks them as left stamps today. Someone who left long ago (before leaving dates were
  // kept) stays without one when a note or a name is corrected, so they never return to this month's payroll.
  else if (leavingNow && (!profileNow.leftDate || profileNow.leftDate === current?.profile?.leftDate)) profileNow.leftDate = nowLocal(getSettings(db).timeZone).slice(0, 10)
  writeDoc(db, 'employees', id ? employees.map(e => (e.id === id ? employee : e)) : [...employees, employee])
  // Device punches that arrived before this PIN was linked now belong to this employee.
  db.prepare("UPDATE hr_punches SET employee_id = ? WHERE pin = ? AND employee_id = ''").run(employee.id, employee.pin)
  return employee
}

/** Store a punch; the same PIN at the same second is ignored, so devices can safely resend. */
export function addPunch(
  db: DatabaseSync,
  input: { pin: string; at: string; source: Punch['source']; device?: string; note?: string; by?: string; employeeId?: string },
  /** A long import passes the employee list once instead of reading it again for every line. */
  employees = getEmployees(db)
) {
  if (!DATETIME.test(input.at)) throw new HrError(400, 'Invalid punch time.')
  const at = input.at.length === 16 ? input.at + ':00' : input.at
  const employee = input.employeeId ? employees.find(e => e.id === input.employeeId) : employees.find(e => e.active && e.pin === input.pin)
  const result = db
    .prepare('INSERT OR IGNORE INTO hr_punches (id, employee_id, pin, at, source, device, note, by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), employee?.id || '', employee?.pin || input.pin, at, input.source, input.device || '', input.note || '', input.by || '')
  return { added: Number(result.changes) > 0, employee }
}

export function manualPunch(db: DatabaseSync, actor: Actor, input: unknown) {
  if (!canUseHr(actor)) throw new HrError(403, 'Owner or manager access required.')
  const data = parse(z.object({ employeeId: z.string().min(1), at: z.string().regex(DATETIME, 'use YYYY-MM-DD HH:MM'), note: z.string().trim().min(1, 'write why').max(120) }), input)
  const employee = getEmployees(db).find(e => e.id === data.employeeId)
  if (!employee) throw new HrError(404, 'Employee not found.')
  assertOpen(db, data.at)
  return addPunch(db, { pin: employee.pin, at: data.at, source: 'manual', note: data.note, by: actor.name, employeeId: employee.id })
}

export function deletePunch(db: DatabaseSync, actor: Actor, id: string) {
  if (actor.role !== 'owner') throw new HrError(403, 'Only the owner can delete a punch.')
  const row = db.prepare('SELECT at FROM hr_punches WHERE id = ?').get(id) as { at: string } | undefined
  if (!row) throw new HrError(404, 'Punch not found.')
  assertOpen(db, row.at)
  db.prepare('DELETE FROM hr_punches WHERE id = ?').run(id)
}

/** Kiosk: the employee types their PIN on the restaurant tablet. */
export function kioskPunch(db: DatabaseSync, actor: Actor, input: unknown, now?: string) {
  if (!canUseHr(actor)) throw new HrError(403, 'Open the kiosk from an owner or manager login.')
  const { pin } = parse(z.object({ pin: z.string().trim().regex(/^\d{1,9}$/, 'enter your PIN') }), input)
  const employee = getEmployees(db).find(e => e.active && e.pin === pin)
  if (!employee) throw new HrError(404, 'PIN not found. Ask the manager.')
  const at = now || nowLocal(getSettings(db).timeZone)
  const recent = db.prepare('SELECT at FROM hr_punches WHERE employee_id = ? ORDER BY at DESC LIMIT 1').get(employee.id) as { at: string } | undefined
  if (recent && toMin(at) - toMin(recent.at) < 2) throw new HrError(409, `${employee.name}, you already punched at ${recent.at.slice(11, 16)}.`)
  addPunch(db, { pin, at, source: 'kiosk', by: actor.name, employeeId: employee.id })
  const today = (db.prepare('SELECT COUNT(*) AS n FROM hr_punches WHERE employee_id = ? AND at >= ? AND at <= ?').get(employee.id, at.slice(0, 10) + ' 00:00:00', at) as { n: number }).n
  return { name: employee.name, at, direction: Number(today) % 2 === 1 ? 'in' : 'out' }
}

const leaveSchema = z.object({
  employeeId: z.string().min(1),
  from: z.string().regex(DATE),
  to: z.string().regex(DATE),
  kind: z.enum(['paid', 'unpaid', 'sick']),
  note: z.string().trim().max(120).default(''),
})

export function addLeave(db: DatabaseSync, actor: Actor, input: unknown) {
  if (!canUseHr(actor)) throw new HrError(403, 'Owner or manager access required.')
  const data = parse(leaveSchema, input)
  if (data.to < data.from) throw new HrError(400, 'The end date is before the start date.')
  if (toMin(data.to) - toMin(data.from) > 60 * 1440) throw new HrError(400, 'A leave can be at most 60 days at a time.')
  const leaves = getLeaves(db)
  const added: Leave[] = []
  for (let date = data.from; date <= data.to; date = addDays(date, 1)) {
    assertOpen(db, date)
    if (leaves.some(l => l.employeeId === data.employeeId && l.date === date)) continue
    added.push({ id: randomUUID(), employeeId: data.employeeId, date, kind: data.kind, note: data.note, by: actor.name })
  }
  writeDoc(db, 'leaves', [...leaves, ...added])
  return added
}

export function deleteLeave(db: DatabaseSync, actor: Actor, id: string) {
  if (!canUseHr(actor)) throw new HrError(403, 'Owner or manager access required.')
  const leaves = getLeaves(db)
  const leave = leaves.find(l => l.id === id)
  if (!leave) throw new HrError(404, 'Leave not found.')
  assertOpen(db, leave.date)
  writeDoc(db, 'leaves', leaves.filter(l => l.id !== id))
}

export function addAdjustment(db: DatabaseSync, actor: Actor, input: unknown) {
  if (!canSeePay(actor)) throw new HrError(403, 'Only the owner can add pay adjustments.')
  const data = parse(
    z.object({
      employeeId: z.string().min(1),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      kind: z.enum(['bonus', 'deduction', 'advance']),
      amount: z.number().finite().positive().max(100_000_000),
      note: z.string().trim().max(120).default(''),
    }),
    input
  )
  assertOpen(db, data.month + '-01')
  const adjustment: Adjustment = { id: randomUUID(), employeeId: data.employeeId, month: data.month, kind: data.kind, amountCents: Math.round(data.amount * 100), note: data.note, by: actor.name, at: new Date().toISOString() }
  writeDoc(db, 'adjustments', [...getAdjustments(db), adjustment])
  return adjustment
}

export function deleteAdjustment(db: DatabaseSync, actor: Actor, id: string) {
  if (!canSeePay(actor)) throw new HrError(403, 'Only the owner can remove pay adjustments.')
  const list = getAdjustments(db)
  const item = list.find(a => a.id === id)
  if (!item) throw new HrError(404, 'Not found.')
  assertOpen(db, item.month + '-01')
  writeDoc(db, 'adjustments', list.filter(a => a.id !== id))
}

export function saveSettings(db: DatabaseSync, actor: Actor, input: unknown) {
  if (!canSeePay(actor)) throw new HrError(403, 'Only the owner can change HR rules.')
  const data = parse(
    z.object({
      timeZone: z.string().min(3).max(60),
      dayBasis: z.number().int().min(0).max(31),
      latesPerDayCut: z.number().int().min(0).max(31),
      overtimeAfterMin: z.number().int().min(0).max(600),
      overtimeRate: z.number().min(0).max(5),
    }),
    input
  )
  try {
    nowLocal(data.timeZone)
  } catch {
    throw new HrError(400, 'Unknown time zone.')
  }
  writeDoc(db, 'settings', data)
  return getSettings(db)
}

// ---------------------------------------------------------------- devices (ZKTeco ADMS push) and USB files

/** Machines waiting for approval at one time. More than this is not a restaurant's machines, it is someone guessing. */
export const MAX_WAITING_DEVICES = 10
const WAITING_DEVICE_DAYS = 1

/**
 * Remember every device that calls in; only approved ones may add punches. Anyone on the internet can call
 * this address, so machines nobody approved are forgotten after a day and at most ten wait at a time.
 */
export function seeDevice(db: DatabaseSync, sn: string, at = new Date()) {
  const now = at.toISOString()
  const cutoff = new Date(at.getTime() - WAITING_DEVICE_DAYS * 86400000).toISOString()
  const all = getDevices(db)
  const devices = all.filter(d => d.approved || d.sn === sn || d.lastSeen >= cutoff)
  const device = devices.find(d => d.sn === sn)
  if (device) {
    // Machines call every few seconds: the list is only written again once a minute.
    if (devices.length === all.length && at.getTime() - Date.parse(device.lastSeen || '') < 60000) return device
    device.lastSeen = now
    writeDoc(db, 'devices', devices)
    return device
  }
  const fresh = { sn, name: '', approved: false, lastSeen: now, lastPunch: '' }
  if (devices.filter(d => !d.approved).length < MAX_WAITING_DEVICES) devices.push(fresh)
  if (devices.length !== all.length || devices.includes(fresh)) writeDoc(db, 'devices', devices)
  return fresh
}

export function saveDevice(db: DatabaseSync, actor: Actor, input: unknown) {
  if (!canUseHr(actor)) throw new HrError(403, 'Owner or manager access required.')
  const data = parse(z.object({ sn: z.string().trim().min(3).max(40), name: z.string().trim().max(60).default(''), approved: z.boolean(), remove: z.boolean().optional() }), input)
  const devices = getDevices(db)
  const others = devices.filter(d => d.sn !== data.sn)
  if (data.remove) return writeDoc(db, 'devices', others)
  const current = devices.find(d => d.sn === data.sn)
  writeDoc(db, 'devices', [...others, { sn: data.sn, name: data.name, approved: data.approved, lastSeen: current?.lastSeen || '', lastPunch: current?.lastPunch || '' }])
}

/**
 * Attendance lines as ZKTeco devices send them (ADMS "ATTLOG") and as their USB "attlog.dat" files contain:
 * PIN <tab> YYYY-MM-DD HH:MM:SS <tab> status … — extra columns are ignored, commas and spaces also work.
 */
export function parseAttLog(text: string) {
  const punches: { pin: string; at: string }[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const match = line.match(/^(\d{1,9})[\t ,;]+(\d{4}-\d{2}-\d{2})[ T]+(\d{1,2}:\d{2}(?::\d{2})?)/)
    if (!match) continue
    const [h, m, s = '00'] = match[3].split(':')
    punches.push({ pin: match[1], at: `${match[2]} ${h.padStart(2, '0')}:${m}:${s}` })
  }
  return punches
}

export function importPunches(db: DatabaseSync, text: string, source: 'device' | 'import', device = '', by = '') {
  const lines = parseAttLog(text)
  let added = 0
  let skipped = 0
  const unknown = new Set<string>()
  // Read once: a file of many thousand lines must not hold up the orders of every branch.
  const locked = new Set(getPayrolls(db).map(p => p.month))
  const employees = getEmployees(db)
  for (const line of lines) {
    if (locked.has(line.at.slice(0, 7))) {
      skipped++
      continue
    }
    const result = addPunch(db, { pin: line.pin, at: line.at, source, device, by }, employees)
    if (result.added) added++
    else skipped++
    if (!result.employee) unknown.add(line.pin)
  }
  if (device && added) {
    const devices = getDevices(db)
    const d = devices.find(x => x.sn === device)
    if (d) {
      d.lastPunch = new Date().toISOString()
      writeDoc(db, 'devices', devices)
    }
  }
  return { read: lines.length, added, skipped, unknownPins: [...unknown] }
}
