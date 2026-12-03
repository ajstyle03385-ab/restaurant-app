import express, { Router, type Request, type Response } from 'express'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import {
  StoreError,
  PHOTO_ID,
  CURRENCIES,
  canUseStore,
  canApprove,
  migrateStore,
  transaction,
  listItems,
  saveItemWithQuantity,
  listRequests,
  getRequest,
  submitRequest,
  approveRequest,
  rejectRequest,
  refLabel,
  issueStock,
  listMovements,
  getSettings,
  saveSettings,
  getWhatsAppConnection,
  publicWhatsAppConnection,
  type Actor,
} from './store-service.js'
import { broadcastEvent } from './realtime.js'
import { approvalMessage, lowStockMessage, sendStoreAlert, storeAlertConfig } from './store-alerts.js'
import { setSavedConnectionReader, whatsappConfig } from './whatsapp.js'
import { MAIN_BRANCH, branchPath } from './branches.js'
import { listNotifications, type LowStockAlert } from './store-service.js'

export const storeRouter = Router()

// Each branch keeps its own store room: its own stock, requests, settings and invoice photos.
const handles = new Map<string, DatabaseSync>()
function database(branch: string) {
  let db = handles.get(branch)
  if (!db) {
    const path = branchPath(branch, 'STORE_DATABASE_PATH', 'store.sqlite')
    mkdirSync(dirname(path), { recursive: true })
    db = new DatabaseSync(path)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
    migrateStore(db)
    handles.set(branch, db)
  }
  return db
}
/** The restaurant the signed-in person is working in. */
const branchOf = (req: Request) => req.session.user?.branch || MAIN_BRANCH

// Offers and alerts read the WhatsApp connection the owner saved in the settings screen from here.
// One connection serves the whole company; it is kept with the first branch.
setSavedConnectionReader(() => {
  const saved = getWhatsAppConnection(database(MAIN_BRANCH))
  return Object.fromEntries(Object.entries(saved).filter(([, value]) => value))
})

export function closeStoreDatabase() {
  for (const db of handles.values()) db.close()
  handles.clear()
}

const uploadDir = (branch: string) => {
  // STORE_UPLOAD_PATH names a folder; the last part is used as the folder name inside each branch.
  const dir = branchPath(branch, 'STORE_UPLOAD_PATH', 'store-uploads')
  mkdirSync(dir, { recursive: true })
  return dir
}
const photoExists = (branch: string, id: string) => PHOTO_ID.test(id) && existsSync(join(uploadDir(branch), id))

/** Detects the image type from its first bytes; the browser-declared type is never trusted. */
function imageExtension(buffer: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  return null
}

function fail(res: Response, error: unknown) {
  if (error instanceof StoreError) {
    res.status(error.status).json({ error: error.message })
    return
  }
  console.error('Store request failed', error)
  res.status(503).json({ error: 'Store storage unavailable. Try again shortly.' })
}

/** Every store route needs a signed-in owner, manager or store keeper. */
storeRouter.use('/store', (req, res, next) => {
  const actor = req.session?.user as Actor | undefined
  if (!actor) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  if (!canUseStore(actor)) {
    res.status(403).json({ error: 'Store access is for the owner, managers and store keepers.' })
    return
  }
  res.setHeader('Cache-Control', 'no-store')
  next()
})

const actorOf = (req: Request) => req.session.user as Actor
const queryText = (value: unknown) => (typeof value === 'string' ? value : undefined)

storeRouter.get('/store/bootstrap', (req, res) => {
  try {
    const store = database(branchOf(req))
    const actor = actorOf(req)
    res.json({
      items: listItems(store),
      requests: listRequests(store, { limit: 300 }),
      movements: listMovements(store, { limit: 300 }),
      settings: getSettings(store),
      currencies: CURRENCIES,
      permissions: { approve: canApprove(actor), settings: actor.role === 'owner' },
      whatsapp: {
        mode: storeAlertConfig().mode,
        offersMode: whatsappConfig().mode,
        // The connection form is the owner's; the access token itself never leaves the server.
        connection: actor.role === 'owner' ? publicWhatsAppConnection(database(MAIN_BRANCH)) : undefined,
        // Owner sees the delivery log; every store user gets the numbers for the manual "Send on WhatsApp" button.
        log: actor.role === 'owner' ? listNotifications(store) : [],
      },
    })
  } catch (error) {
    fail(res, error)
  }
})

