import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  migrateHr,
  saveShift,
  saveEmployee,
  addPunch,
  attendance,
  computePayroll,
  addLeave,
  addAdjustment,
  finalizePayroll,
  manualPunch,
  kioskPunch,
  importPunches,
  parseAttLog,
  reopenPayroll,
  getAdjustments,
  getEmployees,
  HrError,
} from './hr-service.js'

const owner = { id: 'o', name: 'Owner', role: 'owner' }
const manager = { id: 'm', name: 'Manager', role: 'manager' }
const cashier = { id: 'c', name: 'Cashier', role: 'cashier' }

function setup() {
  const db = new DatabaseSync(':memory:')
  migrateHr(db)
  const day = saveShift(db, owner, undefined, { name: 'Day', start: '09:00', end: '17:00', graceMin: 10, halfDayLateMin: 120, offDays: [0] })
  const night = saveShift(db, owner, undefined, { name: 'Night', start: '18:00', end: '02:00', graceMin: 15, halfDayLateMin: 0, offDays: [] })
  const ali = saveEmployee(db, owner, undefined, { name: 'Ali', pin: '101', shiftId: day.id, salaryType: 'monthly', salary: 30000, overtime: true, joinDate: '2026-11-01' })
  const usman = saveEmployee(db, owner, undefined, { name: 'Usman', pin: '102', shiftId: night.id, salaryType: 'daily', salary: 1500, joinDate: '2026-11-01' })
  return { db, day, night, ali, usman }
}

test('on time, late, half day, night shift past midnight, missing check-out and absent', () => {
  const { db, ali, usman } = setup()
  addPunch(db, { pin: '101', at: '2026-11-02 09:05:00', source: 'device' }) // Monday, within grace
  addPunch(db, { pin: '101', at: '2026-11-02 17:50:00', source: 'device' }) // 50 min overtime
  addPunch(db, { pin: '101', at: '2026-11-03 09:25:00', source: 'device' }) // late 25
  addPunch(db, { pin: '101', at: '2026-11-03 17:00:00', source: 'device' })
  addPunch(db, { pin: '101', at: '2026-11-04 11:30:00', source: 'device' }) // late 150 → half day
  addPunch(db, { pin: '101', at: '2026-11-04 17:00:00', source: 'device' })
  addPunch(db, { pin: '101', at: '2026-11-05 09:00:00', source: 'device' }) // forgot to check out
  addPunch(db, { pin: '102', at: '2026-11-02 18:00:00', source: 'device' })
  addPunch(db, { pin: '102', at: '2026-11-03 02:10:00', source: 'device' }) // night shift ends next morning
  addPunch(db, { pin: '101', at: '2026-11-02 09:05:00', source: 'device' }) // duplicate is ignored

  const { days } = attendance(db, '2026-11-01', '2026-11-07', '2026-11-07 23:00:00')
  const a = (date: string) => days.find(d => d.employeeId === ali.id && d.date === date)!
  assert.equal(a('2026-11-01').status, 'off') // Sunday
  assert.equal(a('2026-11-02').status, 'present')
  assert.equal(a('2026-11-02').overtimeMin, 50)
  assert.equal(a('2026-11-03').status, 'late')
  assert.equal(a('2026-11-03').lateMin, 25)
  assert.equal(a('2026-11-04').status, 'half-day')
  assert.equal(a('2026-11-05').missingOut, true)
  assert.equal(a('2026-11-06').status, 'absent')
  const night = days.find(d => d.employeeId === usman.id && d.date === '2026-11-02')!
  assert.equal(night.status, 'present')
  assert.equal(night.workedMin, 490)
  assert.equal(days.find(d => d.employeeId === usman.id && d.date === '2026-11-03')!.status, 'absent', 'the 02:10 punch belongs to the 2nd')
})

