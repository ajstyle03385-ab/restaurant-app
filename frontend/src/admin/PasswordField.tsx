import { useState } from 'react'
import { Eye, EyeOff, Wand2 } from 'lucide-react'
import { minPasswordLength, suggestPassword } from './staff-logins'
import './StaffLogins.css'

/** Password box for a new login or a reset: show / hide, and a button that suggests a readable random password. */
export default function PasswordField({ role, value, onChange, hint }: { role: string; value: string; onChange: (value: string) => void; hint?: string }) {
  const [show, setShow] = useState(false)
  return (
    <label className="store-field staff-password">
      <span>Password (at least {minPasswordLength(role)} characters)</span>
      <span className="staff-password-row">
        <input
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          maxLength={72}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="Set a password"
        />
        <button type="button" className="store-btn ghost small" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
          {show ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
        <button
          type="button"
          className="store-btn ghost small"
          onClick={() => {
            onChange(suggestPassword(role))
            setShow(true)
          }}
        >
          <Wand2 size={13} /> Suggest
        </button>
      </span>
      <small className="store-muted">{hint || 'Write it down for the person now. It is stored scrambled and can not be shown again.'}</small>
    </label>
  )
}
