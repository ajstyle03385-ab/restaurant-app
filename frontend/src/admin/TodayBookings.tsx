import { useEffect, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import { loadDemoWorkspace } from './demo-data'
import { bookingTableLabel, bookingsToday, type TableBooking } from './bookings'
import './bookings.css'

function read(): TableBooking[] {
  try {
    return bookingsToday(loadDemoWorkspace().data.records.reservations)
  } catch {
    return []
  }
}

/**
 * A strip under the top bar on every screen with the tables booked for today, so the waiter, the cashier,
 * the kitchen and the managers all see the same thing. A booking is listed only on the date it was made for,
 * and leaves when the guest arrives, cancels or is 45 minutes late. Nothing is drawn on a day without bookings.
 */
export default function TodayBookings() {
  const [bookings, setBookings] = useState<TableBooking[]>(read)

  useEffect(() => {
    const load = () => setBookings(read())
    // A booking added or changed on any screen, and the clock: "in 20 min" must not stand still.
    const events = ['restaurant-workspace-changed', 'restaurant-payments-changed', 'storage']
    for (const name of events) window.addEventListener(name, load)
    const timer = window.setInterval(load, 60_000)
    return () => {
      for (const name of events) window.removeEventListener(name, load)
      clearInterval(timer)
    }
  }, [])

  if (!bookings.length) return null
  return (
    <div className="today-bookings" role="region" aria-label="Tables booked for today">
      <span className="today-bookings-title">
        <CalendarClock size={16} aria-hidden="true" /> Booked today ({bookings.length})
      </span>
      <ul>
        {bookings.map(booking => (
          <li key={booking.id} className={booking.late ? 'late' : booking.soon ? 'soon' : 'later'}>
            <b>{bookingTableLabel(booking.table)}</b>
            <span>
              {booking.timeLabel} · {booking.name}
              {booking.guests ? ` · ${booking.guests} guests` : ''}
              {booking.late ? ' · guest late' : booking.soon ? ` · in ${booking.minutesUntil} min` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
