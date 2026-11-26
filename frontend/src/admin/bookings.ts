import { localDate, restaurantTimeZone, type Entry } from './model'

/** How long after the booked time a "Booked" reservation still shows (guest running late). */
const LATE_GRACE_MINUTES = 45
/** A booking this close (or closer) marks the table as held/reserved. */
const SOON_MINUTES = 60

export type TableBooking = {
  id: string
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

function nowMinutesInRestaurant(now: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: restaurantTimeZone(),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const hour = Number(parts.find(p => p.type === 'hour')?.value || 0)
  const minute = Number(parts.find(p => p.type === 'minute')?.value || 0)
  return hour * 60 + minute
}

/** Today's still-pending bookings for one table, earliest first. */
export function bookingsForTable(reservations: Entry[] | undefined, tableName: string, now = new Date()): TableBooking[] {
  const today = localDate(now.toISOString())
  const nowMinutes = nowMinutesInRestaurant(now)
  const table = normalizeTableName(tableName)
  return (reservations || [])
    .filter(
      r =>
        !r.archived &&
        r.values.status === 'Booked' &&
        r.values.date === today &&
        normalizeTableName(r.values.table) === table
    )
    .map(r => {
      const start = minutesOfDay(r.values.time)
      const minutesUntil = start === null ? Number.POSITIVE_INFINITY : start - nowMinutes
      return {
        id: r.id,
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

/** Short text for dropdowns, e.g. " · Booked 7:30 PM". */
export function bookingSuffix(bookings: TableBooking[]) {
  if (!bookings.length) return ''
  return ` · Booked ${bookings.map(b => b.timeLabel).join(', ')}`
}