/** Small numbers for sidebar badges: pending approvals and items at/below their minimum. */
storeRouter.get('/store/summary', (req, res) => {
  try {
    const store = database(branchOf(req))
    const pending = store.prepare("SELECT COUNT(*) AS n FROM store_requests WHERE status = 'pending'").get() as { n: number }
    const low = store.prepare('SELECT COUNT(*) AS n FROM store_items WHERE archived = 0 AND min_milli > 0 AND qty_milli <= min_milli').get() as { n: number }
    res.json({ pending: Number(pending.n), lowStock: Number(low.n) })
  } catch (error) {
    fail(res, error)
  }
})

storeRouter.get('/store/movements', (req, res) => {
  try {
    res.json({
      movements: listMovements(database(branchOf(req)), {
        itemId: queryText(req.query.itemId),
        from: queryText(req.query.from),
        limit: Number(req.query.limit) || 1000,
      }),
    })
  } catch (error) {
    fail(res, error)
  }
})

storeRouter.post(['/store/items', '/store/items/:id'], (req, res) => {
  try {
    const store = database(branchOf(req))
    const actor = actorOf(req)
    const result = transaction(store, () => saveItemWithQuantity(store, actor, req.params.id ? String(req.params.id) : undefined, req.body))
    broadcastEvent({ branch: branchOf(req), type: 'store:updated', actorName: actor.name, actorRole: actor.role })
    if (result.request && !result.applied) {
      broadcastEvent({ branch: branchOf(req), type: 'store:submitted', actorName: actor.name, actorRole: actor.role, audience: ['owner', 'manager'], message: `Stock count for ${result.item.name} waiting for approval, by ${actor.name}` })
    }
    res.json(result)
  } catch (error) {
    fail(res, error)
  }
})

storeRouter.post('/store/requests', (req, res) => {
  try {
    const store = database(branchOf(req))
    const actor = actorOf(req)
    const { request, created } = transaction(store, () => submitRequest(store, actor, req.body, id => photoExists(branchOf(req), id)))
    if (created) {
      const what =
        request.kind === 'receive'
          ? `New stock delivery waiting for approval: ${refLabel(request)} (${request.lines.length} items) by ${actor.name}`
          : request.kind === 'waste'
          ? `Wastage report waiting for approval (${request.lines.length} items) by ${actor.name}`
          : `Stock count waiting for approval (${request.lines.length} items) by ${actor.name}`
      broadcastEvent({ branch: branchOf(req), type: 'store:submitted', actorName: actor.name, actorRole: actor.role, audience: ['owner', 'manager'], message: what })
      const photo = request.photos[0]
      void sendStoreAlert(store, 'approval', approvalMessage(request, getSettings(store).currency), {
        photoPath: photo && photoExists(branchOf(req), photo) ? join(uploadDir(branchOf(req)), photo) : undefined,
      })
    }
    res.status(created ? 201 : 200).json({ request })
  } catch (error) {
    fail(res, error)
  }
})

storeRouter.post(['/store/requests/:id/approve', '/store/requests/:id/reject'], (req, res) => {
  try {
    const store = database(branchOf(req))
    const actor = actorOf(req)
    const id = String(req.params.id)
    const approve = req.path.endsWith('/approve')
    const low: LowStockAlert[] = []
    const request = transaction(store, () => (approve ? approveRequest(store, actor, id, req.body, low) : rejectRequest(store, actor, id, req.body)))
    if (low.length) void sendStoreAlert(store, 'low-stock', lowStockMessage(low))
    broadcastEvent({
      branch: branchOf(req),
      type: 'store:reviewed',
      actorName: actor.name,
      actorRole: actor.role,
      status: request.status,
      audience: ['owner', 'manager', 'store'],
      message: `${refLabel(request)} ${request.status} by ${actor.name}${request.reviewNote ? ' — ' + request.reviewNote : ''}`,
    })
    res.json({ request })
  } catch (error) {
    fail(res, error)
  }
})

