import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workspaceChanges } from '../src/admin/service'
import type { AdminData, Entry } from '../src/admin/model'

const entry = (id: string, values: Record<string, string>): Entry => ({ id, archived: false, values })
const workspace = (menu: Entry[], customers: Entry[], name = 'Bonwei'): AdminData => ({
  version: 1,
  settings: { name, phone: '', address: '', timeZone: 'Asia/Karachi' },
  records: { menu, customers },
})
const karahi = entry('1', { name: 'Karahi', price: '1800' })
const sara = entry('c1', { name: 'Sara' })
const omar = entry('c2', { name: 'Omar' })

test('only what this device changed is sent', () => {
  const server = workspace([karahi], [sara])
  assert.deepEqual(workspaceChanges(server, server), {})
  // A new guest, placed first: nothing else travels.
  assert.deepEqual(workspaceChanges(workspace([karahi], [omar, sara]), server), { records: { customers: { upsert: [omar], remove: [] } } })
  // A new dish after an existing one says where it goes; a price change sends that dish only.
  const naan = entry('2', { name: 'Naan', price: '150' })
  const dearer = entry('1', { name: 'Karahi', price: '1900' })
  assert.deepEqual(workspaceChanges(workspace([dearer, naan], [sara]), server), { records: { menu: { upsert: [dearer, { ...naan, after: '1' }], remove: [] } } })
  assert.deepEqual(workspaceChanges(workspace([], [sara], 'Bonwei Grill'), server), { records: { menu: { upsert: [], remove: ['1'] } }, settings: { name: 'Bonwei Grill' } })
  // A new branch has nothing on the server: the first save sends everything.
  assert.equal(workspaceChanges(server, null).records?.menu.upsert.length, 1)
})

test('a screen still showing the copy from a moment ago does not undo another tablet', () => {
  // Another tablet just added Omar and raised the price; this screen still shows the copy from before.
  const before = workspace([karahi], [sara])
  const server = workspace([entry('1', { name: 'Karahi', price: '1900' })], [omar, sara])
  const hina = entry('c3', { name: 'Hina' })
  const mine = workspace([karahi], [hina, sara])
  // Without knowing about the older copy this would delete Omar and put the old price back.
  assert.deepEqual(workspaceChanges(mine, server, [before]), { records: { customers: { upsert: [hina], remove: [] } } })
})
