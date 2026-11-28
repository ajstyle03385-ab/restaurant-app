import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  migrateStore,
  transaction,
  saveItem,
  listItems,
  submitRequest,
  approveRequest,
  rejectRequest,
  issueStock,
  listMovements,
  saveSettings,
  getSettings,
  getWhatsAppConnection,
  publicWhatsAppConnection,
  StoreError,
} from './store-service.js'

const owner = { id: 'owner', name: 'Owner', role: 'owner' }
const manager = { id: 'mgr', name: 'Manager', role: 'manager' }
const keeper = { id: 'keeper', name: 'Hamza', role: 'store' }
const cashier = { id: 'cash', name: 'Sara', role: 'cashier' }
const photo = '11111111-2222-4333-8444-555555555555.jpg'

function setup() {
  const db = new DatabaseSync(':memory:')
  migrateStore(db)
  const rice = saveItem(db, keeper, undefined, { name: 'Basmati Rice', category: 'Dry', unit: 'kg', minLevel: 10 })
  const oil = saveItem(db, keeper, undefined, { name: 'Cooking Oil', category: 'Dry', unit: 'l', minLevel: 5 })
  return { db, rice, oil }
}

const delivery = (riceId: string, oilId: string, invoiceNo = 'INV-100') => ({
  kind: 'receive',
  supplier: 'Metro Wholesale',
  invoiceNo,
  invoiceDate: '2026-11-20',
  photos: [photo],
  lines: [
    { itemId: riceId, qty: 25, unitCost: 310 },
    { itemId: oilId, qty: 10.5, unitCost: 540.25 },
  ],
})

test('delivery waits for approval, then stock and cost rise with a ledger entry', () => {
  const { db, rice, oil } = setup()
  const { request } = submitRequest(db, keeper, delivery(rice.id, oil.id))
  assert.equal(request.status, 'pending')
  assert.equal(request.totalCents, 25 * 31000 + Math.round(10.5 * 54025))
  assert.equal(listItems(db).find(i => i.id === rice.id)!.quantity, 0, 'no stock before approval')

  assert.throws(() => approveRequest(db, keeper, request.id, {}), (e: StoreError) => e.status === 403)
  transaction(db, () => approveRequest(db, manager, request.id, { note: 'Checked' }))
  const items = listItems(db)
  assert.equal(items.find(i => i.id === rice.id)!.quantity, 25)
  assert.equal(items.find(i => i.id === oil.id)!.quantity, 10.5)
  assert.equal(items.find(i => i.id === oil.id)!.lastCostCents, 54025)
  assert.equal(listMovements(db).length, 2)
  assert.throws(() => approveRequest(db, owner, request.id, {}), (e: StoreError) => e.status === 409, 'no double approval')
})

test('duplicate invoice, missing photo, bad roles and double-submit retries', () => {
  const { db, rice, oil } = setup()
  const input = { ...delivery(rice.id, oil.id), id: crypto.randomUUID() }
  const first = submitRequest(db, keeper, input)
  const retry = submitRequest(db, keeper, input)
  assert.equal(retry.created, false)
  assert.equal(retry.request.id, first.request.id)
  assert.throws(() => submitRequest(db, keeper, delivery(rice.id, oil.id)), (e: StoreError) => e.status === 409)
  assert.throws(() => submitRequest(db, keeper, { ...delivery(rice.id, oil.id, 'X'), photos: [] }), StoreError)
  assert.throws(() => submitRequest(db, cashier, delivery(rice.id, oil.id, 'Y')), (e: StoreError) => e.status === 403)
  assert.throws(() => submitRequest(db, keeper, delivery(rice.id, oil.id, 'Z'), () => false), StoreError)

  // A rejected invoice can be corrected and sent again.
  rejectRequest(db, owner, first.request.id, { note: 'Photo blurry' })
  assert.equal(submitRequest(db, keeper, delivery(rice.id, oil.id)).created, true)
  assert.throws(() => rejectRequest(db, owner, crypto.randomUUID(), { note: '' }), StoreError)
})

