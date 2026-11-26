import test from 'node:test'
import assert from 'node:assert/strict'
import { stationSchema, type Entry, type Order } from '../src/admin/model.ts'
import { assignedStations, categoriesWithoutStation, orderTickets, stationForMenuItem, ticketWord } from '../src/admin/stations.ts'

const stations = [
  stationSchema.parse({ id: 'pizza', name: 'Pizza', categories: ['Pizza'], staff: ['u1'] }),
  stationSchema.parse({ id: 'bar', name: 'Bar', categories: ['Beverages', 'Shakes'], serveNow: true }),
]
const item = (category: string, station = ''): Entry => ({ id: category, archived: false, values: { name: category, category, station } })

test('a dish goes to the station of its category unless the dish has its own station', () => {
  assert.equal(stationForMenuItem(stations, { category: ' pizza ' })?.name, 'Pizza')
  assert.equal(stationForMenuItem(stations, { category: 'Shakes' })?.name, 'Bar')
  assert.equal(stationForMenuItem(stations, { category: 'Pizza', station: 'bar' })?.name, 'Bar')
  assert.equal(stationForMenuItem(stations, { category: 'Burgers' }), undefined)
  assert.equal(stationForMenuItem(stations, { category: 'Burgers', station: 'deleted' }), undefined)
})

test('categories no station cooks are reported, kitchen logins see their stations only', () => {
  assert.deepEqual(categoriesWithoutStation(stations, [item('Pizza'), item('Burgers'), item('Sides', 'bar'), item('Burgers')]), ['Burgers'])
  assert.deepEqual(assignedStations(stations, 'u1'), ['pizza'])
  assert.equal(assignedStations(stations, 'head-chef'), null)
  assert.equal(assignedStations(stations), null)
})

test('an order is split into station tickets; older orders are one kitchen ticket', () => {
  const base = { id: 'o1', created: new Date().toISOString(), mode: 'Dine-in', table: '01', note: '', total: 0 } as const
  const split: Order = {
    ...base,
    status: 'Preparing',
    lines: [
      { id: 1, name: 'Margherita', price: 1, qty: 1, station: 'pizza' },
      { id: 2, name: 'Lemonade', price: 1, qty: 2, station: 'bar' },
    ],
    stations: { pizza: { name: 'Pizza', status: 'Preparing' }, bar: { name: 'Bar', status: 'Ready', serveNow: true, pickedUpAt: 'x' } },
  }
  const tickets = orderTickets(split)
  assert.deepEqual(tickets.map(t => [t.id, t.status, t.serveNow, t.lines.length]), [['pizza', 'Preparing', false, 1], ['bar', 'Ready', true, 1]])
  assert.deepEqual(tickets.map(ticketWord), ['cooking', 'picked up'])

  const old: Order = { ...base, status: 'Completed', lines: [{ id: 1, name: 'Burger', price: 1, qty: 1 }] }
  assert.deepEqual(orderTickets(old).map(t => [t.id, t.status, t.lines.length]), [['main', 'Ready', 1]])
})
