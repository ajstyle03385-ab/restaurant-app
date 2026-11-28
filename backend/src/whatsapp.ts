import { Router } from 'express'
import { z } from 'zod'

/**
 * WhatsApp offer broadcasts.
 *
 * DEMO mode (default): nothing is sent; every recipient with a valid number is reported as delivered so the
 * whole "send to all" flow can be tried safely.
 * LIVE mode: set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID (WhatsApp Business Cloud API, Meta) plus
 * an approved template name. Marketing messages to customers must use an approved template; the template body
 * must contain {{1}} (customer first name) and {{2}} (offer text).
 */

export type WhatsAppConfig = {
  mode: 'demo' | 'live'
  token?: string
  phoneNumberId?: string
  apiVersion: string
  imageTemplate?: string
  textTemplate?: string
  language: string
  displayNumber?: string
}

/**
 * The WhatsApp Business connection the owner typed into Admin → Settings & Backup. Anything saved there wins
 * over the WHATSAPP_* environment variables and applies at once, with no restart and no host settings to edit.
 */
export type SavedConnection = {
  /** The restaurant's own WhatsApp number (digits with country code): offers go out from it. */
  restaurantNumber?: string
  phoneNumberId?: string
  accessToken?: string
  offerTextTemplate?: string
  offerImageTemplate?: string
  alertTextTemplate?: string
  alertImageTemplate?: string
  language?: string
}

let readSaved: () => SavedConnection = () => ({})
/** Called once by the store module, which owns the settings database. */
export function setSavedConnectionReader(reader: () => SavedConnection) {
  readSaved = reader
}
/** Saved connection for the real environment only, so tests that pass their own env stay independent of it. */
export function savedConnection(env: NodeJS.ProcessEnv = process.env): SavedConnection {
  if (env !== process.env) return {}
  try {
    return readSaved()
  } catch {
    return {}
  }
}

export function whatsappConfig(env: NodeJS.ProcessEnv = process.env): WhatsAppConfig {
  const saved = savedConnection(env)
  const token = saved.accessToken || env.WHATSAPP_ACCESS_TOKEN?.trim()
  const phoneNumberId = saved.phoneNumberId || env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  const imageTemplate = saved.offerImageTemplate || env.WHATSAPP_TEMPLATE_IMAGE?.trim() || undefined
  const textTemplate = saved.offerTextTemplate || env.WHATSAPP_TEMPLATE_TEXT?.trim() || undefined
  const live = Boolean(token && phoneNumberId && (imageTemplate || textTemplate))
  return {
    mode: live ? 'live' : 'demo',
    token,
    phoneNumberId,
    apiVersion: env.WHATSAPP_API_VERSION?.trim() || 'v23.0',
    imageTemplate,
    textTemplate,
    language: saved.language || env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || 'en',
    displayNumber: (saved.restaurantNumber ? '+' + saved.restaurantNumber : '') || env.WHATSAPP_DISPLAY_NUMBER?.trim() || undefined,
  }
}

/** International digits for WhatsApp. Local Pakistani numbers (03xx-xxxxxxx) get the 92 country code. */
export function normalizeWhatsAppNumber(phone: string, defaultCountryCode = process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '92') {
  let digits = phone.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('0') && digits.length === 11) digits = defaultCountryCode + digits.slice(1)
  return digits.length >= 10 && digits.length <= 15 ? digits : null
}

/** Template parameters may not contain new lines, tabs or more than 4 spaces in a row. */
export function templateText(value: string, max = 1000) {
  return value
    .replace(/[\r\n\t]+/g, ' · ')
    .replace(/ {4,}/g, '   ')
    .replace(/(\s·\s)+/g, ' · ')
    .trim()
    .slice(0, max)
}

export const broadcastInput = z.object({
  offerId: z.string().max(80),
  title: z.string().max(120),
  photo: z
    .string()
    .max(4_000_000)
    .regex(/^data:image\/(jpeg|png|webp);base64,/)
    .optional(),
  recipients: z
    .array(
      z.object({
        id: z.string().max(80),
        name: z.string().max(120),
        phone: z.string().max(40),
        text: z.string().max(1500),
      })
    )
    .min(1)
    .max(50),
})

export type BroadcastResult = { id: string; status: 'sent' | 'failed'; messageId?: string; error?: string }
type Fetch = typeof fetch

function dataUrlToBlob(dataUrl: string) {
  const [meta, base64] = dataUrl.split(',', 2)
  const type = meta.slice(5, meta.indexOf(';'))
  return new Blob([Buffer.from(base64, 'base64')], { type })
}