test('issue to kitchen is immediate and never goes below zero; waste and counts need approval', () => {
  const { db, rice, oil } = setup()
  const { request } = submitRequest(db, keeper, delivery(rice.id, oil.id))
  approveRequest(db, owner, request.id, {})

  assert.throws(() => transaction(db, () => issueStock(db, keeper, { department: 'Kitchen', lines: [{ itemId: rice.id, qty: 5 }, { itemId: oil.id, qty: 99 }] })), StoreError)
  assert.equal(listItems(db).find(i => i.id === rice.id)!.quantity, 25, 'failed issue rolled back completely')
  issueStock(db, keeper, { department: 'Kitchen', lines: [{ itemId: rice.id, qty: 5 }] })
  assert.equal(listItems(db).find(i => i.id === rice.id)!.quantity, 20)

  const waste = submitRequest(db, keeper, { kind: 'waste', note: 'Rats got into the bag', lines: [{ itemId: rice.id, qty: 2 }] }).request
  const count = submitRequest(db, keeper, { kind: 'count', lines: [{ itemId: oil.id, counted: 9 }] }).request
  assert.equal(listItems(db).find(i => i.id === rice.id)!.quantity, 20)
  approveRequest(db, owner, waste.id, {})
  approveRequest(db, owner, count.id, {})
  const items = listItems(db)
  assert.equal(items.find(i => i.id === rice.id)!.quantity, 18)
  assert.equal(items.find(i => i.id === oil.id)!.quantity, 9)
  const oilLedger = listMovements(db, { itemId: oil.id })
  assert.equal(oilLedger[0].type, 'count')
  assert.equal(oilLedger[0].qty, -1.5)
})

test('items: no duplicate names, no archiving with stock, managers cannot self-approve, owner-only currency', () => {
  const { db, rice, oil } = setup()
  assert.throws(() => saveItem(db, keeper, undefined, { name: 'basmati rice', unit: 'kg' }), (e: StoreError) => e.status === 409)
  const own = submitRequest(db, manager, delivery(rice.id, oil.id)).request
  assert.throws(() => approveRequest(db, manager, own.id, {}), (e: StoreError) => e.status === 403)
  approveRequest(db, owner, own.id, {})
  assert.throws(() => saveItem(db, keeper, rice.id, { name: 'Basmati Rice', unit: 'kg', archived: true }), (e: StoreError) => e.status === 409)
  assert.throws(() => saveSettings(db, manager, { currency: 'USD' }), StoreError)
  assert.equal(saveSettings(db, owner, { currency: 'USD' }).currency, 'USD')
  assert.equal(getSettings(db).currency, 'USD')
})

test('owner saves the restaurant WhatsApp number and Business connection; the token is kept and never shown', () => {
  const { db } = setup()
  assert.deepEqual(publicWhatsAppConnection(db), {
    restaurantNumber: '', phoneNumberId: '', offerTextTemplate: '', offerImageTemplate: '', alertTextTemplate: '', alertImageTemplate: '', language: '', hasToken: false,
  })
  assert.throws(() => saveSettings(db, manager, { whatsapp: { restaurantNumber: '+92 300 1234567' } }), StoreError)
  assert.throws(() => saveSettings(db, owner, { whatsapp: { restaurantNumber: '12345' } }), StoreError)
  assert.throws(() => saveSettings(db, owner, { whatsapp: { offerTextTemplate: 'Bad Name!' } }), StoreError)

  // Only the number: a local 03xx number gets the country code.
  saveSettings(db, owner, { whatsapp: { restaurantNumber: '0300 1234567' } })
  assert.equal(getWhatsAppConnection(db).restaurantNumber, '923001234567')
  assert.equal(publicWhatsAppConnection(db).hasToken, false)

  // The full connection.
  saveSettings(db, owner, { whatsapp: { restaurantNumber: '+92 300 1234567', phoneNumberId: '1098765', accessToken: 'secret-token', offerTextTemplate: 'offer_text', alertTextTemplate: 'store_alert' } })
  const shown = publicWhatsAppConnection(db)
  assert.equal(shown.hasToken, true)
  assert.equal('accessToken' in shown, false)
  assert.equal(getWhatsAppConnection(db).accessToken, 'secret-token')

  // Saving again with the token field left empty keeps the token; clearToken removes it.
  saveSettings(db, owner, { whatsapp: { restaurantNumber: '+92 300 1234567', phoneNumberId: '1098765', offerTextTemplate: 'offer_new' } })
  assert.equal(getWhatsAppConnection(db).accessToken, 'secret-token')
  assert.equal(getWhatsAppConnection(db).offerTextTemplate, 'offer_new')
  saveSettings(db, owner, { whatsapp: { restaurantNumber: '+92 300 1234567', clearToken: true } })
  assert.equal(getWhatsAppConnection(db).accessToken, '')
  // Other settings are untouched by a WhatsApp save.
  assert.equal(getSettings(db).currency, 'PKR')
})
