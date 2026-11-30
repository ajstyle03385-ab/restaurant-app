import { useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { prepareLogo } from './logo'
import './LogoPicker.css'

/**
 * Settings → restaurant logo: pick an image, see it, or take it off. The picked image is shrunk in the
 * browser; it is stored with the restaurant's details when the form around it is saved.
 */
export default function LogoPicker({
  logo,
  onChange,
  hint = 'Shown in the top bar and on bills. A square PNG or JPG works best; it is made smaller for you.',
}: {
  logo: string
  onChange: (logo: string) => void
  /** Where this logo is used, when it is not the logo of the whole place. */
  hint?: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function pick(file?: File) {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      onChange(await prepareLogo(file))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The logo could not be read.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="logo-picker">
      <div className={'logo-picker-preview' + (logo ? ' has-logo' : '')}>{logo ? <img src={logo} alt="Current logo" /> : <span>No logo</span>}</div>
      <div className="logo-picker-body">
        <strong>Logo</strong>
        <p>{hint}</p>
        <div className="logo-picker-actions">
          <label className="outline-button file-button">
            <ImagePlus size={15} />
            {busy ? 'Preparing…' : logo ? 'Change logo' : 'Choose logo'}
            <input
              type="file"
              accept="image/*"
              disabled={busy}
              onChange={event => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                void pick(file)
              }}
            />
          </label>
          {logo && (
            <button
              type="button"
              className="outline-button"
              onClick={() => {
                setError('')
                onChange('')
              }}
            >
              <Trash2 size={15} />
              Remove
            </button>
          )}
        </div>
        {error && (
          <p className="logo-picker-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
