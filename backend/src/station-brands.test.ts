import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ServiceError, advanceOrder, createOrder, type State } from './order-service.js'

// Two restaurants in one place. Both have a "Soup" and a "Beverages" category.
const menu = [
  { id: '1', archived: false, values: { name: 'Kung Pao Chicken', price: 1999, category: 'On Wok', brand: 'bonwei' } },
  { id: '2', archived: false, values: { name: 'Hot & Sour Soup', price: 2049, category: 'Soup', brand: 'bonwei' } },
  { id: '3', archived: false, values: { name: 'Mint Margarita', price: 449, category: 'Beverages', brand: 'bonwei' } },
  { id: '4', archived: false, values: { name: 'Mushroom Soup', price: 999, category: 'Soup', brand: 'pave' } },
  { id: '5', archived: false, values: { name: 'Pave Pizza', price: 2399, category: 'Pizza', brand: 'pave' } },
  { id: '6', archived: false, values: { name: 'Cappuccino', price: 649, category: 'Hot Beverages', brand: 'pave' } },
  // Never given a restaurant: counts as the first one (Bonwei).
  { id: '7', archived: false, values: { name: 'Steam Rice', price: 1349, category: 'Rice' } },
]
const brands = [{ id: 'bonwei', name: 'Bonwei' }, { id: 'pave', name: 'Pave' }]
const place = (stations: unknown[]) => ({ settings: { brands, stations }, records: { menu } })
const everything = () => ({
  id: crypto.randomUUID(),
  mode: 'Dine-in',
  table: '05',
  note: '',
  lines: menu.map(item => ({ id: Number(item.id), name: item.values.name, price: item.values.price, qty: 1 })),
})
const waiter = { id: 'w1', name: 'Ali', role: 'waiter' }
const stationOf = (state: State) => Object.fromEntries(createOrder(state, everything(), waiter).lines.map(line => [line.name, line.station]))

test('separate kitchens: each restaurant\'s dishes go to its own kitchen, the same category included', () => {
  const state: State = {
    orders: [],
    payments: [],
    workspace: place([
      { id: 'bk', name: 'Bonwei Kitchen', categories: [], brands: ['bonwei'] },
      { id: 'pk', name: 'Pave Kitchen', categories: [], brands: ['pave'] },
      { id: 'bar', name: 'Pave Bar', categories: ['Hot Beverages'], brands: ['pave'], serveNow: true, staff: ['barista'] },
    ]),
  }
  assert.deepEqual(stationOf(state), {
    'Kung Pao Chicken': 'bk',
    'Hot & Sour Soup': 'bk',
    'Mint Margarita': 'bk',
    'Mushroom Soup': 'pk',
    'Pave Pizza': 'pk',
    Cappuccino: 'bar',
    'Steam Rice': 'bk',
  })

  // One table ordered from both restaurants: one order, one ticket per kitchen.
  const order = state.orders[0]
  assert.deepEqual(Object.keys(order.stations!).sort(), ['bar', 'bk', 'pk'])
  assert.equal(order.stations!.bk.name, 'Bonwei Kitchen')
  // The barista works only the bar's ticket, and the table is "Ready" only when every kitchen is done.
  const barista = { id: 'barista', name: 'Barista', role: 'kitchen' }
  const chef = { id: 'head', name: 'Head chef', role: 'kitchen' }
  assert.throws(() => advanceOrder(state, order.id, { expected: 'New', station: 'bk' }, barista), (e: ServiceError) => e.status === 403)
  for (const expected of ['New', 'Preparing']) advanceOrder(state, order.id, { expected, station: 'bar' }, barista)
  assert.equal(order.stations!.bar.status, 'Ready')
  assert.equal(order.status, 'Preparing')
  for (const station of ['bk', 'pk']) for (const expected of ['New', 'Preparing']) advanceOrder(state, order.id, { expected, station }, chef)
  assert.equal(order.status, 'Ready')
})

test('one shared kitchen: stations for all restaurants take a category from either restaurant', () => {
  const state: State = {
    orders: [],
    payments: [],
    workspace: place([
      { id: 'hot', name: 'Hot kitchen', categories: ['Soup', 'On Wok', 'Rice', 'Pizza'] },
      { id: 'bar', name: 'Bar', categories: ['Beverages', 'Hot Beverages'], serveNow: true },
    ]),
  }
  assert.deepEqual(stationOf(state), {
    'Kung Pao Chicken': 'hot',
    'Hot & Sour Soup': 'hot',
    'Mint Margarita': 'bar',
    'Mushroom Soup': 'hot',
    'Pave Pizza': 'hot',
    Cappuccino: 'bar',
    'Steam Rice': 'hot',
  })
})

test('a station for one restaurant beats one for all; no stations, or a removed restaurant, never loses a dish', () => {
  const mixed: State = {
    orders: [],
    payments: [],
    workspace: place([
      { id: 'soup', name: 'Soup pot', categories: ['Soup'] },
      { id: 'psoup', name: 'Pave soup', categories: ['Soup'], brands: ['pave'] },
    ]),
  }
  const where = stationOf(mixed)
  assert.equal(where['Hot & Sour Soup'], 'soup')
  assert.equal(where['Mushroom Soup'], 'psoup')
  // Nothing cooks pizza or rice here: they go to the main kitchen ticket, which every kitchen screen shows.
  assert.equal(where['Pave Pizza'], 'main')
  assert.equal(where['Steam Rice'], 'main')

  // A station left pointing at a restaurant that was removed cooks for everyone again.
  const gone: State = { orders: [], payments: [], workspace: place([{ id: 'x', name: 'Old', categories: ['Soup'], brands: ['closed-restaurant'] }]) }
  assert.equal(stationOf(gone)['Mushroom Soup'], 'x')

  const none: State = { orders: [], payments: [], workspace: place([]) }
  assert.deepEqual([...new Set(Object.values(stationOf(none)))], ['main'])
})
