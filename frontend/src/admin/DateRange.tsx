import { useEffect } from 'react'
import { CalendarDays } from 'lucide-react'
import { needHistoryFrom } from './service'
import type { Dates } from './dates'
import './DateRange.css'

/**
 * "From … to …" with the browser's own calendar on each box. Used on every report and long list, so a period
 * is always chosen the same way. Choosing a day older than what the screen has loaded fetches that history.
 */
export default function DateRange({ value, onChange, max }: { value: Dates; onChange: (next: Dates) => void; max?: string }) {
  useEffect(() => {
    if (value.from) needHistoryFrom(value.from)
  }, [value.from])
  return (
    <div className="date-range" role="group" aria-label="Dates">
      <CalendarDays size={16} aria-hidden="true" />
      <label>
        <span>From</span>
        <input type="date" value={value.from} max={value.to || max} onChange={event => onChange({ ...value, from: event.target.value })} />
      </label>
      <label>
        <span>To</span>
        <input type="date" value={value.to} min={value.from} max={max} onChange={event => onChange({ ...value, to: event.target.value })} />
      </label>
      {(value.from || value.to) && (
        <button type="button" className="date-range-clear" onClick={() => onChange({ from: '', to: '' })}>
          Clear
        </button>
      )}
    </div>
  )
}
