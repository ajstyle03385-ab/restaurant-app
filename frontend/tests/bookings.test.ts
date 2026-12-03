import test from 'node:test'
import assert from 'node:assert/strict'
import type { Entry } from '../src/admin/model.ts'
import { bookingTableLabel, bookingsForTable, bookingsToday } from '../src/admin/bookings.ts'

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
