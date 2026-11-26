import { test } from 'node:test'
import assert from 'node:assert/strict'
import { broadcast, normalizeWhatsAppNumber, templateText, whatsappConfig } from './whatsapp.js'

const photo = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg').toString('base64')
const recipients = [
  { id: 'c1', name: 'Ahmed Khan (MEM-1001)', phone: '0309-8130583', text: 'Happy New Year!\n\n20% OFF' },
  { id: 'c2', name: 'No Phone', phone: '123', text: 'x' },
]

test('numbers are normalised for WhatsApp', () => {
  assert.equal(normalizeWhatsAppNumber('0309-8130583'), '923098130583')
  assert.equal(normalizeWhatsAppNumber('+92 321 9876543'), '923219876543')
  assert.equal(normalizeWhatsAppNumber('0092 321 9876543'), '923219876543')
  assert.equal(normalizeWhatsAppNumber('123'), null)
  assert.equal(templateText('Line 1\n\nLine 2\tend'), 'Line 1 · Line 2 · end')
})

test('demo mode is used until WhatsApp credentials and a template are configured', async () => {
  assert.equal(whatsappConfig({}).mode, 'demo')
  assert.equal(whatsappConfig({ WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '1' }).mode, 'demo')
  let called = false
  const result = await broadcast({ offerId: 'o', title: 'T', recipients }, whatsappConfig({}), (async () => {
    called = true
    throw new Error('must not call network')
  }) as typeof fetch)
  assert.equal(called, false)
  assert.equal(result.mode, 'demo')
  assert.equal(result.results[0].status, 'sent')
  assert.equal(result.results[1].status, 'failed')
})

test('live mode uploads the photo once and sends an approved template to each customer', async () => {
  const config = whatsappConfig({
    WHATSAPP_ACCESS_TOKEN: 'secret',
    WHATSAPP_PHONE_NUMBER_ID: '555',
    WHATSAPP_TEMPLATE_IMAGE: 'offer_photo',
    WHATSAPP_TEMPLATE_TEXT: 'offer_text',
  })
  assert.equal(config.mode, 'live')
  const calls: { url: string; body: unknown }[] = []
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer secret')
    if (url.endsWith('/media')) return new Response(JSON.stringify({ id: 'MEDIA1' }))
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }))
  }) as unknown as typeof fetch
  const result = await broadcast({ offerId: 'o', title: 'T', photo, recipients }, config, fakeFetch)

  assert.equal(calls.length, 2, 'one media upload + one message (invalid number skipped)')
  assert.match(calls[0].url, /\/v23\.0\/555\/media$/)
  assert.ok(calls[0].body instanceof FormData)
  assert.match(calls[1].url, /\/555\/messages$/)
  const message = calls[1].body as any
  assert.equal(message.to, '923098130583')
  assert.equal(message.template.name, 'offer_photo')
  assert.deepEqual(message.template.components[0], { type: 'header', parameters: [{ type: 'image', image: { id: 'MEDIA1' } }] })
  assert.deepEqual(message.template.components[1].parameters, [
    { type: 'text', text: 'Ahmed' },
    { type: 'text', text: 'Happy New Year! · 20% OFF' },
  ])
  assert.deepEqual(result.results, [
    { id: 'c1', status: 'sent', messageId: 'wamid.1' },
    { id: 'c2', status: 'failed', error: 'Invalid WhatsApp number' },
  ])
})

test('live mode reports WhatsApp errors per customer', async () => {
  const config = whatsappConfig({ WHATSAPP_ACCESS_TOKEN: 's', WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_TEMPLATE_TEXT: 'offer_text' })
  const fakeFetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'Template not approved', code: 132001 } }), { status: 400 })) as unknown as typeof fetch
  const result = await broadcast({ offerId: 'o', title: 'T', recipients: [recipients[0]] }, config, fakeFetch)
  assert.deepEqual(result.results, [{ id: 'c1', status: 'failed', error: 'Template not approved (code 132001)' }])
})
