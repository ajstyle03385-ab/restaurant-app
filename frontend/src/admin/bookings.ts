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

/** How long before the booked time the first reminder is given, and how long after it a missing guest is flagged. */
export const BOOKING_HEADS_UP_MINUTES = 15
export const BOOKING_NO_SHOW_MINUTES = 15

export type BookingReminder = {
  /** One per booking, booked time and stage: a device shows each once; moving the booking's time reminds again. */
  key: string
  stage: 'soon' | 'due' | 'late'
  title: string
  message: string
  table: string
}

/**
 * The reminder each of today's waited-for bookings is at right now: "soon" from 15 minutes before, "due" from the
 * booked time, "late" once the guest is 15 minutes overdue and still not marked as arrived. Only the current stage
 * of a booking is returned, so a tablet switched on late is told once, not three times.
 */
export function bookingReminders(reservations: Entry[] | undefined, now = new Date()): BookingReminder[] {
  const today = localDate(now.toISOString())
  return bookingsToday(reservations, now)
    .filter(booking => booking.minutesUntil <= BOOKING_HEADS_UP_MINUTES)
    .map(booking => {
      const stage = booking.minutesUntil > 0 ? 'soon' : booking.minutesUntil > -BOOKING_NO_SHOW_MINUTES ? 'due' : 'late'
      const who = `${booking.name}${booking.guests ? ', ' + booking.guests + (booking.guests === '1' ? ' guest' : ' guests') : ''}`
      const where = bookingTableLabel(booking.table)
      const text = {
        soon: { title: `Booking in ${booking.minutesUntil} min`, message: `${who} booked ${where} for ${booking.timeLabel}. Get the table ready.` },
        due: { title: 'Booking time now', message: `${who}: ${where} is booked for ${booking.timeLabel}, now. Mark the booking "Arrived" when they come.` },
        late: { title: 'Booked guest has not arrived', message: `${who} booked ${where} for ${booking.timeLabel} and is ${-booking.minutesUntil} min late. Call them, or cancel the booking to free the table.` },
      }[stage]
      return { key: [booking.id, today, booking.time, stage].join('|'), stage, table: booking.table, ...text } as BookingReminder
    })
}

/** Two bookings of one table must be at least this far apart. */
export const BOOKING_GAP_MINUTES = 90

/**
 * The tables that can take a booking on that date at that time: not booked within 90 minutes of it, and, for a
 * booking that starts within the next 90 minutes today, not sitting guests right now (`busyNow`: tables with a
 * running bill). `ignoreId` leaves one booking out, for moving that booking itself.
 */
export function tablesFreeAt(
  tables: string[],
  reservations: Entry[] | undefined,
  date: string,
  time: string,
  options: { busyNow?: string[]; now?: Date; ignoreId?: string } = {}
): string[] {
  const at = minutesOfDay(time)
  if (at === null) return tables
  const now = options.now || new Date()
  const taken = new Set(
    (reservations || [])
      .filter(r => !r.archived && r.id !== options.ignoreId && r.values.status === 'Booked' && r.values.date === date)
      .filter(r => {
        const other = minutesOfDay(r.values.time)
        return other !== null && Math.abs(other - at) < BOOKING_GAP_MINUTES
      })
      .map(r => normalizeTableName(r.values.table))
  )
  const untilStart = at - nowMinutesInRestaurant(now)
  if (date === localDate(now.toISOString()) && untilStart < BOOKING_GAP_MINUTES && untilStart > -BOOKING_GAP_MINUTES) {
    for (const table of options.busyNow || []) taken.add(normalizeTableName(table))
  }
  return tables.filter(table => !taken.has(normalizeTableName(table)))
}
