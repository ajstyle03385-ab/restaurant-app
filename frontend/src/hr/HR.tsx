import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarDays, Clock3, Cpu, Download, Plus, RefreshCw, Settings2, Users, Wallet, X } from 'lucide-react'
import { addDays, hours, hrApi, monthDays, monthLabel, STATUS_LABEL, STATUS_SHORT, time, type DayRecord, type HrData, type Punch } from './api'
import { Employees, Shifts } from './HrPeople'
import { LeavesAndPay, PayrollTab } from './HrPay'
import { DevicesTab, HrSettingsTab } from './HrDevices'
import { downloadCsv } from '../store/api'
import '../Store.css'
import './HR.css'

export type Tab = 'today' | 'sheet' | 'employees' | 'shifts' | 'leaves' | 'payroll' | 'devices' | 'settings'

/** Admin → HR & Payroll. */
export default function HR({ initialTab = 'today' }: { initialTab?: Tab }) {
  const [data, setData] = useState<HrData | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<Tab>(initialTab)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion(v => v + 1), [])

  useEffect(() => {
    let alive = true
    hrApi<HrData>('bootstrap')
      .then(next => {
        if (!alive) return
        setData(next)
        setError('')
      })
      .catch(problem => {
        if (alive) setError(problem instanceof Error ? problem.message : 'Could not open HR.')
      })
    return () => {
      alive = false
    }
  }, [version])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  const done = (message: string) => {
    setNotice(message)
    reload()
  }

  if (!data) return <div className="store-shell embedded"><div className="store-empty">{error || 'Opening HR…'}</div></div>

  const tabs: { id: Tab; label: string; icon: typeof Users; ownerOnly?: boolean }[] = [
    { id: 'today', label: 'Today', icon: Clock3 },
    { id: 'sheet', label: 'Attendance sheet', icon: CalendarDays },
    { id: 'employees', label: 'Employees', icon: Users },
    { id: 'shifts', label: 'Shifts', icon: Clock3 },
    { id: 'leaves', label: data.permissions.pay ? 'Leaves & advances' : 'Leaves', icon: CalendarDays },
    { id: 'payroll', label: 'Payroll', icon: Wallet, ownerOnly: true },
    { id: 'devices', label: 'Devices & kiosk', icon: Cpu },
    { id: 'settings', label: 'Rules', icon: Settings2, ownerOnly: true },
  ]

  return (
    <div className="store-shell embedded hr">
      <header className="store-head">
        <div>
          <p className="store-eyebrow">HR · Attendance · Payroll</p>
          <h1>HR & Payroll</h1>
          <p className="store-sub">Attendance comes from the fingerprint/face device, the PIN kiosk or a USB file. Late, overtime and salary are worked out automatically.</p>
        </div>
        <button className="store-btn ghost" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>
      <nav className="store-tabs" aria-label="HR sections">
        {tabs
          .filter(t => !t.ownerOnly || data.permissions.pay)
          .map(t => {
            const Icon = t.icon
            return (
              <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
                <Icon size={15} />
                <span>{t.label}</span>
              </button>
            )
          })}
      </nav>
      {error && <div className="store-alert">{error}</div>}
      {notice && <div className="store-notice">{notice}</div>}

      {data.employees.filter(e => e.active).length === 0 && tab !== 'employees' && tab !== 'shifts' && tab !== 'devices' && (
        <div className="store-card hr-start">
          <h2>Start here</h2>
          <ol>
            <li>
              <button className="link-btn" onClick={() => setTab('shifts')}>
                <strong>Add your shifts</strong>
              </button>{' '}
              — e.g. Morning 09:00–17:00, Night 18:00–02:00, with the late grace minutes and weekly off day.
            </li>
            <li>
              <button className="link-btn" onClick={() => setTab('employees')}>
                <strong>Add employees</strong>
              </button>{' '}
              — the <em>Device ID / PIN</em> must be the same number as the user ID on the attendance machine.
            </li>
            <li>
              <button className="link-btn" onClick={() => setTab('devices')}>
                <strong>Connect the device</strong>
              </button>{' '}
              (or use the PIN kiosk on a tablet until it arrives).
            </li>
          </ol>
        </div>
      )}

      {tab === 'today' && <Today data={data} version={version} onDone={done} />}
      {tab === 'sheet' && <Sheet data={data} version={version} />}
      {tab === 'employees' && <Employees data={data} onDone={done} />}
      {tab === 'shifts' && <Shifts data={data} onDone={done} />}
      {tab === 'leaves' && <LeavesAndPay data={data} onDone={done} />}
      {tab === 'payroll' && data.permissions.pay && <PayrollTab data={data} onDone={done} />}
      {tab === 'devices' && <DevicesTab data={data} onDone={done} />}
      {tab === 'settings' && data.permissions.pay && <HrSettingsTab data={data} onDone={done} />}
    </div>
  )
}

