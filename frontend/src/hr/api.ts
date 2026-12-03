export type Shift = { id: string; name: string; start: string; end: string; graceMin: number; halfDayLateMin: number; offDays: number[]; active: boolean }
export type Employee = {
  id: string
  code: string
  name: string
  designation: string
  phone: string
  pin: string
  shiftId: string
  salaryType: 'monthly' | 'daily' | 'hourly'
  salaryCents: number
  overtime: boolean
  joinDate: string
  active: boolean
  profile?: EmployeeProfile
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
export const EMPTY_PROFILE: EmployeeProfile = {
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
export const EMPLOYMENT_TYPES: Record<EmployeeProfile['employmentType'], string> = {
  permanent: 'Permanent',
  contract: 'Contract',
  'daily-wage': 'Daily wage',
  'part-time': 'Part time',
  probation: 'On probation',
}
export type Leave = { id: string; employeeId: string; date: string; kind: 'paid' | 'unpaid' | 'sick'; note: string; by: string }
export type Adjustment = { id: string; employeeId: string; month: string; kind: 'bonus' | 'deduction' | 'advance'; amountCents: number; note: string; by: string; at: string; carriedFrom?: string }
export type Device = { sn: string; name: string; approved: boolean; lastSeen: string; lastPunch: string }
export type Settings = { timeZone: string; dayBasis: number; latesPerDayCut: number; overtimeAfterMin: number; overtimeRate: number }
export type Punch = { id: string; employeeId: string; pin: string; at: string; source: 'device' | 'kiosk' | 'manual' | 'import'; device: string; note: string; by: string }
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
  /** Advances and deductions the pay could not cover (months finalised before this was added do not have it). */
  carryCents?: number
  /** Last working day of someone who left during or after the month. */
  leftDate?: string
}
export type Payroll = { month: string; status: 'draft' | 'final' | 'paid'; lines: PayLine[]; finalizedAt?: string; paidAt?: string }
export type HrData = {
  employees: Employee[]
  shifts: Shift[]
  leaves: Leave[]
  adjustments: Adjustment[]
  devices: Device[]
  payrolls: { month: string; status: 'final' | 'paid' }[]
  settings: Settings
  now: string
  permissions: { pay: boolean; deletePunch: boolean }
  /** Where a machine on the same network finds the server. */
  network?: { port: number; open: boolean; addresses: string[] }
}

export async function hrApi<T = unknown>(path: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/auth/hr/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const data = await response.json().catch(() => ({ error: 'Server unavailable. Check your connection.' }))
  if (!response.ok) throw new Error(data.error || 'Unable to reach the HR server.')
  return data as T
}

export const rs = (cents: number) => 'Rs ' + Math.round(cents / 100).toLocaleString('en-PK')
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const time = (at?: string) => (at ? at.slice(11, 16) : '—')
export const hours = (min: number) => (min ? `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m` : '—')
export const addDays = (date: string, days: number) => {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
export const monthDays = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
export const monthLabel = (month: string) => new Date(month + '-01T00:00:00Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })

export const STATUS_LABEL: Record<DayStatus, string> = {
  present: 'Present',
  late: 'Late',
  'half-day': 'Half day',
  absent: 'Absent',
  leave: 'Leave',
  'unpaid-leave': 'Unpaid leave',
  off: 'Off',
  'not-joined': '—',
  pending: 'Not in yet',
  future: '',
}
export const STATUS_SHORT: Record<DayStatus, string> = {
  present: 'P',
  late: 'L',
  'half-day': 'H',
  absent: 'A',
  leave: 'LV',
  'unpaid-leave': 'UL',
  off: 'O',
  'not-joined': '',
  pending: '·',
  future: '',
}