test('payroll: monthly salary minus absences, 3 lates = 1 day, overtime, leave, advance and bonus', () => {
  const { db, ali } = setup()
  // November 2026: Ali works Mon–Sat. Make 3 late days, 1 absent day, 1 unpaid leave, 1 paid leave.
  const work = ['02', '03', '04', '05', '06', '07', '09', '10', '11', '12', '13', '14', '16', '17', '18', '19', '20', '21', '23', '24', '25', '26', '27', '28', '30']
  const skip = new Set(['10', '11', '12', '13'])
  for (const d of work) {
    if (skip.has(d)) continue
    const late = ['03', '04', '05'].includes(d)
    addPunch(db, { pin: '101', at: `2026-11-${d} ${late ? '09:30' : '09:00'}:00`, source: 'device' })
    addPunch(db, { pin: '101', at: `2026-11-${d} ${d === '30' ? '19:00' : '17:00'}:00`, source: 'device' })
  }
  addLeave(db, manager, { employeeId: ali.id, from: '2026-11-11', to: '2026-11-11', kind: 'unpaid' })
  addLeave(db, manager, { employeeId: ali.id, from: '2026-11-12', to: '2026-11-13', kind: 'paid' })
  // 10th: absent
  addAdjustment(db, owner, { employeeId: ali.id, month: '2026-11', kind: 'advance', amount: 5000 })
  addAdjustment(db, owner, { employeeId: ali.id, month: '2026-11', kind: 'bonus', amount: 1000 })
  assert.throws(() => addAdjustment(db, manager, { employeeId: ali.id, month: '2026-11', kind: 'bonus', amount: 1 }), HrError)

  const [line] = computePayroll(db, '2026-11', '2026-12-01 10:00:00')
  assert.equal(line.absent, 1)
  assert.equal(line.unpaidLeave, 1)
  assert.equal(line.paidLeave, 2)
  assert.equal(line.late, 3)
  assert.equal(line.dailyRateCents, 100000) // 30,000 / 30
  assert.equal(line.absentCutCents, 200000) // absent + unpaid leave
  assert.equal(line.lateCutCents, 100000) // 3 lates = 1 day
  // 30th: left at 19:00 — 2h past shift end, beyond the 30-min threshold, so all 2h count: 2 × (1,000 / 8h) = 250
  assert.equal(line.overtimeHours, 2)
  assert.equal(line.overtimeCents, 25000)
  // 30,000 − 2,000 (absent + unpaid) − 1,000 (lates) + 250 overtime + 1,000 bonus − 5,000 advance = 23,250
  assert.equal(line.netCents, 2325000)
})

test('finalised months are locked; manual punches need a reason; kiosk and USB/ADMS files', () => {
  const { db, ali } = setup()
  assert.throws(() => manualPunch(db, manager, { employeeId: ali.id, at: '2026-11-02 09:00' }), HrError)
  manualPunch(db, manager, { employeeId: ali.id, at: '2026-11-02 09:00', note: 'Device was off' })
  assert.throws(() => finalizePayroll(db, manager, '2026-11'), HrError)
  finalizePayroll(db, owner, '2026-11', '2026-12-01 10:00:00')
  assert.throws(() => manualPunch(db, owner, { employeeId: ali.id, at: '2026-11-03 09:00', note: 'x' }), /finalised/)
  reopenPayroll(db, owner, '2026-11')
  manualPunch(db, owner, { employeeId: ali.id, at: '2026-11-03 09:00', note: 'x' })

  assert.throws(() => kioskPunch(db, cashier, { pin: '101' }), HrError)
  assert.equal(kioskPunch(db, manager, { pin: '101' }, '2026-12-02 08:58:00').direction, 'in')
  assert.throws(() => kioskPunch(db, manager, { pin: '101' }, '2026-12-02 08:59:00'), /already punched/)
  assert.equal(kioskPunch(db, manager, { pin: '101' }, '2026-12-02 17:01:00').direction, 'out')
  assert.throws(() => kioskPunch(db, manager, { pin: '999' }), /PIN not found/)

  assert.deepEqual(parseAttLog('  101\t2026-12-03 09:01:22\t0\t1\t0\t0\n102,2026-12-03 18:00\nrubbish'), [
    { pin: '101', at: '2026-12-03 09:01:22' },
    { pin: '102', at: '2026-12-03 18:00:00' },
  ])
  const result = importPunches(db, '101\t2026-12-03 09:01:22\t0\t1\n101\t2026-12-03 09:01:22\t0\t1\n555\t2026-12-03 10:00:00', 'import')
  assert.deepEqual([result.added, result.skipped, result.unknownPins], [2, 1, ['555']])
  // When PIN 555 is later given to a new employee, the earlier punch is linked to them.
  const sara = saveEmployee(db, owner, undefined, { name: 'Sara', pin: '555', joinDate: '2026-12-01' })
  const { days } = attendance(db, '2026-12-03', '2026-12-03', '2026-12-03 23:00:00')
  assert.equal(days.find(d => d.employeeId === sara.id)!.in, '2026-12-03 10:00:00')
  assert.throws(() => saveEmployee(db, owner, undefined, { name: 'Copy', pin: '101', joinDate: '2026-12-01' }), /already used/)
})

