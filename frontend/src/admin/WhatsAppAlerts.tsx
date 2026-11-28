import { useEffect, useState } from 'react'
import { Plus, Send, Trash2 } from 'lucide-react'
import { dateTime, showNumber, storeApi, type AlertLog, type AlertSettings } from '../store/api'
import '../Store.css'

type Connection = {
  restaurantNumber: string
  phoneNumberId: string
  offerTextTemplate: string
  offerImageTemplate: string
  alertTextTemplate: string
  alertImageTemplate: string
  language: string
  /** The access token is saved on the server and never sent back; this only says whether one is saved. */
  hasToken: boolean
}
type AlertsData = {
  settings: { alerts: AlertSettings }
  whatsapp: { mode: 'live' | 'demo'; offersMode?: 'live' | 'demo'; connection?: Connection; log: AlertLog[] }
}

/**
 * Owner-only card in Admin → Settings & Backup: which admin WhatsApp numbers get alerts
 * (stock waiting for approval, low stock, dishes marked finished). Stored per installation, never in code.
 */
export default function WhatsAppAlerts() {
  const [data, setData] = useState<AlertsData | null>(null)
  const [version, setVersion] = useState(0)
  const [loadError, setLoadError] = useState('')
  /** Confirmation of the last save; kept here because each form is rebuilt once the saved values come back. */
  const [saved, setSaved] = useState('')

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
  const reload = (message = '') => {
    setSaved(message)
    setVersion(v => v + 1)
  }
  // Each form is rebuilt from what the server now holds (not from a counter), so a save shows the stored values.
  return (
    <>
      {saved && (
        <div className="store-shell embedded" role="status">
          <p className="store-notice">{saved}</p>
        </div>
      )}
      {data.whatsapp.connection && (
        <ConnectionForm key={JSON.stringify([data.whatsapp.connection, data.whatsapp.mode, data.whatsapp.offersMode])} data={data} connection={data.whatsapp.connection} reload={reload} />
      )}
      <AlertsForm key={JSON.stringify([data.settings.alerts, data.whatsapp.mode, data.whatsapp.log[0]?.id])} data={data} reload={reload} />
    </>
  )
}

/**
 * The restaurant's own WhatsApp number (offers go out from it) and, optionally, its WhatsApp Business connection.
 * Saved on the server, so it applies to every device at once and needs no restart.
 */
