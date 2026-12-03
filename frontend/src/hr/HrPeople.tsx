import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import EmployeeDocuments, { DocumentQueue } from './EmployeeDocuments'
import { uploadDocument, type QueuedDocument } from './documents'
import { Pencil, Plus, Printer, Search, UserRound, X } from 'lucide-react'
import {
  DAYS,
  EMPLOYMENT_TYPES,
  EMPTY_PROFILE,
  addDays,
  hours,
  hrApi,
  monthDays,
  rs,
  STATUS_LABEL,
  type DayRecord,
  type Employee,
  type EmployeeBank,
  type EmployeeProfile,
  type HrData,
  type Shift,
} from './api'

const payText = (e: Employee) => (e.salaryType === 'monthly' ? `${rs(e.salaryCents)} / month` : e.salaryType === 'daily' ? `${rs(e.salaryCents)} / day` : `${rs(e.salaryCents)} / hour`)
const age = (birthDate: string, today: string) => {
  if (!birthDate) return ''
  let years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4))
  if (today.slice(5) < birthDate.slice(5)) years--
  return years > 0 ? `${years} years` : ''
}

// ---------------------------------------------------------------- employees

/**
 * Every staff member's HR record. Most staff never get a software login: their profile, pay and attendance ID live here.
 */
export function Employees({ data, onDone }: { data: HrData; onDone: (message: string) => void }) {
  const [editing, setEditing] = useState<Employee | 'new' | null>(null)
  const [viewing, setViewing] = useState<Employee | null>(null)
  const [query, setQuery] = useState('')
  const [department, setDepartment] = useState('All')
  const [showInactive, setShowInactive] = useState(false)
  const departments = ['All', ...new Set(data.employees.map(e => e.profile?.department || e.designation).filter(Boolean))]
  const rows = data.employees.filter(
    e =>
      e.active !== showInactive &&
      (department === 'All' || (e.profile?.department || e.designation) === department) &&
      [e.name, e.pin, e.designation, e.phone, e.profile?.idNumber, e.code].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  )

  return (
    <section className="store-card wide">
      <div className="store-toolbar">
        <label className="store-search">
          <Search size={14} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search name, phone, CNIC or ID" aria-label="Search employees" />
        </label>
        {departments.length > 2 && (
          <select value={department} onChange={e => setDepartment(e.target.value)} aria-label="Department">
            {departments.map(d => (
              <option key={d}>{d}</option>
            ))}
          </select>
        )}
        <label className="store-check">
          <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} /> Left / inactive
        </label>
        <span className="spacer" />
        <button className="store-btn" onClick={() => setEditing('new')}>
          <Plus size={14} /> Add employee
        </button>
      </div>
      <p className="store-muted">Add every staff member here — no software login is needed. Only people who use the POS, kitchen or admin screens need a user account.</p>

      {rows.length === 0 ? (
        <div className="hr-empty">
          <UserRound size={30} />
          <p>{data.employees.length ? 'No employees match.' : 'No employees yet.'}</p>
          {!data.employees.length && (
            <button className="store-btn" onClick={() => setEditing('new')}>
              <Plus size={14} /> Add the first employee
            </button>
          )}
        </div>
      ) : (
        <div className="store-table-wrap">
          <table className="store-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Job</th>
                <th>Phone</th>
                <th>CNIC / ID</th>
                <th>Shift</th>
                {data.permissions.pay && <th className="num">Salary</th>}
                <th>Joined</th>
                <th>ID / PIN</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(e => {
                const shift = data.shifts.find(s => s.id === e.shiftId)
                return (
                  <tr key={e.id}>
                    <td>
                      <button className="link-btn" onClick={() => setViewing(e)}>
                        <strong>{e.name}</strong>
                      </button>
                      {e.profile?.employmentType && e.profile.employmentType !== 'permanent' && <small> · {EMPLOYMENT_TYPES[e.profile.employmentType]}</small>}
                    </td>
                    <td>
                      {e.designation || '—'}
                      {e.profile?.department && <small> · {e.profile.department}</small>}
                    </td>
                    <td>{e.phone || '—'}</td>
                    <td>{e.profile?.idNumber || '—'}</td>
                    <td>{shift ? `${shift.name} (${shift.start}–${shift.end})` : <small className="store-muted">No fixed shift</small>}</td>
                    {data.permissions.pay && <td className="num">{payText(e)}</td>}
                    <td>{e.joinDate}</td>
                    <td>
                      <b className="hr-pin">{e.pin}</b>
                    </td>
                    <td className="actions">
                      <button className="icon-btn" title="View profile" aria-label={'View ' + e.name} onClick={() => setViewing(e)}>
                        <UserRound size={14} />
                      </button>
                      <button className="icon-btn" title="Edit" aria-label={'Edit ' + e.name} onClick={() => setEditing(e)}>
                        <Pencil size={14} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && <EmployeeForm data={data} employee={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onDone={onDone} />}
      {viewing && (
        <EmployeeProfileCard
          data={data}
          employee={data.employees.find(e => e.id === viewing.id) || viewing}
          onClose={() => setViewing(null)}
          onEdit={() => {
            setEditing(data.employees.find(e => e.id === viewing.id) || viewing)
            setViewing(null)
          }}
        />
      )}
    </section>
  )
}

function Section({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <fieldset className="hr-section">
      <legend>{title}</legend>
      {note && <p className="store-muted">{note}</p>}
      <div className="store-fields">{children}</div>
    </fieldset>
  )
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={'store-field' + (wide ? ' hr-wide' : '')}>
      <span>{label}</span>
      {children}
    </label>
  )
}

function EmployeeForm({ data, employee, onClose, onDone }: { data: HrData; employee?: Employee; onClose: () => void; onDone: (message: string) => void }) {
  const nextPin = String(Math.max(100, ...data.employees.map(e => Number(e.pin) || 0)) + 1)
  const [form, setForm] = useState({
    name: employee?.name || '',
    code: employee?.code || '',
    designation: employee?.designation || '',
    phone: employee?.phone || '',
    pin: employee?.pin || nextPin,
    shiftId: employee?.shiftId || '',
    salaryType: employee?.salaryType || 'monthly',
    salary: employee ? String(employee.salaryCents / 100) : '',
    overtime: employee?.overtime ?? false,
    joinDate: employee?.joinDate || data.now.slice(0, 10),
    active: employee?.active ?? true,
  })
  const [profile, setProfile] = useState<EmployeeProfile>({ ...EMPTY_PROFILE, ...employee?.profile })
  const [bank, setBank] = useState<EmployeeBank>(employee?.bank || { method: 'cash', bankName: '', accountTitle: '', accountNumber: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [queued, setQueued] = useState<QueuedDocument[]>([])
  const [uploading, setUploading] = useState(false)
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm(prev => ({ ...prev, [key]: value }))
  const setP = <K extends keyof EmployeeProfile>(key: K, value: EmployeeProfile[K]) => setProfile(prev => ({ ...prev, [key]: value }))
  const setB = <K extends keyof EmployeeBank>(key: K, value: EmployeeBank[K]) => setBank(prev => ({ ...prev, [key]: value }))

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])

  async function save(active = form.active) {
    if (!form.name.trim()) return setError('Enter the employee’s name.')
    if (!form.pin) return setError('Enter a Device ID / PIN (any number not used by someone else).')
    setBusy(true)
    setError('')
    try {
      const { result } = await hrApi<{ result: Employee }>(employee ? `employees/${employee.id}` : 'employees', {
        ...form,
        active,
        salary: data.permissions.pay ? Number(form.salary) || 0 : undefined,
        // The server stamps today when this save marks them as left; an old record without a date stays without one.
        profile,
        bank: data.permissions.pay ? bank : undefined,
      })
      // The employee is saved by now, so a file that fails is reported and never undoes the record.
      const failed: string[] = []
      if (queued.length) setUploading(true)
      for (const item of queued) {
        try {
          await uploadDocument(result.id, item.kind, item.title, item.file)
        } catch {
          failed.push(item.title)
        }
      }
      const files = !queued.length
        ? ''
        : failed.length
          ? ` ${failed.length} of ${queued.length} documents could not be uploaded (${failed.join(', ')}). Open the profile and add them again.`
          : ` ${queued.length} ${queued.length === 1 ? 'document' : 'documents'} saved.`
      onClose()
      onDone(`${form.name} ${employee ? (active ? 'saved' : 'marked as left') : 'added'}.${files}`)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save.')
    } finally {
      setBusy(false)
      setUploading(false)
    }
  }

  return createPortal(
    <div className="store-shell embedded hr-modal-wrap">
      <div className="store-modal" role="dialog" aria-modal="true" aria-label={employee ? 'Edit employee' : 'Add employee'}>
        <form
          className="store-modal-body hr-form"
          onSubmit={event => {
            event.preventDefault()
            void save()
          }}
        >
          <header className="store-card-head">
            <h2>{employee ? 'Edit ' + employee.name : 'Add employee'}</h2>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <X size={18} />
            </button>
          </header>

          <Section title="Personal details">
            <Field label="Full name *">
              <input autoFocus maxLength={100} value={form.name} onChange={e => set('name', e.target.value)} />
            </Field>
            <Field label="Father’s / husband’s name">
              <input maxLength={100} value={profile.guardianName} onChange={e => setP('guardianName', e.target.value)} />
            </Field>
            <Field label="CNIC / ID number">
              <input maxLength={30} value={profile.idNumber} onChange={e => setP('idNumber', e.target.value)} placeholder="e.g. 35202-1234567-1" />
            </Field>
            <Field label="Date of birth">
              <input type="date" value={profile.birthDate} max={data.now.slice(0, 10)} onChange={e => setP('birthDate', e.target.value)} />
            </Field>
            <Field label="Gender">
              <select value={profile.gender} onChange={e => setP('gender', e.target.value as EmployeeProfile['gender'])}>
                <option value="">—</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </Field>
            <Field label="Mobile number">
              <input type="tel" maxLength={30} value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="e.g. 0300 1234567" />
            </Field>
            <Field label="Home address" wide>
              <input maxLength={250} value={profile.address} onChange={e => setP('address', e.target.value)} />
            </Field>
          </Section>

          <Section title="Job">
            <Field label="Designation">
              <input maxLength={60} value={form.designation} onChange={e => set('designation', e.target.value)} list="hr-designations" placeholder="e.g. Waiter, Chef, Cashier" />
              <datalist id="hr-designations">
                {['Manager', 'Head chef', 'Chef', 'Cook', 'Tandoor cook', 'Helper', 'Waiter', 'Cashier', 'Store keeper', 'Dishwasher', 'Cleaner', 'Rider', 'Guard'].map(d => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </Field>
            <Field label="Department">
              <input maxLength={60} value={profile.department} onChange={e => setP('department', e.target.value)} list="hr-departments" placeholder="e.g. Kitchen, Service" />
              <datalist id="hr-departments">
                {['Kitchen', 'Service', 'Counter', 'Store', 'Delivery', 'Cleaning', 'Management', 'Security'].map(d => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </Field>
            <Field label="Employment type">
              <select value={profile.employmentType} onChange={e => setP('employmentType', e.target.value as EmployeeProfile['employmentType'])}>
                {Object.entries(EMPLOYMENT_TYPES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Joining date *">
              <input type="date" value={form.joinDate} onChange={e => set('joinDate', e.target.value)} />
            </Field>
            <Field label="Shift">
              <select value={form.shiftId} onChange={e => set('shiftId', e.target.value)}>
                <option value="">No fixed shift</option>
                {data.shifts.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.start}–{s.end})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Attendance machine ID / PIN *">
              <input inputMode="numeric" maxLength={9} value={form.pin} onChange={e => set('pin', e.target.value.replace(/\D/g, ''))} />
            </Field>
            <Field label="Employee code (optional)">
              <input maxLength={20} value={form.code} onChange={e => set('code', e.target.value)} />
            </Field>
          </Section>
          {!data.shifts.length && <p className="store-muted hr-tip">Tip: add shifts later (Shifts tab) so late arrivals and overtime can be worked out.</p>}

          <Section title="Emergency contact">
            <Field label="Name">
              <input maxLength={100} value={profile.emergencyName} onChange={e => setP('emergencyName', e.target.value)} />
            </Field>
            <Field label="Relation">
              <input maxLength={40} value={profile.emergencyRelation} onChange={e => setP('emergencyRelation', e.target.value)} placeholder="e.g. Brother, Father" />
            </Field>
            <Field label="Phone">
              <input type="tel" maxLength={30} value={profile.emergencyPhone} onChange={e => setP('emergencyPhone', e.target.value)} />
            </Field>
          </Section>

          {data.permissions.pay ? (
            <Section title="Salary & payment" note="Only the owner can see or change this.">
              <Field label="Paid by">
                <select value={form.salaryType} onChange={e => set('salaryType', e.target.value as Employee['salaryType'])}>
                  <option value="monthly">Monthly salary</option>
                  <option value="daily">Per day (daily wage)</option>
                  <option value="hourly">Per hour</option>
                </select>
              </Field>
              <Field label={form.salaryType === 'monthly' ? 'Monthly salary (Rs)' : form.salaryType === 'daily' ? 'Pay per day (Rs)' : 'Pay per hour (Rs)'}>
                <input type="number" min="0" step="1" inputMode="numeric" value={form.salary} onChange={e => set('salary', e.target.value)} />
              </Field>
              <Field label="Salary paid in">
                <select value={bank.method} onChange={e => setB('method', e.target.value as EmployeeBank['method'])}>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank account</option>
                  <option value="mobile-wallet">Mobile wallet (JazzCash / Easypaisa)</option>
                </select>
              </Field>
              {bank.method !== 'cash' && (
                <>
                  <Field label={bank.method === 'bank' ? 'Bank name' : 'Wallet'}>
                    <input maxLength={80} value={bank.bankName} onChange={e => setB('bankName', e.target.value)} placeholder={bank.method === 'bank' ? 'e.g. HBL, Meezan' : 'e.g. JazzCash'} />
                  </Field>
                  <Field label="Account title">
                    <input maxLength={100} value={bank.accountTitle} onChange={e => setB('accountTitle', e.target.value)} />
                  </Field>
                  <Field label={bank.method === 'bank' ? 'Account number / IBAN' : 'Wallet number'}>
                    <input maxLength={40} value={bank.accountNumber} onChange={e => setB('accountNumber', e.target.value)} />
                  </Field>
                </>
              )}
            </Section>
          ) : (
            <p className="store-muted hr-tip">Salary and bank details are set by the owner.</p>
          )}
          <label className="store-check hr-tip">
            <input type="checkbox" checked={form.overtime} onChange={e => set('overtime', e.target.checked)} /> Pay overtime (time after shift end, and work on off days)
          </label>

          <Section title="Notes">
            <Field label="Anything else (documents received, uniform, medical, references…)" wide>
              <textarea rows={3} maxLength={1000} value={profile.notes} onChange={e => setP('notes', e.target.value)} />
            </Field>
          </Section>

          <DocumentQueue queued={queued} onChange={setQueued} disabled={busy} />
          {employee && <p className="store-muted hr-tip">Files already saved for {employee.name} are on the profile (tap the name in the list).</p>}

          {error && <p className="store-error">{error}</p>}
          <div className="store-form-actions hr-form-actions">
            {employee && (
              <button type="button" className="store-btn ghost" disabled={busy} onClick={() => void save(!form.active)}>
                {form.active ? 'Mark as left' : 'Bring back'}
              </button>
            )}
            <span className="spacer" />
            <button type="button" className="store-btn ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="store-btn" disabled={busy}>
              {uploading ? 'Uploading documents…' : busy ? 'Saving…' : employee ? 'Save changes' : 'Add employee'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}

/** Read-only profile with this month's attendance; printable for the staff file. */
function EmployeeProfileCard({ data, employee, onClose, onEdit }: { data: HrData; employee: Employee; onClose: () => void; onEdit: () => void }) {
  const month = data.now.slice(0, 7)
  const [days, setDays] = useState<DayRecord[] | null>(null)
  const p = { ...EMPTY_PROFILE, ...employee.profile }
  const shift = data.shifts.find(s => s.id === employee.shiftId)

  useEffect(() => {
    let alive = true
    const from = month + '-01'
    const to = addDays(from, monthDays(month) - 1)
    hrApi<{ days: DayRecord[] }>(`attendance?from=${from}&to=${to}`)
      .then(result => {
        if (alive) setDays(result.days.filter(d => d.employeeId === employee.id))
      })
      .catch(() => {
        if (alive) setDays([])
      })
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', close)
    return () => {
      alive = false
      window.removeEventListener('keydown', close)
    }
  }, [employee.id, month, onClose])

  const count = (test: (d: DayRecord) => boolean) => (days || []).filter(test).length
  const rows: [string, string][] = [
    ['Father’s / husband’s name', p.guardianName],
    ['CNIC / ID', p.idNumber],
    ['Date of birth', p.birthDate ? `${p.birthDate} (${age(p.birthDate, data.now.slice(0, 10))})` : ''],
    ['Gender', p.gender ? p.gender[0].toUpperCase() + p.gender.slice(1) : ''],
    ['Mobile', employee.phone],
    ['Address', p.address],
    ['Designation', employee.designation],
    ['Department', p.department],
    ['Employment type', EMPLOYMENT_TYPES[p.employmentType]],
    ['Joined', employee.joinDate],
    ['Left', employee.active ? '' : p.leftDate || 'Yes'],
    ['Shift', shift ? `${shift.name} ${shift.start}–${shift.end}, off: ${shift.offDays.map(d => DAYS[d]).join(', ') || 'none'}` : 'No fixed shift'],
    ['Attendance ID / PIN', employee.pin],
    ['Employee code', employee.code],
    ['Emergency contact', [p.emergencyName, p.emergencyRelation && `(${p.emergencyRelation})`, p.emergencyPhone].filter(Boolean).join(' ')],
    ...(data.permissions.pay
      ? ([
          ['Salary', payText(employee)],
          ['Overtime', employee.overtime ? 'Paid' : 'Not paid'],
          ['Salary paid in', employee.bank ? (employee.bank.method === 'cash' ? 'Cash' : [employee.bank.bankName, employee.bank.accountTitle, employee.bank.accountNumber].filter(Boolean).join(' · ')) : 'Cash'],
        ] as [string, string][])
      : []),
    ['Notes', p.notes],
  ]

  const card = (
    <section className="hr-profile">
      <header>
        <div className="hr-avatar">{employee.name.slice(0, 1).toUpperCase()}</div>
        <div>
          <h2>{employee.name}</h2>
          <p>
            {employee.designation || 'Staff'}
            {p.department ? ` · ${p.department}` : ''} · {employee.active ? 'Working' : 'Left'}
          </p>
        </div>
      </header>
      <dl>
        {rows
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <h3>This month</h3>
      {!days ? (
        <p className="store-muted">Loading attendance…</p>
      ) : (
        <div className="hr-profile-stats">
          <span>Present {count(d => d.status === 'present' || d.status === 'late')}</span>
          <span>Late {count(d => d.lateMin > 0)}</span>
          <span>Half days {count(d => d.status === 'half-day')}</span>
          <span>Absent {count(d => d.status === 'absent')}</span>
          <span>Leave {count(d => d.status === 'leave' || d.status === 'unpaid-leave')}</span>
          <span>Worked {hours((days || []).reduce((s, d) => s + d.workedMin, 0))}</span>
          <span>Overtime {hours((days || []).reduce((s, d) => s + d.overtimeMin, 0))}</span>
        </div>
      )}
      {days && days.some(d => d.status === 'absent' || d.lateMin > 0) && (
        <p className="store-muted">
          {days
            .filter(d => d.status === 'absent' || d.lateMin > 0)
            .slice(-8)
            .map(d => `${d.date.slice(8)}: ${d.status === 'absent' ? STATUS_LABEL.absent : `late ${d.lateMin} min`}`)
            .join(' · ')}
        </p>
      )}
    </section>
  )

  return createPortal(
    <>
      <div className="store-shell embedded hr-modal-wrap">
        <div className="store-modal" role="dialog" aria-modal="true" aria-label={'Profile ' + employee.name} onClick={onClose}>
          <div className="store-modal-body hr-profile-body" onClick={e => e.stopPropagation()}>
            {card}
            {/* On screen only; the printed profile does not list the files. */}
            <EmployeeDocuments employeeId={employee.id} />
            <div className="store-form-actions">
              <span className="spacer" />
              <button className="store-btn ghost" onClick={onClose}>
                Close
              </button>
              <button className="store-btn ghost" onClick={() => window.print()}>
                <Printer size={14} /> Print
              </button>
              <button className="store-btn" onClick={onEdit}>
                <Pencil size={14} /> Edit
              </button>
            </div>
          </div>
        </div>
      </div>
      <div className="hr-print-only">{card}</div>
    </>,
    document.body
  )
}

// ---------------------------------------------------------------- shifts

export function Shifts({ data, onDone }: { data: HrData; onDone: (message: string) => void }) {
  const [editing, setEditing] = useState<Shift | 'new' | null>(data.shifts.length ? null : 'new')
  return (
    <section className="store-card wide">
      <div className="store-card-head">
        <div>
          <h2>Shifts</h2>
          <small className="store-muted">Late is counted after the grace minutes. A shift that ends after midnight (e.g. 18:00–02:00) is handled automatically.</small>
        </div>
        <button className="store-btn" onClick={() => setEditing('new')}>
          <Plus size={14} /> Add shift
        </button>
      </div>
      {editing && <ShiftForm shift={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onDone={onDone} />}
      {data.shifts.length > 0 && (
        <div className="store-table-wrap">
          <table className="store-table">
            <thead>
              <tr>
                <th>Shift</th>
                <th>Time</th>
                <th className="num">Late after</th>
                <th className="num">Half day if late over</th>
                <th>Weekly off</th>
                <th className="num">Staff</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.shifts.map(s => (
                <tr key={s.id}>
                  <td>
                    <strong>{s.name}</strong>
                    {!s.active && <small> · not used</small>}
                  </td>
                  <td>
                    {s.start} – {s.end}
                    {s.end < s.start && <small> (next day)</small>}
                  </td>
                  <td className="num">{s.graceMin} min</td>
                  <td className="num">{s.halfDayLateMin ? `${s.halfDayLateMin} min` : '—'}</td>
                  <td>{s.offDays.length ? s.offDays.map(d => DAYS[d]).join(', ') : 'None'}</td>
                  <td className="num">{data.employees.filter(e => e.active && e.shiftId === s.id).length}</td>
                  <td className="actions">
                    <button className="icon-btn" aria-label={'Edit ' + s.name} onClick={() => setEditing(s)}>
                      <Pencil size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function ShiftForm({ shift, onClose, onDone }: { shift?: Shift; onClose: () => void; onDone: (message: string) => void }) {
  const [form, setForm] = useState({
    name: shift?.name || 'Morning',
    start: shift?.start || '09:00',
    end: shift?.end || '17:00',
    graceMin: String(shift?.graceMin ?? 10),
    halfDayLateMin: String(shift?.halfDayLateMin ?? 120),
    offDays: shift?.offDays || [],
    active: shift?.active ?? true,
  })
  const [error, setError] = useState('')
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm(prev => ({ ...prev, [key]: value }))

  return (
    <div className="store-inline-form">
      <h3>{shift ? 'Edit ' + shift.name : 'Add shift'}</h3>
      <div className="store-fields">
        <label className="store-field">
          <span>Name</span>
          <input autoFocus maxLength={60} value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Morning, Evening, Night" />
        </label>
        <label className="store-field">
          <span>Starts</span>
          <input type="time" value={form.start} onChange={e => set('start', e.target.value)} />
        </label>
        <label className="store-field">
          <span>Ends</span>
          <input type="time" value={form.end} onChange={e => set('end', e.target.value)} />
        </label>
        <label className="store-field">
          <span>Late after (grace, minutes)</span>
          <input type="number" min={0} max={240} value={form.graceMin} onChange={e => set('graceMin', e.target.value)} />
        </label>
        <label className="store-field">
          <span>Half day if late more than (minutes, 0 = never)</span>
          <input type="number" min={0} max={720} value={form.halfDayLateMin} onChange={e => set('halfDayLateMin', e.target.value)} />
        </label>
      </div>
      <div className="hr-days">
        <span className="store-label">Weekly off day(s)</span>
        {DAYS.map((name, index) => (
          <label key={name} className="store-check">
            <input
              type="checkbox"
              checked={form.offDays.includes(index)}
              onChange={() => set('offDays', form.offDays.includes(index) ? form.offDays.filter(d => d !== index) : [...form.offDays, index])}
            />{' '}
            {name}
          </label>
        ))}
      </div>
      {shift && (
        <label className="store-check">
          <input type="checkbox" checked={form.active} onChange={e => set('active', e.target.checked)} /> In use
        </label>
      )}
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button className="store-btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          className="store-btn"
          onClick={() =>
            void hrApi(shift ? `shifts/${shift.id}` : 'shifts', {
              ...form,
              graceMin: Number(form.graceMin) || 0,
              halfDayLateMin: Number(form.halfDayLateMin) || 0,
            })
              .then(() => {
                onClose()
                onDone(`Shift ${form.name} saved.`)
              })
              .catch(e => setError(e.message))
          }
        >
          Save shift
        </button>
      </div>
    </div>
  )
}
