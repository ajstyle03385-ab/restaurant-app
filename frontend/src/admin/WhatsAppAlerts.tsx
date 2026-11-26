import { useEffect, useState } from 'react'
import { Plus, Send, Trash2 } from 'lucide-react'
import { dateTime, showNumber, storeApi, type AlertLog, type AlertSettings } from '../store/api'
import '../Store.css'

type AlertsData = { settings: { alerts: AlertSettings }; whatsapp: { mode: 'live' | 'demo'; log: AlertLog[] } }

/**
 * Owner-only card in Admin → Settings & Backup: which admin WhatsApp numbers get alerts
 * (stock waiting for approval, low stock, dishes marked finished). Stored per installation, never in code.
 */
export default function WhatsAppAlerts() {
  const [data, setData] = useState<AlertsData | null>(null)
  const [version, setVersion] = useState(0)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    let alive = true
    storeApi<AlertsData>('bootstrap')
      .then(next => {
        if (alive) setData(next)
      })
      .catch(problem => {
        if (alive) setLoadError(problem instanceof Error ? problem.message : 'Could not load alert settings.')
      })
    return () => {
      alive = false
    }
  }, [version])

  if (!data) return <div className="record-form">{loadError || 'Loading WhatsApp alert settings…'}</div>
  return <AlertsForm key={version} data={data} reload={() => setVersion(v => v + 1)} />
}

function AlertsForm({ data, reload }: { data: AlertsData; reload: () => void }) {
  const alerts = data.settings.alerts
  const [branch, setBranch] = useState(alerts.branch)
  const [numbers, setNumbers] = useState<string[]>(alerts.numbers.length ? alerts.numbers.map(showNumber) : [''])
  const [approvals, setApprovals] = useState(alerts.approvals)
  const [lowStock, setLowStock] = useState(alerts.lowStock)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const live = data.whatsapp.mode === 'live'

  async function save() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await storeApi('settings', { alerts: { branch, numbers: numbers.map(n => n.trim()).filter(Boolean), approvals, lowStock } })
      setNotice('WhatsApp alert settings saved.')
      reload()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  async function test() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await storeApi<{ sent: { status: string }[] }>('alerts/test', {})
      const ok = result.sent.filter(s => s.status === 'sent').length
      setNotice(live ? `Test alert: ${ok} of ${result.sent.length} sent.` : 'Test written to the alert log (WhatsApp not connected yet).')
      reload()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not send the test.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="store-shell embedded store-card store-form wa-alerts"
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="store-card-head">
        <h2>WhatsApp alerts to admin</h2>
        <span className={'store-chip' + (live ? ' ok' : '')}>{live ? 'Connected — sent automatically' : 'Not connected — manual send only'}</span>
      </div>
      <p className="store-muted">
        Enter this restaurant’s admin numbers with country code (e.g. +92 300 1234567, +971 50 123 4567). They get an alert when stock is waiting for approval, a store item drops below its minimum, or the kitchen marks a dish finished.
        {!live && ' Until WhatsApp Business is connected on the server, store staff get a “Tell the admin on WhatsApp” button on each pending request instead.'}
      </p>
      <div className="store-fields">
        <label className="store-field">
          <span>Branch / restaurant name (shown in the alert)</span>
          <input maxLength={80} value={branch} onChange={e => setBranch(e.target.value)} placeholder="e.g. Table & Co. — Gulberg" />
        </label>
      </div>
      <div className="store-numbers">
        <p className="store-label">Admin WhatsApp numbers (up to 5)</p>
        {numbers.map((number, index) => (
          <div key={index} className="number-row">
            <input
              type="tel"
              inputMode="tel"
              maxLength={40}
              value={number}
              placeholder="+92 300 1234567"
              aria-label={`Admin number ${index + 1}`}
              onChange={e => setNumbers(prev => prev.map((n, i) => (i === index ? e.target.value : n)))}
            />
            {numbers.length > 1 && (
              <button type="button" className="icon-btn" aria-label="Remove number" onClick={() => setNumbers(prev => prev.filter((_, i) => i !== index))}>
                <Trash2 size={14} />
              </button>
            )}
          </div>
        ))}
        {numbers.length < 5 && (
          <button type="button" className="store-btn ghost small" onClick={() => setNumbers(prev => [...prev, ''])}>
            <Plus size={13} /> Add number
          </button>
        )}
      </div>
      <div className="store-toggles">
        <label className="store-check">
          <input type="checkbox" checked={approvals} onChange={e => setApprovals(e.target.checked)} /> Deliveries, wastage and counts waiting for approval
        </label>
        <label className="store-check">
          <input type="checkbox" checked={lowStock} onChange={e => setLowStock(e.target.checked)} /> Store item drops below its minimum, or the kitchen marks a dish finished
        </label>
      </div>
      {error && <p className="store-error">{error}</p>}
      {notice && <p className="store-notice">{notice}</p>}
      <div className="store-form-actions">
        <button type="button" className="store-btn ghost" disabled={busy || !alerts.numbers.length} onClick={() => void test()} title={alerts.numbers.length ? '' : 'Save a number first'}>
          <Send size={14} /> Send test alert
        </button>
        <span className="spacer" />
        <button className="store-btn" disabled={busy}>
          Save alert settings
        </button>
      </div>

      {data.whatsapp.log.length > 0 && (
        <div className="store-table-wrap">
          <p className="store-label">Recent alerts</p>
          <table className="store-table compact">
            <thead>
              <tr>
                <th>When</th>
                <th>To</th>
                <th>Status</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {data.whatsapp.log.map(entry => (
                <tr key={entry.id}>
                  <td>{dateTime(entry.at)}</td>
                  <td>{showNumber(entry.recipient)}</td>
                  <td>
                    <span className={'status ' + (entry.status === 'sent' ? 'approved' : entry.status === 'failed' ? 'rejected' : 'pending')}>{entry.status}</span>
                    {entry.error && <small> · {entry.error}</small>}
                  </td>
                  <td>{entry.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </form>
  )
}