function ConnectionForm({ data, connection, reload }: { data: AlertsData; connection: Connection; reload: (message?: string) => void }) {
  const [number, setNumber] = useState(connection.restaurantNumber ? showNumber(connection.restaurantNumber) : '')
  const [phoneNumberId, setPhoneNumberId] = useState(connection.phoneNumberId)
  const [token, setToken] = useState('')
  const [offerText, setOfferText] = useState(connection.offerTextTemplate)
  const [offerImage, setOfferImage] = useState(connection.offerImageTemplate)
  const [alertText, setAlertText] = useState(connection.alertTextTemplate)
  const [alertImage, setAlertImage] = useState(connection.alertImageTemplate)
  const [language, setLanguage] = useState(connection.language)
  const [open, setOpen] = useState(Boolean(connection.phoneNumberId || connection.hasToken))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const offersLive = data.whatsapp.offersMode === 'live'
  const alertsLive = data.whatsapp.mode === 'live'

  async function save(clearToken = false) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await storeApi('settings', {
        whatsapp: {
          restaurantNumber: number.trim(),
          phoneNumberId: phoneNumberId.trim(),
          accessToken: clearToken ? '' : token.trim(),
          clearToken,
          offerTextTemplate: offerText.trim(),
          offerImageTemplate: offerImage.trim(),
          alertTextTemplate: alertText.trim(),
          alertImageTemplate: alertImage.trim(),
          language: language.trim(),
        },
      })
      reload(clearToken ? 'Access token removed. Automatic sending is off.' : 'Restaurant WhatsApp saved. It is in use from now.')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save.')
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
        <h2>Restaurant WhatsApp number</h2>
        <span className={'store-chip' + (offersLive ? ' ok' : '')}>{offersLive ? 'Offers: sent automatically' : 'Offers: sent by hand'}</span>
        <span className={'store-chip' + (alertsLive ? ' ok' : '')}>{alertsLive ? 'Admin alerts: sent automatically' : 'Admin alerts: sent by hand'}</span>
      </div>
      <p className="store-muted">
        The restaurant’s own WhatsApp number. Customers get offers from this number, so keep this WhatsApp signed in on the phone or PC that sends them.
      </p>
      <div className="store-fields">
        <label className="store-field">
          <span>Restaurant WhatsApp number (with country code)</span>
          <input type="tel" inputMode="tel" maxLength={40} value={number} onChange={e => setNumber(e.target.value)} placeholder="+92 300 1234567" />
        </label>
      </div>

      <label className="store-check">
        <input type="checkbox" checked={open} onChange={e => setOpen(e.target.checked)} /> Send automatically with WhatsApp Business (Meta Cloud API)
      </label>
      {open && (
        <>
          <p className="store-muted">
            WhatsApp only lets software send by itself through a WhatsApp Business account at Meta. Copy these from Meta Business → WhatsApp → API setup. As soon as they are saved, “Send to all” on offers and the admin alerts go out by
            themselves; until then they are sent by hand with one tap.
          </p>
          <div className="store-fields">
            <label className="store-field">
              <span>Phone number ID (digits, from Meta)</span>
              <input inputMode="numeric" maxLength={40} value={phoneNumberId} onChange={e => setPhoneNumberId(e.target.value)} placeholder="e.g. 109876543210987" />
            </label>
            <label className="store-field">
              <span>Access token {connection.hasToken ? '(saved — leave empty to keep it)' : ''}</span>
              <input type="password" autoComplete="off" maxLength={600} value={token} onChange={e => setToken(e.target.value)} placeholder={connection.hasToken ? '••••••••' : 'Paste the permanent access token'} />
            </label>
            <label className="store-field">
              <span>Offer template, text (approved Marketing template)</span>
              <input maxLength={120} value={offerText} onChange={e => setOfferText(e.target.value)} placeholder="e.g. offer_text" />
            </label>
            <label className="store-field">
              <span>Offer template with photo (optional)</span>
              <input maxLength={120} value={offerImage} onChange={e => setOfferImage(e.target.value)} placeholder="e.g. offer_photo" />
            </label>
            <label className="store-field">
              <span>Admin alert template, text (approved Utility template)</span>
              <input maxLength={120} value={alertText} onChange={e => setAlertText(e.target.value)} placeholder="e.g. store_alert" />
            </label>
            <label className="store-field">
              <span>Admin alert template with photo (optional)</span>
              <input maxLength={120} value={alertImage} onChange={e => setAlertImage(e.target.value)} placeholder="e.g. store_alert_photo" />
            </label>
            <label className="store-field">
              <span>Template language code</span>
              <input maxLength={12} value={language} onChange={e => setLanguage(e.target.value)} placeholder="en" />
            </label>
          </div>
          <p className="store-muted">
            Both templates need a body with {'{{1}}'} and {'{{2}}'}: offers use customer name and offer text; admin alerts use branch name and alert text.
          </p>
        </>
      )}
      {error && <p className="store-error">{error}</p>}
      {notice && <p className="store-notice">{notice}</p>}
      <div className="store-form-actions">
        {connection.hasToken && (
          <button type="button" className="store-btn ghost" disabled={busy} onClick={() => void save(true)}>
            Remove access token
          </button>
        )}
        <span className="spacer" />
        <button className="store-btn" disabled={busy}>
          Save restaurant WhatsApp
        </button>
      </div>
    </form>
  )
}

function AlertsForm({ data, reload }: { data: AlertsData; reload: (message?: string) => void }) {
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
      reload('WhatsApp alert settings saved.')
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
        {!live && ' Until WhatsApp Business is connected (card above), store staff get a “Tell the admin on WhatsApp” button on each pending request instead.'}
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
