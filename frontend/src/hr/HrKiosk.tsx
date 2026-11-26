import { useEffect, useState } from 'react'
import { Delete, LogIn, LogOut } from 'lucide-react'
import { hrApi } from './api'
import './HR.css'

/**
 * Full-screen PIN pad for a tablet at the staff entrance. Opened from an owner/manager login;
 * each employee types their Device ID / PIN to check in or out.
 */
export default function HrKiosk() {
  const [pin, setPin] = useState('')
  const [result, setResult] = useState<{ name: string; at: string; direction: 'in' | 'out' } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [clock, setClock] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!result && !error) return
    const timer = window.setTimeout(() => {
      setResult(null)
      setError('')
    }, 4000)
    return () => clearTimeout(timer)
  }, [result, error])

  async function submit() {
    if (!pin || busy) return
    setBusy(true)
    setError('')
    try {
      const data = await hrApi<{ result: { name: string; at: string; direction: 'in' | 'out' } }>('kiosk', { pin })
      setResult(data.result)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not record.')
    } finally {
      setPin('')
      setBusy(false)
    }
  }

  const press = (key: string) => {
    if (key === 'del') setPin(p => p.slice(0, -1))
    else if (key === 'ok') void submit()
    else setPin(p => (p.length < 9 ? p + key : p))
  }

  return (
    <main className="hr-kiosk">
      <div className="hr-kiosk-card">
        <p className="hr-kiosk-clock">{clock.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</p>
        <p className="hr-kiosk-date">{clock.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        {result ? (
          <div className={'hr-kiosk-result ' + result.direction}>
            {result.direction === 'in' ? <LogIn size={42} /> : <LogOut size={42} />}
            <strong>{result.direction === 'in' ? 'Welcome' : 'Goodbye'}, {result.name}</strong>
            <span>
              {result.direction === 'in' ? 'Checked in' : 'Checked out'} at {result.at.slice(11, 16)}
            </span>
          </div>
        ) : (
          <>
            <p className="hr-kiosk-help">Type your staff PIN</p>
            <div className="hr-kiosk-pin" aria-live="polite">
              {pin ? '•'.repeat(pin.length) : <span>&nbsp;</span>}
            </div>
            {error && <p className="hr-kiosk-error">{error}</p>}
            <div className="hr-kiosk-pad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'].map(key => (
                <button key={key} className={key === 'ok' ? 'ok' : key === 'del' ? 'del' : ''} disabled={busy || (key === 'ok' && !pin)} onClick={() => press(key)} aria-label={key === 'del' ? 'Delete' : key === 'ok' ? 'Check in or out' : key}>
                  {key === 'del' ? <Delete size={22} /> : key === 'ok' ? 'OK' : key}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  )
}
