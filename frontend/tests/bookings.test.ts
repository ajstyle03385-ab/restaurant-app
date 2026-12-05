import test from 'node:test'
import assert from 'node:assert/strict'
import type { Entry } from '../src/admin/model.ts'
import { bookingReminders, tablesFreeAt, bookingTableLabel, bookingsForTable, bookingsToday } from '../src/admin/bookings.ts'

const booking = (id: string, values: Record<string, string>, archived = false) => ({ id, values: { status: 'Booked', name: 'Guest ' + id, guests: '4', ...values }, archived }) as unknown as Entry

// 3:00 PM on 1 December in the restaurant (Asia/Karachi).
const now = new Date('2026-12-01T10:00:00Z')
const list = [
  booking('tonight', { date: '2026-12-01', time: '19:30', table: 'Table 05' }),
  booking('tomorrow', { date: '2026-12-02', time: '13:00', table: 'Table 05' }),
  booking('yesterday', { date: '2026-11-30', time: '20:00', table: '5' }),
  booking('soon', { date: '2026-12-01', time: '15:40', table: '2' }),
  booking('late', { date: '2026-12-01', time: '14:30', table: '07' }),
  booking('gave-up', { date: '2026-12-01', time: '13:00', table: '3' }),
  booking('arrived', { date: '2026-12-01', time: '15:30', table: '4', status: 'Arrived' }),
  booking('cancelled', { date: '2026-12-01', time: '16:00', table: '4', status: 'Cancelled' }),
  booking('removed', { date: '2026-12-01', time: '16:00', table: '9' }, true),
]

test('a booking shows only on the day it was made for', () => {
  assert.deepEqual(
    bookingsToday(list, now).map(b => b.id),
    ['late', 'soon', 'tonight']
  )
  const [late, soon, tonight] = bookingsToday(list, now)
  assert.equal(late.late, true)
  assert.equal(soon.soon, true)
  assert.equal(soon.minutesUntil, 40)
  assert.equal(tonight.timeLabel, '7:30 PM')
  // The next day, tomorrow's booking is the one on show and tonight's is gone.
  assert.deepEqual(
    bookingsToday(list, new Date('2026-12-02T05:00:00Z')).map(b => b.id),
    ['tomorrow']
  )
})

test('per table, and the label of a table', () => {
  assert.deepEqual(
    bookingsForTable(list, '05', now).map(b => b.id),
    ['tonight']
  )
  assert.deepEqual(bookingsForTable(list, 'Table 4', now), [])
  assert.equal(bookingTableLabel('Table 05'), 'Table 5')
  assert.equal(bookingTableLabel(''), 'No table yet')
})

test('a booking reminds 15 minutes before, at its time, and when the guest is 15 minutes late', () => {
  const one = [booking('b1', { date: '2026-12-01', time: '15:30', table: '05', name: 'Ahmed Khan (MEM-1001)' })]
  const at = (clock: string) => bookingReminders(one, new Date(`2026-12-01T${clock}:00Z`))
  // 3:00 PM: half an hour to go, nothing yet.
  assert.deepEqual(at('10:00'), [])
  // 3:15 PM: the heads-up.
  assert.equal(at('10:15')[0].stage, 'soon')
  assert.equal(at('10:15')[0].title, 'Booking in 15 min')
  assert.match(at('10:15')[0].message, /Ahmed Khan, 4 guests booked Table 5 for 3:30 PM/)
  // 3:30 PM: due. 3:44 PM: still "due". 3:45 PM: late.
  assert.equal(at('10:30')[0].stage, 'due')
  assert.equal(at('10:44')[0].stage, 'due')
  assert.equal(at('10:45')[0].stage, 'late')
  assert.match(at('10:45')[0].message, /15 min late/)
  // Each stage has its own key, so a device shows each once; the same stage keeps its key from minute to minute.
  assert.notEqual(at('10:15')[0].key, at('10:30')[0].key)
  assert.equal(at('10:31')[0].key, at('10:40')[0].key)
  // 45 minutes late the booking is given up on, and an arrived or cancelled booking never reminds.
  assert.deepEqual(at('11:16'), [])
  assert.deepEqual(bookingReminders([booking('b2', { date: '2026-12-01', time: '15:30', table: '4', status: 'Arrived' })], new Date('2026-12-01T10:30:00Z')), [])
  // Moving the booking to a new time reminds again.
  const moved = [booking('b1', { date: '2026-12-01', time: '15:45', table: '05' })]
  assert.notEqual(bookingReminders(moved, new Date('2026-12-01T10:45:00Z'))[0].key, at('10:30')[0].key)
})

test('a booking is only offered the tables that are free at that time', () => {
  const tables = ['01', '02', '03', '04']
  const booked = [
    booking('a', { date: '2026-12-01', time: '19:30', table: 'Table 01' }),
    booking('b', { date: '2026-12-01', time: '21:30', table: '2' }),
    booking('c', { date: '2026-12-01', time: '19:30', table: '03', status: 'Cancelled' }),
    booking('d', { date: '2026-12-02', time: '19:30', table: '04' }),
  ]
  // 3:00 PM on 1 December. Table 01 is booked at 7:30, table 02 at 9:30 (two hours later: far enough).
  assert.deepEqual(tablesFreeAt(tables, booked, '2026-12-01', '19:30', { now }), ['02', '03', '04'])
  // 8:30 PM clashes with both the 7:30 and the 9:30 booking.
  assert.deepEqual(tablesFreeAt(tables, booked, '2026-12-01', '20:30', { now }), ['03', '04'])
  // Next day only table 04 is booked.
  assert.deepEqual(tablesFreeAt(tables, booked, '2026-12-02', '19:30', { now }), ['01', '02', '03'])
  // A table sitting guests now is not offered for a booking in the next hour and a half, but is for tonight.
  assert.deepEqual(tablesFreeAt(tables, booked, '2026-12-01', '15:45', { now, busyNow: ['4'] }), ['01', '02', '03'])
  assert.deepEqual(tablesFreeAt(tables, booked, '2026-12-01', '19:30', { now, busyNow: ['4'] }), ['02', '03', '04'])
  // Moving booking "a" itself: its own table stays on offer.
  assert.deepEqual(tablesFreeAt(tables, booked, '2026-12-01', '19:45', { now, ignoreId: 'a' }), ['01', '02', '03', '04'])
})