function useAttendance(from: string, to: string, version: number) {
  const [result, setResult] = useState<{ days: DayRecord[]; punches: Punch[]; now: string } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    hrApi<{ days: DayRecord[]; punches: Punch[]; now: string }>(`attendance?from=${from}&to=${to}`)
      .then(next => {
        if (alive) setResult(next)
      })
      .catch(problem => {
        if (alive) setError(problem instanceof Error ? problem.message : 'Could not load attendance.')
      })
    return () => {
      alive = false
    }
  }, [from, to, version])
  return { result, error }
}

// ---------------------------------------------------------------- today

function Today({ data, version, onDone }: { data: HrData; version: number; onDone: (message: string) => void }) {
  const [date, setDate] = useState(data.now.slice(0, 10))
  const [tick, setTick] = useState(0)
  const { result, error } = useAttendance(date, date, version + tick)
  const [manual, setManual] = useState<string | null>(null)

  useEffect(() => {
    const timer = window.setInterval(() => setTick(t => t + 1), 30000)
    return () => clearInterval(timer)
  }, [])

  const employees = data.employees.filter(e => e.active)
  const days = result?.days || []
  const count = (test: (d: DayRecord) => boolean) => days.filter(test).length
  const inside = days.filter(d => d.in && !d.out)

  return (
    <section className="store-grid">
      <div className="store-kpis">
        <Stat label="Staff" value={employees.length} />
        <Stat label="On time" value={count(d => d.status === 'present')} tone="ok" />
        <Stat label="Late" value={count(d => d.lateMin > 0)} tone="warn" />
        <Stat label="Absent" value={count(d => d.status === 'absent')} tone="bad" />
        <Stat label="On leave / off" value={count(d => ['leave', 'unpaid-leave', 'off'].includes(d.status))} />
        <Stat label="Inside now" value={inside.length} />
      </div>
      <div className="store-card wide">
        <div className="store-toolbar">
          <label className="store-field inline">
            <span>Date</span>
            <input type="date" value={date} max={data.now.slice(0, 10)} onChange={e => setDate(e.target.value || data.now.slice(0, 10))} />
          </label>
          <span className="spacer" />
          <span className="store-muted">Updates every 30 seconds</span>
        </div>
        {error && <p className="store-error">{error}</p>}
        {!result ? (
          <p className="store-muted pad">Loading…</p>
        ) : employees.length === 0 ? (
          <p className="store-muted pad">No employees yet.</p>
        ) : (
          <div className="store-table-wrap">
            <table className="store-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Shift</th>
                  <th>Status</th>
                  <th>In</th>
                  <th>Out</th>
                  <th className="num">Late</th>
                  <th className="num">Worked</th>
                  <th className="num">Overtime</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {employees.map(employee => {
                  const day = days.find(d => d.employeeId === employee.id)
                  const shift = data.shifts.find(s => s.id === employee.shiftId)
                  return (
                    <tr key={employee.id}>
                      <td>
                        <strong>{employee.name}</strong>
                        <small> · {employee.designation || 'Staff'} · ID {employee.pin}</small>
                      </td>
                      <td>{shift ? `${shift.name} ${shift.start}–${shift.end}` : '—'}</td>
                      <td>
                        {day && <span className={'hr-status ' + day.status}>{STATUS_LABEL[day.status]}</span>}
                        {day?.missingOut && <small className="minus"> · no check-out</small>}
                      </td>
                      <td>{time(day?.in)}</td>
                      <td>{day?.in && !day.out ? <span className="plus">inside</span> : time(day?.out)}</td>
                      <td className={'num ' + (day?.lateMin ? 'minus' : '')}>{day?.lateMin ? `${day.lateMin} min` : '—'}</td>
                      <td className="num">{hours(day?.workedMin || 0)}</td>
                      <td className="num">{hours(day?.overtimeMin || 0)}</td>
                      <td className="actions">
                        <button className="icon-btn" title="Add a missed punch" aria-label={'Add punch for ' + employee.name} onClick={() => setManual(employee.id)}>
                          <Plus size={14} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {manual && <ManualPunch data={data} employeeId={manual} date={date} onClose={() => setManual(null)} onDone={onDone} />}
      </div>
      {result && result.punches.length > 0 && (
        <div className="store-card wide">
          <h2 className="hr-h2">Punches on this day</h2>
          <div className="store-table-wrap">
            <table className="store-table compact">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Employee</th>
                  <th>From</th>
                  <th>Note</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {result.punches.map(p => (
                  <tr key={p.id}>
                    <td>{time(p.at)}</td>
                    <td>{data.employees.find(e => e.id === p.employeeId)?.name || <span className="minus">Unknown ID {p.pin}</span>}</td>
                    <td>{p.source === 'device' ? `Device ${p.device}` : p.source === 'kiosk' ? 'PIN kiosk' : p.source === 'import' ? 'USB file' : `Manual (${p.by})`}</td>
                    <td>{p.note}</td>
                    <td className="actions">
                      {data.permissions.deletePunch && (
                        <button
                          className="icon-btn"
                          aria-label="Delete punch"
                          onClick={() =>
                            window.confirm(`Delete the ${time(p.at)} punch?`) &&
                            void hrApi(`punches/${p.id}/delete`, {})
                              .then(() => onDone('Punch deleted.'))
                              .catch(e => alert(e.message))
                          }
                        >
                          <X size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className={'store-kpi hr-stat ' + (tone || '')}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function ManualPunch({ data, employeeId, date, onClose, onDone }: { data: HrData; employeeId: string; date: string; onClose: () => void; onDone: (message: string) => void }) {
  const employee = data.employees.find(e => e.id === employeeId)!
  const [at, setAt] = useState(date + 'T09:00')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  return (
    <div className="store-inline-form">
      <h3>Add a missed punch for {employee.name}</h3>
      <div className="store-fields">
        <label className="store-field">
          <span>Date and time</span>
          <input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} />
        </label>
        <label className="store-field">
          <span>Reason (required)</span>
          <input maxLength={120} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Forgot to punch out, device was off" />
        </label>
      </div>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button className="store-btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          className="store-btn"
          onClick={() =>
            void hrApi('punches', { employeeId, at: at.replace('T', ' '), note })
              .then(() => {
                onClose()
                onDone(`Punch added for ${employee.name}.`)
              })
              .catch(e => setError(e.message))
          }
        >
          Add punch
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- monthly sheet

function Sheet({ data, version }: { data: HrData; version: number }) {
  const [month, setMonth] = useState(data.now.slice(0, 7))
  const from = month + '-01'
  const to = addDays(from, monthDays(month) - 1)
  const { result, error } = useAttendance(from, to, version)
  const dates = useMemo(() => Array.from({ length: monthDays(month) }, (_, i) => addDays(from, i)), [month, from])
  const days = result?.days || []
  // Someone who left during this month keeps their row, so the days behind their last pay can be checked.
  const employees = data.employees.filter(e => e.active || days.some(d => d.employeeId === e.id && d.status !== 'not-joined'))
  const cell = (employeeId: string, date: string) => days.find(d => d.employeeId === employeeId && d.date === date)

  return (
    <section className="store-card wide">
      <div className="store-toolbar">
        <label className="store-field inline">
          <span>Month</span>
          <input type="month" value={month} max={data.now.slice(0, 7)} onChange={e => setMonth(e.target.value || data.now.slice(0, 7))} />
        </label>
        <div className="hr-legend">
          {(['present', 'late', 'half-day', 'absent', 'leave', 'unpaid-leave', 'off'] as const).map(s => (
            <span key={s}>
              <i className={'hr-cell ' + s}>{STATUS_SHORT[s]}</i> {STATUS_LABEL[s]}
            </span>
          ))}
        </div>
        <span className="spacer" />
        <button
          className="store-btn ghost"
          disabled={!result}
          onClick={() =>
            downloadCsv(`attendance-${month}.csv`, [
              ['Employee', 'ID', ...dates.map(d => d.slice(8)), 'Present', 'Late', 'Half days', 'Absent', 'Leave', 'Overtime hours'],
              ...employees.map(e => {
                const mine = days.filter(d => d.employeeId === e.id)
                return [
                  e.name,
                  e.pin,
                  ...dates.map(d => STATUS_SHORT[cell(e.id, d)?.status || 'future']),
                  mine.filter(d => d.status === 'present' || d.status === 'late').length,
                  mine.filter(d => d.lateMin > 0).length,
                  mine.filter(d => d.status === 'half-day').length,
                  mine.filter(d => d.status === 'absent').length,
                  mine.filter(d => d.status === 'leave' || d.status === 'unpaid-leave').length,
                  Math.round(mine.reduce((s, d) => s + d.overtimeMin, 0) / 6) / 10,
                ]
              }),
            ])
          }
        >
          <Download size={14} /> CSV
        </button>
      </div>
      <p className="store-muted">{monthLabel(month)} · hover a cell for in/out times</p>
      {error && <p className="store-error">{error}</p>}
      {!result ? (
        <p className="store-muted pad">Loading…</p>
      ) : (
        <div className="store-table-wrap">
          <table className="hr-sheet">
            <thead>
              <tr>
                <th className="hr-name">Employee</th>
                {dates.map(d => (
                  <th key={d}>{Number(d.slice(8))}</th>
                ))}
                <th>P</th>
                <th>L</th>
                <th>A</th>
                <th>OT</th>
              </tr>
            </thead>
            <tbody>
              {employees.map(e => {
                const mine = days.filter(d => d.employeeId === e.id)
                return (
                  <tr key={e.id}>
                    <td className="hr-name">{e.name}</td>
                    {dates.map(d => {
                      const r = cell(e.id, d)
                      return (
                        <td key={d}>
                          {r && STATUS_SHORT[r.status] && (
                            <i
                              className={'hr-cell ' + r.status + (r.missingOut ? ' missing' : '')}
                              title={`${d} · ${STATUS_LABEL[r.status]}${r.in ? ` · in ${time(r.in)}` : ''}${r.out ? ` · out ${time(r.out)}` : ''}${r.lateMin ? ` · late ${r.lateMin} min` : ''}${r.missingOut ? ' · no check-out' : ''}`}
                            >
                              {STATUS_SHORT[r.status]}
                            </i>
                          )}
                        </td>
                      )
                    })}
                    <td className="num">{mine.filter(d => d.status === 'present' || d.status === 'late').length}</td>
                    <td className="num">{mine.filter(d => d.lateMin > 0).length}</td>
                    <td className="num">{mine.filter(d => d.status === 'absent').length}</td>
                    <td className="num">{Math.round(mine.reduce((s, d) => s + d.overtimeMin, 0) / 6) / 10}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
