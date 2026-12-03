import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Download, Lock, Printer, Trash2, Unlock } from 'lucide-react'
import { hrApi, monthLabel, rs, type HrData, type PayLine, type Payroll } from './api'
import { downloadCsv } from '../store/api'

// ---------------------------------------------------------------- leaves, advances, bonuses, deductions

export function LeavesAndPay({ data, onDone }: { data: HrData; onDone: (message: string) => void }) {
  const employees = data.employees.filter(e => e.active)
  const today = data.now.slice(0, 10)
  const [leave, setLeave] = useState({ employeeId: employees[0]?.id || '', from: today, to: today, kind: 'paid', note: '' })
  const [adj, setAdj] = useState({ employeeId: employees[0]?.id || '', month: today.slice(0, 7), kind: 'advance', amount: '', note: '' })
  const [error, setError] = useState('')
  const name = (id: string) => data.employees.find(e => e.id === id)?.name || '—'
  const recentLeaves = [...data.leaves].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60)
  const recentAdj = [...data.adjustments].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60)

  if (!employees.length) return <p className="store-card pad store-muted">Add employees first.</p>

  return (
    <section className="store-grid">
      <div className="store-card">
        <h2 className="hr-h2">Leave</h2>
        <div className="store-fields">
          <label className="store-field">
            <span>Employee</span>
            <select value={leave.employeeId} onChange={e => setLeave({ ...leave, employeeId: e.target.value })}>
              {employees.map(e => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <label className="store-field">
            <span>Type</span>
            <select value={leave.kind} onChange={e => setLeave({ ...leave, kind: e.target.value })}>
              <option value="paid">Paid leave</option>
              <option value="sick">Sick leave (paid)</option>
              <option value="unpaid">Unpaid leave (salary cut)</option>
            </select>
          </label>
          <label className="store-field">
            <span>From</span>
            <input type="date" value={leave.from} onChange={e => setLeave({ ...leave, from: e.target.value, to: e.target.value > leave.to ? e.target.value : leave.to })} />
          </label>
          <label className="store-field">
            <span>To</span>
            <input type="date" value={leave.to} min={leave.from} onChange={e => setLeave({ ...leave, to: e.target.value })} />
          </label>
        </div>
        <label className="store-field">
          <span>Note (optional)</span>
          <input maxLength={120} value={leave.note} onChange={e => setLeave({ ...leave, note: e.target.value })} />
        </label>
        <div className="store-form-actions">
          <span className="spacer" />
          <button
            className="store-btn"
            onClick={() =>
              void hrApi<{ result: unknown[] }>('leaves', leave)
                .then(r => onDone(`${r.result.length} leave day(s) added for ${name(leave.employeeId)}.`))
                .catch(e => setError(e.message))
            }
          >
            Add leave
          </button>
        </div>
        {recentLeaves.length > 0 && (
          <div className="store-table-wrap">
            <table className="store-table compact">
              <tbody>
                {recentLeaves.map(l => (
                  <tr key={l.id}>
                    <td>{l.date}</td>
                    <td>{name(l.employeeId)}</td>
                    <td>
                      <span className={'hr-status ' + (l.kind === 'unpaid' ? 'unpaid-leave' : 'leave')}>{l.kind}</span>
                    </td>
                    <td>{l.note}</td>
                    <td className="actions">
                      <button className="icon-btn" aria-label="Remove leave" onClick={() => void hrApi(`leaves/${l.id}/delete`, {}).then(() => onDone('Leave removed.')).catch(e => setError(e.message))}>
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {data.permissions.pay && (
        <div className="store-card">
          <h2 className="hr-h2">Advance, bonus or deduction</h2>
          <div className="store-fields">
            <label className="store-field">
              <span>Employee</span>
              <select value={adj.employeeId} onChange={e => setAdj({ ...adj, employeeId: e.target.value })}>
                {employees.map(e => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="store-field">
              <span>Type</span>
              <select value={adj.kind} onChange={e => setAdj({ ...adj, kind: e.target.value })}>
                <option value="advance">Advance (taken from salary)</option>
                <option value="bonus">Bonus (added)</option>
                <option value="deduction">Deduction / fine</option>
              </select>
            </label>
            <label className="store-field">
              <span>Salary month</span>
              <input type="month" value={adj.month} onChange={e => setAdj({ ...adj, month: e.target.value })} />
            </label>
            <label className="store-field">
              <span>Amount (Rs)</span>
              <input type="number" min="1" inputMode="numeric" value={adj.amount} onChange={e => setAdj({ ...adj, amount: e.target.value })} />
            </label>
          </div>
          <label className="store-field">
            <span>Note (optional)</span>
            <input maxLength={120} value={adj.note} onChange={e => setAdj({ ...adj, note: e.target.value })} placeholder="e.g. Eid advance, broken plates" />
          </label>
          <div className="store-form-actions">
            <span className="spacer" />
            <button
              className="store-btn"
              onClick={() =>
                void hrApi('adjustments', { ...adj, amount: Number(adj.amount) })
                  .then(() => {
                    setAdj({ ...adj, amount: '', note: '' })
                    onDone(`${adj.kind} saved for ${name(adj.employeeId)}.`)
                  })
                  .catch(e => setError(e.message))
              }
            >
              Save
            </button>
          </div>
          {recentAdj.length > 0 && (
            <div className="store-table-wrap">
              <table className="store-table compact">
                <tbody>
                  {recentAdj.map(a => (
                    <tr key={a.id}>
                      <td>{a.month}</td>
                      <td>{name(a.employeeId)}</td>
                      <td>{a.kind}</td>
                      <td className={'num ' + (a.kind === 'bonus' ? 'plus' : 'minus')}>
                        {a.kind === 'bonus' ? '+' : '−'}
                        {rs(a.amountCents)}
                      </td>
                      <td>{a.note}</td>
                      <td className="actions">
                        <button className="icon-btn" aria-label="Remove" onClick={() => void hrApi(`adjustments/${a.id}/delete`, {}).then(() => onDone('Removed.')).catch(e => setError(e.message))}>
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {error && <p className="store-error wide">{error}</p>}
    </section>
  )
}

// ---------------------------------------------------------------- payroll

export function PayrollTab({ data, onDone }: { data: HrData; onDone: (message: string) => void }) {
  const [month, setMonth] = useState(data.now.slice(0, 7))
  const [payroll, setPayroll] = useState<Payroll | null>(null)
  const [error, setError] = useState('')
  const [slip, setSlip] = useState<PayLine | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    hrApi<Payroll>('payroll?month=' + month)
      .then(next => {
        if (alive) {
          setPayroll(next)
          setError('')
        }
      })
      .catch(e => {
        if (alive) setError(e.message)
      })
    return () => {
      alive = false
    }
  }, [month, version])

  const act = (path: string, message: string) =>
    void hrApi(path, {})
      .then(() => {
        setVersion(v => v + 1)
        onDone(message)
      })
      .catch(e => setError(e.message))

  const lines = payroll?.lines || []
  const total = lines.reduce((sum, l) => sum + l.netCents, 0)
  const current = month === data.now.slice(0, 7)

  return (
    <section className="store-card wide">
      <div className="store-toolbar">
        <label className="store-field inline">
          <span>Month</span>
          <input type="month" value={month} max={data.now.slice(0, 7)} onChange={e => setMonth(e.target.value || data.now.slice(0, 7))} />
        </label>
        {payroll && <span className={'status ' + (payroll.status === 'draft' ? 'pending' : 'approved')}>{payroll.status === 'draft' ? 'Draft — live from attendance' : payroll.status === 'final' ? 'Final (locked)' : 'Paid'}</span>}
        <span className="spacer" />
        <button
          className="store-btn ghost"
          disabled={!lines.length}
          onClick={() =>
            downloadCsv(`payroll-${month}.csv`, [
              ['Employee', 'ID', 'Paid by', 'Salary', 'Present', 'Late', 'Half days', 'Absent', 'Unpaid leave', 'Paid leave', 'Overtime hours', 'Base', 'Absent cut', 'Late cut', 'Overtime', 'Bonus', 'Deduction', 'Advance', 'Net pay', 'Not recovered', 'Left on'],
              ...lines.map(l => [l.name, l.code, l.salaryType, l.salaryCents / 100, l.present, l.late, l.halfDays, l.absent, l.unpaidLeave, l.paidLeave, l.overtimeHours, l.baseCents / 100, l.absentCutCents / 100, l.lateCutCents / 100, l.overtimeCents / 100, l.bonusCents / 100, l.deductionCents / 100, l.advanceCents / 100, l.netCents / 100, (l.carryCents || 0) / 100, l.leftDate || '']),
            ])
          }
        >
          <Download size={14} /> CSV
        </button>
        {payroll?.status === 'draft' && (
          <button className="store-btn" disabled={!lines.length} onClick={() => window.confirm(`Lock ${monthLabel(month)} payroll? Attendance, leaves and advances for this month can not be changed after this (you can reopen it until it is marked paid).`) && act(`payroll/${month}/finalize`, `${monthLabel(month)} payroll locked.`)}>
            <Lock size={14} /> Finalise month
          </button>
        )}
        {payroll?.status === 'final' && (
          <>
            <button className="store-btn ghost" onClick={() => act(`payroll/${month}/reopen`, 'Payroll reopened.')}>
              <Unlock size={14} /> Reopen
            </button>
            <button className="store-btn approve" onClick={() => window.confirm('Mark all salaries for this month as paid?') && act(`payroll/${month}/paid`, 'Marked as paid.')}>
              <Check size={14} /> Mark paid
            </button>
          </>
        )}
      </div>
      {current && payroll?.status === 'draft' && <p className="store-muted">This month is still running: figures count attendance up to today. Finalise after the month ends.</p>}
      {error && <p className="store-error">{error}</p>}
      {!payroll ? (
        <p className="store-muted pad">Working out salaries…</p>
      ) : lines.length === 0 ? (
        <p className="store-muted pad">No employees in this payroll.</p>
      ) : (
        <>
          <div className="store-table-wrap">
            <table className="store-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th className="num">Salary</th>
                  <th className="num">Days present</th>
                  <th className="num">Late</th>
                  <th className="num">Absent / unpaid</th>
                  <th className="num">Cuts</th>
                  <th className="num">Overtime</th>
                  <th className="num">Bonus</th>
                  <th className="num">Advance / ded.</th>
                  <th className="num">Net pay</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map(l => (
                  <tr key={l.employeeId}>
                    <td>
                      <strong>{l.name}</strong>
                      {l.leftDate && <small> · left {l.leftDate}</small>}
                    </td>
                    <td className="num">
                      {rs(l.salaryCents)}
                      <small> /{l.salaryType === 'monthly' ? 'mo' : l.salaryType === 'daily' ? 'day' : 'hr'}</small>
                    </td>
                    <td className="num">
                      {l.present}
                      {l.halfDays ? <small> + {l.halfDays}½</small> : null}
                    </td>
                    <td className="num">{l.late}</td>
                    <td className="num">{l.absent + l.unpaidLeave}</td>
                    <td className="num minus">{l.absentCutCents + l.lateCutCents ? '−' + rs(l.absentCutCents + l.lateCutCents) : '—'}</td>
                    <td className="num plus">{l.overtimeCents ? `+${rs(l.overtimeCents)}` : '—'}</td>
                    <td className="num plus">{l.bonusCents ? `+${rs(l.bonusCents)}` : '—'}</td>
                    <td className="num minus">{l.advanceCents + l.deductionCents ? '−' + rs(l.advanceCents + l.deductionCents) : '—'}</td>
                    <td className="num">
                      <strong>{rs(l.netCents)}</strong>
                      {l.carryCents ? <small className="hr-carry">{l.leftDate ? `still owes ${rs(l.carryCents)}` : `${rs(l.carryCents)} moves to next month`}</small> : null}
                    </td>
                    <td className="actions">
                      <button className="icon-btn" title="Payslip" aria-label={'Payslip for ' + l.name} onClick={() => setSlip(l)}>
                        <Printer size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={9}>
                    <strong>Total to pay</strong>
                  </td>
                  <td className="num">
                    <strong>{rs(total)}</strong>
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="store-muted">
            Rules: one day = monthly salary ÷ {data.settings.dayBasis || 'days in month'}; {data.settings.latesPerDayCut ? `every ${data.settings.latesPerDayCut} lates cut 1 day` : 'lates are not cut'}; overtime after{' '}
            {data.settings.overtimeAfterMin} min at {data.settings.overtimeRate}× hourly pay. Change them in Rules.
          </p>
        </>
      )}
      {slip && <Payslip line={slip} month={month} status={payroll?.status || 'draft'} onClose={() => setSlip(null)} />}
    </section>
  )
}

function Payslip({ line, month, status, onClose }: { line: PayLine; month: string; status: string; onClose: () => void }) {
  const rows: [string, number][] = [
    [line.salaryType === 'monthly' ? 'Monthly salary' : line.salaryType === 'daily' ? 'Days worked × daily pay' : 'Hours worked × hourly pay', line.baseCents],
    ['Absent / unpaid leave / half days', -line.absentCutCents],
    ['Late arrivals', -line.lateCutCents],
    [`Overtime (${line.overtimeHours} h)`, line.overtimeCents],
    ['Bonus', line.bonusCents],
    ['Deductions', -line.deductionCents],
    ['Advance', -line.advanceCents],
  ]
  const slip = (
    <section className="hr-payslip">
      <h2>Salary slip</h2>
      <p>
        {monthLabel(month)} {status === 'draft' ? '(draft)' : status === 'paid' ? '(paid)' : ''}
      </p>
      <h3>{line.name}</h3>
      <p>
        Present {line.present}
        {line.halfDays ? ` + ${line.halfDays} half` : ''} · Late {line.late} · Absent {line.absent} · Leave {line.paidLeave} paid / {line.unpaidLeave} unpaid · Off {line.offDays}
      </p>
      <table>
        <tbody>
          {rows
            .filter(([, cents]) => cents !== 0)
            .map(([label, cents]) => (
              <tr key={label}>
                <td>{label}</td>
                <td>{(cents < 0 ? '− ' : '') + rs(Math.abs(cents))}</td>
              </tr>
            ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Net pay</td>
            <td>{rs(line.netCents)}</td>
          </tr>
        </tfoot>
      </table>
      {line.leftDate && <p>Last working day: {line.leftDate}</p>}
      {line.carryCents ? (
        <p>{line.leftDate ? `Advance still to be returned: ${rs(line.carryCents)}` : `Advance not recovered this month: ${rs(line.carryCents)}. It is taken from next month’s salary.`}</p>
      ) : null}
      <p className="hr-sign">Employee signature ____________________</p>
    </section>
  )
  return createPortal(
    <>
      <div className="store-modal" role="dialog" aria-modal="true" aria-label={'Payslip ' + line.name} onClick={onClose}>
        <div className="store-modal-body hr-slip-body" onClick={e => e.stopPropagation()}>
          {slip}
          <div className="store-form-actions">
            <span className="spacer" />
            <button className="store-btn ghost" onClick={onClose}>
              Close
            </button>
            <button className="store-btn" onClick={() => window.print()}>
              <Printer size={14} /> Print
            </button>
          </div>
        </div>
      </div>
      <div className="hr-print-only">{slip}</div>
    </>,
    document.body
  )
}