test('managers can not change salaries', () => {
  const { db, ali } = setup()
  const edited = saveEmployee(db, manager, ali.id, { name: 'Ali Raza', pin: '101', shiftId: ali.shiftId, salaryType: 'hourly', salary: 999999, joinDate: '2026-11-01' })
  assert.equal(edited.salaryCents, 3000000)
  assert.equal(edited.salaryType, 'monthly')
  assert.equal(edited.name, 'Ali Raza')
})

test('full staff profile without a login; bank details stay owner-only', () => {
  const db = new DatabaseSync(':memory:')
  migrateHr(db)
  // No shift needed to add someone.
  const cook = saveEmployee(db, owner, undefined, {
    name: 'Bilal',
    pin: '201',
    designation: 'Tandoor cook',
    joinDate: '2026-11-10',
    salary: 25000,
    profile: { guardianName: 'Akram', idNumber: '35202-1234567-1', employmentType: 'contract', emergencyName: 'Akram', emergencyPhone: '0300 1112223' },
    bank: { method: 'bank', bankName: 'HBL', accountTitle: 'Bilal Akram', accountNumber: 'PK00HABB0000001234567890' },
  })
  assert.equal(cook.profile!.idNumber, '35202-1234567-1')
  assert.equal(cook.profile!.employmentType, 'contract')
  assert.equal(cook.bank!.bankName, 'HBL')
  // A manager edits the address; the owner's bank details and salary are kept.
  const edited = saveEmployee(db, manager, cook.id, { name: 'Bilal', pin: '201', joinDate: '2026-11-10', profile: { address: 'Gulberg, Lahore' }, bank: { method: 'cash' } })
  assert.equal(edited.profile!.address, 'Gulberg, Lahore')
  assert.equal(edited.profile!.idNumber, '35202-1234567-1')
  assert.equal(edited.bank!.bankName, 'HBL')
  assert.equal(edited.salaryCents, 2500000)
  assert.throws(() => saveEmployee(db, owner, undefined, { name: 'X', pin: '202', joinDate: '2026-11-10', profile: { birthDate: '10/10/1990' } }), HrError)
})