async function graphError(response: Response) {
  const body = (await response.json().catch(() => ({}))) as { error?: { message?: string; code?: number } }
  return body.error?.message ? `${body.error.message}${body.error.code ? ` (code ${body.error.code})` : ''}` : `HTTP ${response.status}`
}

/** Upload the offer photo once; returns the media id to reuse for every recipient. */
export async function uploadMedia(config: WhatsAppConfig, dataUrl: string, fetcher: Fetch = fetch) {
  const form = new FormData()
  const blob = dataUrlToBlob(dataUrl)
  form.append('messaging_product', 'whatsapp')
  form.append('type', blob.type)
  form.append('file', blob, 'offer.' + (blob.type.split('/')[1] || 'jpg'))
  const response = await fetcher(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.token}` },
    body: form,
  })
  if (!response.ok) throw new Error('Photo upload failed: ' + (await graphError(response)))
  const { id } = (await response.json()) as { id?: string }
  if (!id) throw new Error('Photo upload failed: no media id returned')
  return id
}

export function templatePayload(config: WhatsAppConfig, to: string, firstName: string, text: string, mediaId?: string) {
  const name = mediaId ? config.imageTemplate : config.textTemplate
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'template',
    template: {
      name,
      language: { code: config.language },
      components: [
        ...(mediaId ? [{ type: 'header', parameters: [{ type: 'image', image: { id: mediaId } }] }] : []),
        {
          type: 'body',
          parameters: [
            { type: 'text', text: templateText(firstName, 60) || 'Guest' },
            { type: 'text', text: templateText(text) },
          ],
        },
      ],
    },
  }
}

export async function broadcast(
  input: z.infer<typeof broadcastInput>,
  config: WhatsAppConfig,
  fetcher: Fetch = fetch
): Promise<{ mode: WhatsAppConfig['mode']; results: BroadcastResult[] }> {
  const results: BroadcastResult[] = []

  if (config.mode === 'demo') {
    for (const r of input.recipients) {
      const to = normalizeWhatsAppNumber(r.phone)
      results.push(
        to
          ? { id: r.id, status: 'sent', messageId: 'demo-' + crypto.randomUUID().slice(0, 8) }
          : { id: r.id, status: 'failed', error: 'Invalid WhatsApp number' }
      )
    }
    // Small pause so the progress bar behaves like a real send.
    await new Promise(resolve => setTimeout(resolve, 120 * Math.min(input.recipients.length, 10)))
    return { mode: 'demo', results }
  }

  const usePhoto = Boolean(input.photo && config.imageTemplate)
  if (!usePhoto && !config.textTemplate) {
    throw new Error('This offer has no photo, but only a photo template is configured (WHATSAPP_TEMPLATE_TEXT is missing).')
  }
  const mediaId = usePhoto ? await uploadMedia(config, input.photo!, fetcher) : undefined

  for (const r of input.recipients) {
    const to = normalizeWhatsAppNumber(r.phone)
    if (!to) {
      results.push({ id: r.id, status: 'failed', error: 'Invalid WhatsApp number' })
      continue
    }
    const firstName = r.name.replace(/\s*\([^)]*\)\s*$/, '').split(' ')[0]
    try {
      const response = await fetcher(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(templatePayload(config, to, firstName, r.text, mediaId)),
      })
      if (!response.ok) {
        results.push({ id: r.id, status: 'failed', error: await graphError(response) })
        continue
      }
      const body = (await response.json()) as { messages?: { id: string }[] }
      results.push({ id: r.id, status: 'sent', messageId: body.messages?.[0]?.id })
    } catch {
      results.push({ id: r.id, status: 'failed', error: 'Could not reach WhatsApp' })
    }
  }
  return { mode: 'live', results }
}

export const whatsappRouter = Router()

function canBroadcast(role?: string) {
  return role === 'owner' || role === 'manager'
}

whatsappRouter.get('/whatsapp/status', (req, res) => {
  if (!canBroadcast(req.session?.user?.role)) {
    res.status(403).json({ error: 'Manager or owner access required.' })
    return
  }
  const config = whatsappConfig()
  res.json({
    mode: config.mode,
    displayNumber: config.displayNumber || null,
    photoTemplate: Boolean(config.imageTemplate),
    textTemplate: Boolean(config.textTemplate),
  })
})

whatsappRouter.post('/whatsapp/broadcast', async (req, res) => {
  if (!canBroadcast(req.session?.user?.role)) {
    res.status(403).json({ error: 'Manager or owner access required.' })
    return
  }
  const parsed = broadcastInput.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid broadcast request.' })
    return
  }
  try {
    res.json(await broadcast(parsed.data, whatsappConfig()))
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'WhatsApp sending failed.' })
  }
})
