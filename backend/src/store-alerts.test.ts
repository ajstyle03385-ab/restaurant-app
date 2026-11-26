import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { migrateStore, saveItem, saveSettings, submitRequest, issueStock, approveRequest, listNotifications, StoreError, type LowStockAlert } from './store-service.js'
import { approvalMessage, lowStockMessage, sendStoreAlert, storeAlertConfig } from './store-alerts.js'

const owner = { id: 'owner', name: 'Owner', role: 'owner' }
const keeper = { id: 'keeper', name: 'Hamza', role: 'store' }
const live = storeAlertConfig({ WHATSAPP_ACCESS_TOKEN: 'secret', WHATSAPP_PHONE_NUMBER_ID: '555', WHATSAPP_TEMPLATE_STORE_ALERT: 'store_alert' })

function setup() {
  const db = new DatabaseSync(':memory:')
  migrateStore(db)
  return db
}

test('admin numbers are per installation, validated and normalised', () => {
  const db = setup()
  assert.throws(() => saveSettings(db, owner, { alerts: { numbers: ['123'] } }), StoreError)
  assert.throws(() => saveSettings(db, keeper, { alerts: { numbers: [] } }), StoreError)
  const saved = saveSettings(db, owner, { alerts: { branch: 'Gulberg', numbers: ['0300-1234567', '+971 50 123 4567', '+92 300 1234567'] } })
  assert.deepEqual(saved.alerts.numbers, ['923001234567', '971501234567'])
  assert.equal(saved.currency, 'PKR', 'saving alerts keeps the currency')
  assert.equal(storeAlertConfig({}).mode, 'demo')
  assert.equal(live.mode, 'live')
})

test('nothing is sent without numbers; demo mode only logs', async () => {
  const db = setup()
  let calls = 0
  const fetcher = (async () => {
    calls++
    return new Response('{}')
  }) as unknown as typeof fetch
  assert.equal((await sendStoreAlert(db, 'approval', 'x', { config: live, fetcher })).skipped, 'no admin numbers')
  saveSettings(db, owner, { alerts: { numbers: ['+92 300 1234567'] } })
  await sendStoreAlert(db, 'approval', 'hello', { config: storeAlertConfig({}), fetcher })
  assert.equal(calls, 0)
  assert.equal(listNotifications(db)[0].status, 'not sent')
  saveSettings(db, owner, { alerts: { numbers: ['+92 300 1234567'], approvals: false } })
  assert.equal((await sendStoreAlert(db, 'approval', 'x', { config: live, fetcher })).skipped, 'turned off')
})

test('live mode sends the approved template with branch + message and logs failures per number', async () => {
  const db = setup()
  saveSettings(db, owner, { alerts: { branch: 'DHA Branch', numbers: ['+92 300 1234567', '+44 7700 900123'] } })
  const bodies: any[] = []
  const fetcher = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    bodies.push(body)
    return body.to === '447700900123'
      ? new Response(JSON.stringify({ error: { message: 'Recipient not on WhatsApp' } }), { status: 400 })
      : new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }))
  }) as unknown as typeof fetch
  const result = await sendStoreAlert(db, 'approval', 'Invoice 7 waiting', { config: live, fetcher })
  assert.equal(bodies.length, 2)
  assert.equal(bodies[0].template.name, 'store_alert')
  assert.deepEqual(bodies[0].template.components[0].parameters, [
    { type: 'text', text: 'DHA Branch' },
    { type: 'text', text: 'Invoice 7 waiting' },
  ])
  assert.deepEqual(result.sent.map(s => s.status), ['sent', 'failed'])
  assert.equal(listNotifications(db).find(n => n.status === 'failed')!.error, 'Recipient not on WhatsApp')
})

test('messages: approval summary with link, low stock reported once when crossing the minimum', () => {
  const db = setup()
  const rice = saveItem(db, keeper, undefined, { name: 'Rice', unit: 'kg', minLevel: 10 })
  const { request } = submitRequest(db, keeper, {
    kind: 'receive', supplier: 'Metro', invoiceNo: 'A1', invoiceDate: '2026-11-20',
    photos: ['11111111-2222-4333-8444-555555555555.jpg'], lines: [{ itemId: rice.id, qty: 20, unitCost: 300 }],
  })
  const text = approvalMessage(request, 'PKR', 'https://pos.example.com')
  assert.match(text, /Invoice A1 from Metro, 1 item, total PKR\s?6,000(\.00)?, sent by Hamza\. Review: https:\/\/pos\.example\.com\/store/)
  approveRequest(db, owner, request.id, {})

  const first: LowStockAlert[] = []
  issueStock(db, keeper, { department: 'Kitchen', lines: [{ itemId: rice.id, qty: 5 }] }, first)
  assert.equal(first.length, 0, 'still above minimum')
  const second: LowStockAlert[] = []
  issueStock(db, keeper, { department: 'Kitchen', lines: [{ itemId: rice.id, qty: 6 }] }, second)
  assert.equal(second.length, 1)
  const third: LowStockAlert[] = []
  issueStock(db, keeper, { department: 'Kitchen', lines: [{ itemId: rice.id, qty: 1 }] }, third)
  assert.equal(third.length, 0, 'no repeat alert while already low')
  assert.equal(lowStockMessage(second, ''), 'Low stock: Rice 9 kg left (minimum 10). Please reorder.')
})
