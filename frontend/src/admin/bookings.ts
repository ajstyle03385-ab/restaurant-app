import { localDate, restaurantTimeZone, type Entry } from './model'

/** How long after the booked time a "Booked" reservation still shows (guest running late). */
const LATE_GRACE_MINUTES = 45
/** A booking this close (or closer) marks the table as held/reserved. */
const SOON_MINUTES = 60

export type TableBooking = {
  id: string
  /** The table as it was typed on the booking, e.g. "Table 05" or "5". */
  table: string
  name: string
  guests: string
  time: string
  timeLabel: string
  minutesUntil: number
  soon: boolean
  late: boolean
}

/** "Table 01", "01" and "1" all refer to the same table. */
export function normalizeTableName(value: string | undefined) {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/^table\s*#?\s*/, '')
    .replace(/^0+(?=\d)/, '')
}

export function formatBookingTime(time: string) {
  const match = /^(\d{1,2}):(\d{2})/.exec(time || '')
  if (!match) return time || ''
  const hours = Number(match[1])
  const suffix = hours >= 12 ? 'PM' : 'AM'
  return `${hours % 12 || 12}:${match[2]} ${suffix}`
}

function minutesOfDay(time: string) {
  const match = /^(\d{1,2}):(\d{2})/.exec(time || '')
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

// Built once per time zone: this is asked for every table on every redraw.
let clock: { zone: string; maker: Intl.DateTimeFormat } | null = null
function clockIn(timeZone: string) {
  if (!clock || clock.zone !== timeZone) clock = { zone: timeZone, maker: new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) }
  return clock.maker
}
function nowMinutesInRestaurant(now: Date) {
  const parts = clockIn(restaurantTimeZone()).formatToParts(now)
  const hour = Number(parts.find(p => p.type === 'hour')?.value || 0)
  const minute = Number(parts.find(p => p.type === 'minute')?.value || 0)
  return hour * 60 + minute
}

/**
 * Every booking that is for today and still waited for, earliest first. A booking shows only on its own date:
 * not on the days before, and no longer once the guest is 45 minutes late, has arrived or has cancelled.
 */
export function bookingsToday(reservations: Entry[] | undefined, now = new Date()): TableBooking[] {
  const today = localDate(now.toISOString())
  const nowMinutes = nowMinutesInRestaurant(now)
  return (reservations || [])
    .filter(r => !r.archived && r.values.status === 'Booked' && r.values.date === today)
    .map(r => {
      const start = minutesOfDay(r.values.time)
      const minutesUntil = start === null ? Number.POSITIVE_INFINITY : start - nowMinutes
      return {
        id: r.id,
        table: r.values.table || '',
        name: (r.values.name || 'Guest').replace(/\s*\([^)]*\)\s*$/, ''),
        guests: r.values.guests || '',
        time: r.values.time || '',
        timeLabel: formatBookingTime(r.values.time),
        minutesUntil,
        soon: minutesUntil >= 0 && minutesUntil <= SOON_MINUTES,
        late: minutesUntil < 0,
      }
    })
    .filter(b => b.minutesUntil >= -LATE_GRACE_MINUTES)
    .sort((a, b) => a.minutesUntil - b.minutesUntil)
}

/** Today's still-pending bookings for one table, earliest first. */
export function bookingsForTable(reservations: Entry[] | undefined, tableName: string, now = new Date()): TableBooking[] {
  const table = normalizeTableName(tableName)
  return bookingsToday(reservations, now).filter(booking => normalizeTableName(booking.table) === table)
}

/** "Table 5" for a booking typed as "5", "05" or "Table 05"; "No table yet" when none was chosen. */
export function bookingTableLabel(table: string) {
  const name = normalizeTableName(table)
  return name ? 'Table ' + name.toUpperCase() : 'No table yet'
}

/** Short text for dropdowns, e.g. " · Booked 7:30 PM". */
export function bookingSuffix(bookings: TableBooking[]) {
  if (!bookings.length) return ''
  return ` · Booked ${bookings.map(b => b.timeLabel).join(', ')}`
}