test('someone who left during the month still gets a slip, paid up to the last day', () => {
  const { db, ali, usman } = setup()
  // Ali (monthly 30,000, Sundays off) works 2–14 November and leaves on the 14th.
  for (let day = 2; day <= 14; day++) {
    const date = `2026-11-${String(day).padStart(2, '0')}`
    if (new Date(date + 'T00:00:00Z').getUTCDay() === 0) continue
    addPunch(db, { pin: '101', at: `${date} 09:00:00`, source: 'device' })
    addPunch(db, { pin: '101', at: `${date} 17:00:00`, source: 'device' })
  }
  saveEmployee(db, owner, ali.id, { name: 'Ali', pin: '101', shiftId: ali.shiftId, joinDate: '2026-11-01', active: false, profile: { leftDate: '2026-11-14' } })

  const november = computePayroll(db, '2026-11', '2026-12-01 10:00:00')
  const line = november.find(l => l.employeeId === ali.id)!
  assert.ok(line, 'the leaver is on the November payroll')
  assert.equal(line.leftDate, '2026-11-14')
  assert.equal(line.present, 12)
  assert.equal(line.absent, 0, 'days after leaving are not absences')
  assert.equal(line.notJoined, 16, '15–30 November')
  assert.equal(line.netCents, 3000000 - 16 * 100000)
  assert.ok(!computePayroll(db, '2026-12', '2026-12-20 10:00:00').some(l => l.employeeId === ali.id), 'and gone from the next month')
  // The attendance sheet of that month keeps the row; today's list does not.
  assert.ok(attendance(db, '2026-11-01', '2026-11-30', '2026-12-01 10:00:00').days.some(d => d.employeeId === ali.id))
  assert.ok(!attendance(db, '2026-12-01', '2026-12-01', '2026-12-01 10:00:00').days.some(d => d.employeeId === ali.id))

  // Marked as left without a date: today. Brought back: the date goes, so old months are not cut by it later.
  saveEmployee(db, owner, usman.id, { name: 'Usman', pin: '102', joinDate: '2026-11-01', active: false })
  assert.match(getEmployees(db).find(e => e.id === usman.id)!.profile!.leftDate, /^\d{4}-\d{2}-\d{2}$/)
  saveEmployee(db, owner, ali.id, { name: 'Ali', pin: '101', joinDate: '2026-11-01', active: true, profile: { leftDate: '2026-11-14' } })
  assert.equal(getEmployees(db).find(e => e.id === ali.id)!.profile!.leftDate, '')
})

test('an advance bigger than the pay is carried to the next month, and reopening takes it back', () => {
  const { db, usman } = setup()
  // Usman (1,500 a day) works two nights in November and took a 10,000 advance.
  for (const day of ['02', '03']) {
    addPunch(db, { pin: '102', at: `2026-11-${day} 18:00:00`, source: 'device' })
    addPunch(db, { pin: '102', at: `2026-11-${String(Number(day) + 1).padStart(2, '0')} 02:00:00`, source: 'device' })
  }
  addAdjustment(db, owner, { employeeId: usman.id, month: '2026-11', kind: 'advance', amount: 10000 })
  const draft = computePayroll(db, '2026-11', '2026-12-01 10:00:00').find(l => l.employeeId === usman.id)!
  assert.equal(draft.netCents, 0)
  assert.equal(draft.carryCents, 1000000 - 2 * 150000)

  finalizePayroll(db, owner, '2026-11', '2026-12-01 10:00:00')
  const carried = getAdjustments(db).filter(a => a.carriedFrom === '2026-11')
  assert.deepEqual(carried.map(a => [a.employeeId, a.month, a.kind, a.amountCents]), [[usman.id, '2026-12', 'advance', 700000]])
  assert.equal(computePayroll(db, '2026-12', '2026-12-01 10:00:00').find(l => l.employeeId === usman.id)!.advanceCents, 700000)

  // December finalised: November can not be reopened under it.
  finalizePayroll(db, owner, '2026-12', '2026-12-01 10:00:00')
  assert.throws(() => reopenPayroll(db, owner, '2026-11'), (e: HrError) => e.status === 409 && /Reopen 2026-12 first/.test(e.message))
  reopenPayroll(db, owner, '2026-12')
  reopenPayroll(db, owner, '2026-11')
  assert.equal(getAdjustments(db).filter(a => a.carriedFrom).length, 0, 'the carried advance is gone, the original stays')
  assert.equal(getAdjustments(db).length, 1)
})
