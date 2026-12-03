import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyWorkspaceChanges, type Workspace } from './workspace.js'

const owner = { id: 'o', name: 'Owner', role: 'owner' }
const waiter = { id: 'w', name: 'Ali', role: 'waiter' }
const kitchen = { id: 'k', name: 'Chef', role: 'kitchen' }
const guest = (id: string, name: string, memberId: string) => ({ id, archived: false, values: { name, memberId } })
const stored = (): Workspace => ({
  version: 1,
  settings: { name: 'Bonwei', phone: '1' },
  records: { menu: [{ id: '1', archived: false, values: { name: 'Karahi', price: '1800' } }], customers: [guest('c1', 'Sara', 'MEM-1001')] },
})
const list = (workspace: Workspace, name: string) => workspace.records![name] as { id: string; values: Record<string, string> }[]

test('two tablets adding a guest both keep their guest, and the second gets the next Member ID', () => {
  // Both tablets had the same copy, so both worked out MEM-1002.
  const first = applyWorkspaceChanges(stored(), { records: { customers: { upsert: [guest('c2', 'Omar', 'MEM-1002')] } } }, waiter)
  const second = applyWorkspaceChanges(first, { records: { customers: { upsert: [guest('c3', 'Hina', 'MEM-1002')] } } }, waiter)
  assert.deepEqual(list(second, 'customers').map(c => [c.values.name, c.values.memberId]), [['Hina', 'MEM-1003'], ['Omar', 'MEM-1002'], ['Sara', 'MEM-1001']])
  // Saving an existing guest again changes that guest only and keeps their number.
  const edited = applyWorkspaceChanges(second, { records: { customers: { upsert: [guest('c2', 'Omar K.', 'MEM-1002')] } } }, waiter)
  assert.deepEqual(list(edited, 'customers').map(c => c.values.name), ['Hina', 'Omar K.', 'Sara'])
})

test('floor staff change guests and bookings only; the menu and settings stay the admin\'s', () => {
  const next = applyWorkspaceChanges(
    stored(),
    { settings: { name: 'Hacked' }, records: { menu: { upsert: [{ id: '1', values: { name: 'Karahi', price: '1' } }], remove: [] }, reservations: { upsert: [{ id: 'r1', values: { table: '01' } }] } } },
    waiter
  )
  assert.equal(list(next, 'menu')[0].values.price, '1800')
  assert.equal(next.settings!.name, 'Bonwei')
  assert.equal(list(next, 'reservations').length, 1)
  assert.throws(() => applyWorkspaceChanges(stored(), { records: {} }, kitchen), /Staff access/)
  // Nothing saved yet: only the owner or a manager can start the restaurant's workspace.
  assert.throws(() => applyWorkspaceChanges(undefined, { records: { customers: { upsert: [guest('c1', 'Sara', 'MEM-1001')] } } }, waiter), /not set up yet/)
})

test('the admin changes one price or one setting without sending anything else', () => {
  const next = applyWorkspaceChanges(stored(), { settings: { phone: null, tagline: 'Fresh' }, records: { menu: { upsert: [{ id: '1', values: { name: 'Karahi', price: '1900' } }, { id: '2', after: '1', values: { name: 'Naan', price: '150' } }] } } }, owner)
  assert.deepEqual(next.settings, { name: 'Bonwei', tagline: 'Fresh' })
  // A new record lands where the sender had it: after record 1.
  assert.deepEqual(list(next, 'menu').map(m => [m.id, m.values.price]), [['1', '1900'], ['2', '150']])
  assert.equal(list(next, 'customers').length, 1)
  const removed = applyWorkspaceChanges(next, { records: { menu: { remove: ['2'] } } }, owner)
  assert.deepEqual(list(removed, 'menu').map(m => m.id), ['1'])
  const first = applyWorkspaceChanges(undefined, { settings: { name: 'New place' } }, owner)
  assert.deepEqual(first, { version: 1, records: {}, settings: { name: 'New place' } })
})
