import type { DatabaseSync } from 'node:sqlite'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { whatsappConfig, savedConnection, normalizeWhatsAppNumber, templatePayload, uploadMedia, type WhatsAppConfig } from './whatsapp.js'
import { getSettings, logNotification, refLabel, type LowStockAlert, type StoreRequest } from './store-service.js'

/**
 * WhatsApp alerts to the restaurant's admins for store events.
 *
 * Admin numbers and the branch name are entered by each owner in Store → Settings (nothing is hard-coded),
 * so one build of the software can run at many restaurants.
 *
 * LIVE: WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID + an approved UTILITY template:
 *   WHATSAPP_TEMPLATE_STORE_ALERT        body with {{1}} = branch name, {{2}} = alert text
 *   WHATSAPP_TEMPLATE_STORE_ALERT_IMAGE  same body plus an IMAGE header (the invoice photo) — optional
 * DEMO (default): nothing is sent; each alert is written to the alert log so the owner can see what would go out,
 * and staff can still forward it by hand with the "Send on WhatsApp" button.
 */

export type AlertEvent = 'approval' | 'low-stock' | 'test'
type Fetch = typeof fetch

export function storeAlertConfig(env: NodeJS.ProcessEnv = process.env): WhatsAppConfig {
  const base = whatsappConfig(env)
  const saved = savedConnection(env)
  const textTemplate = saved.alertTextTemplate || env.WHATSAPP_TEMPLATE_STORE_ALERT?.trim() || undefined
  const imageTemplate = saved.alertImageTemplate || env.WHATSAPP_TEMPLATE_STORE_ALERT_IMAGE?.trim() || undefined
  const live = Boolean(base.token && base.phoneNumberId && (textTemplate || imageTemplate))
  return { ...base, mode: live ? 'live' : 'demo', textTemplate, imageTemplate }
}

export function appUrl(env: NodeJS.ProcessEnv = process.env) {
  const url = env.PUBLIC_APP_URL?.trim() || env.FRONTEND_ORIGIN?.split(',')[0]?.trim() || ''
  return url.replace(/\/+$/, '')
}

function formatMoney(cents: number, currency: string) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 2 }).format(cents / 100)
  } catch {
    return (cents / 100).toFixed(2) + ' ' + currency
  }
}

const qty = (n: number) => String(Math.round(n * 1000) / 1000)

export function approvalMessage(request: StoreRequest, currency: string, url = appUrl()) {
  const items = `${request.lines.length} item${request.lines.length === 1 ? '' : 's'}`
  const link = url ? ` Review: ${url}/store` : ''
  if (request.kind === 'receive') {
    return `New delivery waiting for your approval: ${refLabel(request)} from ${request.supplier}, ${items}, total ${formatMoney(request.totalCents, currency)}, sent by ${request.submittedBy.name}.${link}`
  }
  if (request.kind === 'waste') {
    return `Wastage report waiting for your approval: ${items}, value ${formatMoney(request.totalCents, currency)}, reason: ${request.note}. Sent by ${request.submittedBy.name}.${link}`
  }
  return `Stock count waiting for your approval: ${items}, counted by ${request.submittedBy.name}.${link}`
}

export function lowStockMessage(items: LowStockAlert[], url = appUrl()) {
  const list = items
    .slice(0, 10)
    .map(item => `${item.name} ${qty(item.quantity)} ${item.unit} left (minimum ${qty(item.minLevel)})`)
    .join('; ')
  const more = items.length > 10 ? ` and ${items.length - 10} more` : ''
  return `Low stock: ${list}${more}. Please reorder.${url ? ` ${url}/store` : ''}`
}

async function photoDataUrl(path: string) {
  const type = { '.png': 'image/png', '.webp': 'image/webp' }[extname(path).toLowerCase()] || 'image/jpeg'
  return `data:${type};base64,${(await readFile(path)).toString('base64')}`
}

/**
 * Sends one alert to every admin number in the settings. Never throws: problems are written to the alert log,
 * because a WhatsApp outage must never block receiving or issuing stock.
 */
export async function sendStoreAlert(
  db: DatabaseSync,
  event: AlertEvent,
  message: string,
  options: { photoPath?: string; config?: WhatsAppConfig; fetcher?: Fetch } = {}
) {
  const sent: { to: string; status: string; error?: string }[] = []
  try {
    const { alerts } = getSettings(db)
    if ((event === 'approval' && !alerts.approvals) || (event === 'low-stock' && !alerts.lowStock)) return { skipped: 'turned off', sent }
    const numbers = alerts.numbers.map(number => normalizeWhatsAppNumber(number)).filter((n): n is string => Boolean(n))
    if (!numbers.length) return { skipped: 'no admin numbers', sent }

    const config = options.config || storeAlertConfig()
    const branch = alerts.branch || 'your restaurant'
    const record = (to: string, status: string, error = '') => {
      sent.push({ to, status, error: error || undefined })
      logNotification(db, { event, recipient: to, mode: config.mode, status, message, error })
    }

    if (config.mode === 'demo') {
      for (const to of numbers) record(to, 'not sent', 'WhatsApp is not connected (demo mode)')
      return { mode: config.mode, sent }
    }

    const fetcher = options.fetcher || fetch
    let mediaId: string | undefined
    if (options.photoPath && config.imageTemplate) {
      try {
        mediaId = await uploadMedia(config, await photoDataUrl(options.photoPath), fetcher)
      } catch {
        mediaId = undefined // fall back to the text template below
      }
    }
    const useConfig = mediaId ? config : { ...config, imageTemplate: undefined }
    if (!mediaId && !config.textTemplate) {
      for (const to of numbers) record(to, 'failed', 'Only the photo template is configured and the photo could not be attached')
      return { mode: config.mode, sent }
    }

    for (const to of numbers) {
      try {
        const response = await fetcher(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(templatePayload(useConfig, to, branch, message, mediaId)),
        })
        if (response.ok) record(to, 'sent')
        else {
          const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } }
          record(to, 'failed', body.error?.message || `HTTP ${response.status}`)
        }
      } catch {
        record(to, 'failed', 'Could not reach WhatsApp')
      }
    }
    return { mode: config.mode, sent }
  } catch (error) {
    console.error('Store WhatsApp alert failed', error)
    return { error: 'alert failed', sent }
  }
}
