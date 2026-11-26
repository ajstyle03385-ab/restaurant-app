import { CalendarClock } from 'lucide-react'
import type { TableBooking } from './bookings'
import './bookings.css'

function relative(b: TableBooking) {
  if (b.late) return `${-b.minutesUntil} min late`
  if (b.minutesUntil < 60) return `in ${b.minutesUntil} min`
  const h = Math.floor(b.minutesUntil / 60)
  const m = b.minutesUntil % 60
  return `in ${h}h${m ? ` ${m}m` : ''}`
}

/** Shows the next reservation time above a table number. Renders nothing when the table has no booking today. */
export default function TableBookingBadge({ bookings, compact = false }: { bookings: TableBooking[]; compact?: boolean }) {
  if (!bookings.length) return null
  const next = bookings[0]
  const tone = next.late ? 'late' : next.soon ? 'soon' : 'later'
  const title = bookings
    .map(b => `${b.timeLabel} · ${b.name}${b.guests ? ` (${b.guests} guests)` : ''}`)
    .join('\n')
  return (
    <span className={'table-booking-badge ' + tone} title={'Reservations today:\n' + title}>
      <CalendarClock size={12} aria-hidden="true" />
      <span>
        <b>
          {next.late ? 'Guest late' : next.soon ? 'Reserved' : 'Booked'} {next.timeLabel}
        </b>
        {!compact && (
          <small>
            {next.name}
            {next.guests ? ` · ${next.guests} guests` : ''} · {relative(next)}
            {bookings.length > 1 ? ` · +${bookings.length - 1} more` : ''}
          </small>
        )}
      </span>
    </span>
  )
}
