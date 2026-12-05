import test from 'node:test'
import assert from 'node:assert/strict'
import { stationSchema, type Entry, type Order } from '../src/admin/model.ts'
import { assignedStations, categoriesWithoutStation, menuCategories, orderTickets, stationForMenuItem, takesCategoryFrom, ticketWord, upsertStation } from '../src/admin/stations.ts'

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

// ---- two restaurants in one place
const brands = [{ id: 'bonwei', name: 'Bonwei' }, { id: 'pave', name: 'Pave' }]
const st = (id: string, categories: string[], forBrands: string[] = []) => ({ id, name: id, categories, serveNow: false, staff: [], brands: forBrands })
const dish = (category: string, brand?: string) => ({ category, ...(brand ? { brand } : {}) })

test('separate kitchens: the same category goes to the kitchen of the dish\'s own restaurant', () => {
  const separate = [st('bonwei-kitchen', [], ['bonwei']), st('pave-kitchen', [], ['pave']), st('pave-bar', ['Hot Beverages', 'Beverages'], ['pave'])]
  assert.equal(stationForMenuItem(separate, dish('Soup', 'bonwei'), brands)?.id, 'bonwei-kitchen')
  assert.equal(stationForMenuItem(separate, dish('Soup', 'pave'), brands)?.id, 'pave-kitchen')
  // A dish that was never given a restaurant belongs to the first one.
  assert.equal(stationForMenuItem(separate, dish('Soup'), brands)?.id, 'bonwei-kitchen')
  // The bar takes Pavé's drinks; Bonwei's "Beverages" stay with Bonwei's kitchen.
  assert.equal(stationForMenuItem(separate, dish('Beverages', 'pave'), brands)?.id, 'pave-bar')
  assert.equal(stationForMenuItem(separate, dish('Beverages', 'bonwei'), brands)?.id, 'bonwei-kitchen')
  assert.deepEqual(categoriesWithoutStation(separate, [{ id: '1', archived: false, values: dish('Soup', 'pave') }], brands), [])
})

test('one shared kitchen: stations for all restaurants take a category whichever restaurant it is from', () => {
  const shared = [st('hot', ['Soup', 'On Wok', 'Steaks']), st('bar', ['Beverages'])]
  assert.equal(stationForMenuItem(shared, dish('Soup', 'bonwei'), brands)?.id, 'hot')
  assert.equal(stationForMenuItem(shared, dish('Soup', 'pave'), brands)?.id, 'hot')
  assert.equal(stationForMenuItem(shared, dish('Beverages', 'pave'), brands)?.id, 'bar')
  // Nothing cooks Pizza yet: it is reported with its restaurant and shows on every screen.
  assert.equal(stationForMenuItem(shared, dish('Pizza', 'pave'), brands), undefined)
  assert.deepEqual(categoriesWithoutStation(shared, [{ id: '1', archived: false, values: dish('Pizza', 'pave') }], brands), ['Pizza (Pave)'])
})

test('a station for one restaurant beats a station for all, and a single restaurant ignores the choice', () => {
  const mixed = [st('all-soup', ['Soup']), st('pave-soup', ['Soup'], ['pave'])]
  assert.equal(stationForMenuItem(mixed, dish('Soup', 'pave'), brands)?.id, 'pave-soup')
  assert.equal(stationForMenuItem(mixed, dish('Soup', 'bonwei'), brands)?.id, 'all-soup')
  // The place runs as one restaurant: a restaurant left on a station no longer limits it.
  assert.equal(stationForMenuItem([st('pave-soup', ['Soup'], ['pave'])], dish('Soup'), [])?.id, 'pave-soup')
})

test('saving a station takes a category only from a station that cooks it for the same restaurants', () => {
  assert.equal(takesCategoryFrom({ brands: [] }, { brands: [] }), true)
  assert.equal(takesCategoryFrom({ brands: ['pave'] }, { brands: ['pave'] }), true)
  assert.equal(takesCategoryFrom({ brands: ['pave'] }, { brands: [] }), false)
  assert.equal(takesCategoryFrom({ brands: ['pave'] }, { brands: ['bonwei'] }), false)
  const before = [st('bonwei-soup', ['Soup'], ['bonwei']), st('old-pave', ['Soup', 'Pizza'], ['pave'])]
  const after = upsertStation(before, st('new-pave', ['Soup'], ['pave']))
  assert.deepEqual(after.map(s => [s.id, s.categories]), [['bonwei-soup', ['Soup']], ['old-pave', ['Pizza']], ['new-pave', ['Soup']]])
})

test('the station form offers only the categories of the restaurants ticked', () => {
  const menu = [
    { id: '1', archived: false, values: { name: 'Kung Pao', category: 'On Wok', brand: 'bonwei' } },
    { id: '2', archived: false, values: { name: 'Latte', category: 'Hot Beverages', brand: 'pave' } },
    { id: '3', archived: false, values: { name: 'Tea', category: 'Beverages' } },
  ]
  assert.deepEqual(menuCategories(menu, [], brands), ['On Wok', 'Hot Beverages', 'Beverages'])
  assert.deepEqual(menuCategories(menu, ['pave'], brands), ['Hot Beverages'])
  assert.deepEqual(menuCategories(menu, ['bonwei'], brands), ['On Wok', 'Beverages'])
})
