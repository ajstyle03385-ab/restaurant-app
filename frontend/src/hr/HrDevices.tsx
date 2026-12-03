import { useRef, useState } from 'react'
import { Check, ExternalLink, Upload, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { hrApi, type HrData } from './api'

const when = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never')

export function DevicesTab({ data, onDone }: { data: HrData; onDone: (message: string) => void }) {
  const [error, setError] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [importResult, setImportResult] = useState('')
  const file = useRef<HTMLInputElement>(null)
  // Opened through a web address: the machine uses that address. Opened on this computer or the local
  // network: the machine needs the computer's own network address and the server's port.
  const host = window.location.hostname
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
  const network = data.network
  const lanAddress = network?.addresses[0] || ''
  const pending = data.devices.filter(d => !d.approved)
  const approved = data.devices.filter(d => d.approved)

  async function importFile(files: FileList | null) {
    const chosen = files?.[0]
    if (!chosen) return
    setError('')
    setImportResult('')
    try {
      const text = await chosen.text()
      const { result } = await hrApi<{ result: { read: number; added: number; skipped: number; unknownPins: string[] } }>('import', { text })
      setImportResult(
        `${result.read} lines read · ${result.added} new punches added · ${result.skipped} already there` +
          (result.unknownPins.length ? ` · IDs without an employee: ${result.unknownPins.join(', ')} (add them in Employees; their punches will link automatically)` : '')
      )
      onDone('Attendance file imported.')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Import failed.')
    }
  }

  return (
    <section className="store-grid">
      <div className="store-card wide hr-guide">
        <h2 className="hr-h2">Which attendance machine to buy</h2>
        <p>
          Buy a <strong>ZKTeco</strong> machine that supports <strong>ADMS</strong> (also called “Push”, “Cloud server” or “iClock”) and has <strong>WiFi or LAN</strong>. It then sends every punch to
          this software by itself. Ask the shop: <em>“Does it have ADMS / cloud server setting?”</em>
        </p>
        <div className="store-table-wrap">
          <table className="store-table compact">
            <thead>
              <tr>
                <th>Need</th>
                <th>Example models</th>
                <th>Good for</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Budget, fingerprint only</td>
                <td>ZKTeco K40 Pro, K50 (ADMS version)</td>
                <td>Small team, dry hands</td>
              </tr>
              <tr>
                <td>Face + fingerprint + card</td>
                <td>ZKTeco MB160, MB20-VL</td>
                <td>Kitchens — staff with wet or floury hands can use face</td>
              </tr>
              <tr>
                <td>Fast, touch-free face / palm</td>
                <td>ZKTeco SpeedFace-V5L</td>
                <td>Bigger teams, quickest, most hygienic</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="store-muted">
          Machines without ADMS still work: export the attendance file to a USB stick and use “Import USB file” below. Check model features with the seller before buying — names differ by
          country.
        </p>

        <h2 className="hr-h2">Connect the machine (one time)</h2>
        <ol className="hr-steps">
          <li>On each staff member, use the same <strong>User ID</strong> on the machine as their <strong>Device ID / PIN</strong> in Employees.</li>
          <li>
            On the machine: <strong>Menu → Comm. → Cloud Server Setting</strong> (or ADMS).{' '}
            {!local ? (
              <>
                Turn on <strong>Domain name</strong>. Server address: <code>{host}</code>, port: <code>80</code> with HTTPS off (or <code>443</code> with HTTPS on, if the machine has that switch).
              </>
            ) : network?.open && lanAddress ? (
              <>
                Server address: <code>{lanAddress}</code>, port: <code>{network.port}</code>, HTTPS off, Domain name off.
                {network.addresses.length > 1 && <> (This computer also has {network.addresses.slice(1).join(', ')}: use the one on the machine’s network.)</>}
              </>
            ) : (
              <>Server address: this computer’s network address, port: <code>{network?.port || 3001}</code>, HTTPS off.</>
            )}
          </li>
          <li>Set the machine’s date, time and time zone correctly.</li>
          <li>Within a minute the machine appears below as “waiting for approval”. Name it and press Approve. Only approved machines can add attendance.</li>
        </ol>
        {local && network && !network.open ? (
          <p className="store-error" role="alert">
            A machine can not reach this server yet: it only answers this computer. In the file <code>backend/.env</code> change <code>HOST=127.0.0.1</code> to <code>HOST=0.0.0.0</code> and start the
            server again. This page then shows the address to type into the machine.
          </p>
        ) : (
          <p className="store-muted">
            The machine and this server must be on the same WiFi/LAN (or the software must be online). Keep this computer’s address fixed in the router, or the machine loses the server when the
            address changes.
          </p>
        )}
      </div>

      <div className="store-card">
        <h2 className="hr-h2">Machines</h2>
        {data.devices.length === 0 && <p className="store-muted">No machine has connected yet.</p>}
        {pending.map(d => (
          <div key={d.sn} className="hr-device pending">
            <div>
              <strong>New machine waiting for approval</strong>
              <small>
                Serial {d.sn} · last seen {when(d.lastSeen)}
              </small>
            </div>
            <input placeholder="Name, e.g. Kitchen door" value={names[d.sn] ?? ''} onChange={e => setNames({ ...names, [d.sn]: e.target.value })} aria-label="Machine name" />
            <div className="hr-device-actions">
              <button className="store-btn approve small" onClick={() => void hrApi('devices', { sn: d.sn, name: names[d.sn] || '', approved: true }).then(() => onDone('Machine approved.')).catch(e => setError(e.message))}>
                <Check size={13} /> Approve
              </button>
              <button className="store-btn danger small" onClick={() => void hrApi('devices', { sn: d.sn, approved: false, remove: true }).then(() => onDone('Removed.')).catch(e => setError(e.message))}>
                <X size={13} /> Ignore
              </button>
            </div>
          </div>
        ))}
        {approved.map(d => (
          <div key={d.sn} className="hr-device">
            <div>
              <strong>{d.name || 'Attendance machine'}</strong>
              <small>
                Serial {d.sn} · last seen {when(d.lastSeen)} · last punch {when(d.lastPunch)}
              </small>
            </div>
            <button className="store-btn ghost small" onClick={() => window.confirm('Disconnect this machine? Its new punches will be ignored.') && void hrApi('devices', { sn: d.sn, name: d.name, approved: false }).then(() => onDone('Machine disconnected.')).catch(e => setError(e.message))}>
              Disconnect
            </button>
          </div>
        ))}
      </div>

      <div className="store-card">
        <h2 className="hr-h2">No machine yet? Use the PIN kiosk</h2>
        <p className="store-muted">Put a tablet at the staff entrance, sign in as owner or manager and open the kiosk. Staff type their Device ID / PIN to check in and out.</p>
        <Link to="/attendance-kiosk" className="store-btn" target="_blank">
          <ExternalLink size={14} /> Open attendance kiosk
        </Link>
        <h2 className="hr-h2 hr-gap">Import USB file</h2>
        <p className="store-muted">From any ZKTeco machine: USB → Download → Attendance (attlog.dat or .txt), or a CSV with “ID, date time”.</p>
        <button className="store-btn ghost" onClick={() => file.current?.click()}>
          <Upload size={14} /> Choose file
        </button>
        <input
          ref={file}
          hidden
          type="file"
          accept=".dat,.txt,.csv,text/plain,text/csv"
          onChange={e => {
            void importFile(e.target.files)
            e.target.value = ''
          }}
        />
        {importResult && <p className="store-notice">{importResult}</p>}
      </div>
      {error && <p className="store-error wide">{error}</p>}
    </section>
  )
}

export function HrSettingsTab({ data, onDone }: { data: HrData; onDone: (message: string) => void }) {
  const [form, setForm] = useState({
    timeZone: data.settings.timeZone,
    dayBasis: String(data.settings.dayBasis),
    latesPerDayCut: String(data.settings.latesPerDayCut),
    overtimeAfterMin: String(data.settings.overtimeAfterMin),
    overtimeRate: String(data.settings.overtimeRate),
  })
  const [error, setError] = useState('')
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(prev => ({ ...prev, [key]: e.target.value }))
  return (
    <section className="store-card wide store-form">
      <h2 className="hr-h2">Attendance and salary rules</h2>
      <div className="store-fields">
        <label className="store-field">
          <span>One day’s pay = monthly salary ÷</span>
          <select value={form.dayBasis} onChange={set('dayBasis')}>
            <option value="30">30 days (common)</option>
            <option value="26">26 days (Sundays not paid)</option>
            <option value="0">Days in that month (28–31)</option>
          </select>
        </label>
        <label className="store-field">
          <span>Cut one day’s pay for every … lates (0 = never)</span>
          <input type="number" min={0} max={31} value={form.latesPerDayCut} onChange={set('latesPerDayCut')} />
        </label>
        <label className="store-field">
          <span>Overtime counts after (minutes past shift end)</span>
          <input type="number" min={0} max={600} value={form.overtimeAfterMin} onChange={set('overtimeAfterMin')} />
        </label>
        <label className="store-field">
          <span>Overtime pay rate (× hourly pay)</span>
          <select value={form.overtimeRate} onChange={set('overtimeRate')}>
            <option value="1">1× (same as normal)</option>
            <option value="1.5">1.5×</option>
            <option value="2">2× (double)</option>
          </select>
        </label>
        <label className="store-field">
          <span>Time zone of the restaurant</span>
          <select value={form.timeZone} onChange={set('timeZone')}>
            {['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Kolkata', 'Asia/Dhaka', 'Europe/London', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney'].map(tz => (
              <option key={tz}>{tz}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="store-muted">Late grace minutes, half-day limits and weekly off days are set per shift (Shifts tab).</p>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button
          className="store-btn"
          onClick={() =>
            void hrApi('settings', {
              timeZone: form.timeZone,
              dayBasis: Number(form.dayBasis),
              latesPerDayCut: Number(form.latesPerDayCut) || 0,
              overtimeAfterMin: Number(form.overtimeAfterMin) || 0,
              overtimeRate: Number(form.overtimeRate) || 1,
            })
              .then(() => onDone('HR rules saved.'))
              .catch(e => setError(e.message))
          }
        >
          Save rules
        </button>
      </div>
    </section>
  )
}