storeRouter.post('/store/issue', (req, res) => {
  try {
    const store = database(branchOf(req))
    const actor = actorOf(req)
    const low: LowStockAlert[] = []
    const result = transaction(store, () => issueStock(store, actor, req.body, low))
    if (low.length) void sendStoreAlert(store, 'low-stock', lowStockMessage(low))
    broadcastEvent({ branch: branchOf(req), type: 'store:updated', actorName: actor.name, actorRole: actor.role })
    res.json(result)
  } catch (error) {
    fail(res, error)
  }
})

storeRouter.post('/store/settings', (req, res) => {
  try {
    const store = database(branchOf(req))
    // One WhatsApp connection serves the whole company and is kept with the first branch, wherever the owner
    // is working when they save it. Everything else (currency, alert numbers) is this branch's own.
    const { whatsapp, ...own } = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
    if (whatsapp !== undefined) saveSettings(database(MAIN_BRANCH), actorOf(req), { whatsapp })
    res.json({ settings: saveSettings(store, actorOf(req), own) })
  } catch (error) {
    fail(res, error)
  }
})

/** Owner checks the WhatsApp alert setup with one test message to every admin number. */
storeRouter.post('/store/alerts/test', async (req, res) => {
  try {
    const store = database(branchOf(req))
    const actor = actorOf(req)
    if (actor.role !== 'owner') throw new StoreError(403, 'Only the owner can send a test alert.')
    const result = await sendStoreAlert(store, 'test', `Test alert from the store system, sent by ${actor.name}. Admin WhatsApp alerts are working.`)
    if ('skipped' in result && result.skipped) throw new StoreError(400, 'Add at least one admin WhatsApp number and save first.')
    res.json(result)
  } catch (error) {
    fail(res, error)
  }
})

/** Invoice photo upload: raw image body (the browser shrinks it first). Max 8 MB. */
storeRouter.post('/store/uploads', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '8mb' }), async (req, res) => {
  try {
    const body = req.body
    if (!Buffer.isBuffer(body) || body.length === 0) throw new StoreError(400, 'Send a JPG, PNG or WEBP photo (max 8 MB).')
    const extension = imageExtension(body)
    if (!extension) throw new StoreError(400, 'That file is not a JPG, PNG or WEBP photo.')
    const id = `${randomUUID()}.${extension}`
    await writeFile(join(uploadDir(branchOf(req)), id), body, { flag: 'wx' })
    res.status(201).json({ id })
  } catch (error) {
    fail(res, error)
  }
})

storeRouter.get('/store/uploads/:id', (req, res) => {
  const id = String(req.params.id)
  if (!photoExists(branchOf(req), id)) {
    res.status(404).json({ error: 'Photo not found.' })
    return
  }
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'")
  // Revalidate every time so a signed-out or other-role browser can not reuse a cached invoice photo.
  res.setHeader('Cache-Control', 'private, no-cache')
  res.sendFile(id, { root: uploadDir(branchOf(req)), dotfiles: 'deny' })
})

storeRouter.get('/store/requests/:id', (req, res) => {
  try {
    const request = getRequest(database(branchOf(req)), String(req.params.id))
    if (!request) throw new StoreError(404, 'Request not found.')
    res.json({ request })
  } catch (error) {
    fail(res, error)
  }
})

/** WhatsApp alert to the admin numbers from Store → Settings (uses the "low stock" switch). Never throws. */
export function notifyAdmins(message: string, branch: string = MAIN_BRANCH) {
  try {
    return sendStoreAlert(database(branch), 'low-stock', message)
  } catch {
    return Promise.resolve(undefined)
  }
}
