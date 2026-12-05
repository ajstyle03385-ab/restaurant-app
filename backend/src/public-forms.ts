import express, { Router, type NextFunction, type Request, type Response } from 'express'
import { timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { applyWorkspaceChanges, type Workspace } from './workspace.js'
import { orderDatabase, withState } from './order-store.js'
import { restorePhotos } from './menu-photos.js'
import { getBranch, validBranchId } from './branches.js'
import { staffDatabase } from './staff-store.js'
import { broadcastEvent, type RealtimePayload } from './realtime.js'
import { notifyAdmins } from './store.js'
import { normalizeWhatsAppNumber } from './whatsapp.js'
import { ServiceError } from './order-service.js'

/**
 * The restaurant's public website (Book a Table, Become a Member) writes here.
 *
 * These two endpoints are open to the internet, so they guard themselves: only the website's address may call
 * them (WEBSITE_ORIGINS), only the branches named in WEBSITE_BRANCHES take entries, every field has a length
 * limit and nothing else is accepted, one visitor can send only a few forms, and an optional shared key
 * (WEBSITE_FORM_KEY) can be required as well. They are write-only: the answer is a status word, never anything
 * from the restaurant's records.
 *
 * Entries go through the same merge the staff screens use (applyWorkspaceChanges), as a cashier would add
 * them, so they show on every screen of that branch at once.
 */

/** Who the website writes as: a cashier-level writer, so only guests and bookings can ever change. */
export const WEBSITE_ACTOR = { id: 'website', name: 'Website', role: 'cashier' }
/** A booking from the website waits for staff, who confirm it and choose the table. */
export const WEBSITE_BOOKING_STATUS = 'Requested'
export const WEBSITE_SOURCE = 'Website'
const STAFF_ROLES = ['owner', 'manager', 'cashier', 'waiter']

const list = (value: string | undefined) =>
  (value || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)

/** Control characters and angle brackets never belong in a name or note. */
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim()
const text = (min: number, max: number) => z.string().max(max * 2).transform(clean).pipe(z.string().min(min).max(max))
const optionalText = (max: number) => z.string().max(max * 2).transform(clean).pipe(z.string().max(max)).optional().default('')

const phone = z
  .string()
  .max(24)
  .regex(/^[0-9+\-\s()]+$/)
  .transform(clean)
  .refine(value => normalizeWhatsAppNumber(value) !== null)

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => {
    const day = new Date(value + 'T00:00:00Z')
    return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value
  })

const dayNumber = (value: string) => Math.floor(Date.parse(value + 'T00:00:00Z') / 86_400_000)
const today = (now: Date) => Math.floor(now.getTime() / 86_400_000)

const branchField = z.string().max(40).refine(validBranchId)

export const reservationInput = (now = new Date()) =>
  z
    .object({
      branch: branchField,
      name: text(2, 60),
      phone,
      // From yesterday (a visitor ahead of the server's clock) up to six months ahead.
      date: isoDay.refine(value => dayNumber(value) >= today(now) - 1 && dayNumber(value) <= today(now) + 183),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      guests: z.coerce.number().int().min(1).max(40),
      note: optionalText(300),
    })
    .strict()

export const memberInput = (now = new Date()) =>
  z
    .object({
      branch: branchField,
      name: text(2, 60),
      phone,
      birthday: isoDay.refine(value => value >= '1900-01-01' && dayNumber(value) <= today(now)),
      favourite: optionalText(200),
      offers: z.boolean(),
    })
    .strict()

export type PublicFormDeps = {
  env?: NodeJS.ProcessEnv
  /** The orders database of a branch, where its workspace (guests, bookings) is kept. */
  database?: (branch: string) => DatabaseSync
  /** Whether the branch exists and is open. */
  branchOpen?: (branch: string) => boolean
  broadcast?: (event: Omit<RealtimePayload, 'timestamp'> & { branch: string }) => void
  notify?: (message: string, branch: string) => unknown
  /** Forms one visitor may send per window, and forms all visitors together may send per window. */
  perVisitor?: number
  allVisitors?: number
  windowMs?: number
  now?: () => Date
  newId?: (prefix: string) => string
}

const sameKey = (given: unknown, expected: string) => {
  if (typeof given !== 'string') return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

const entries = (value: unknown): { id: string; values: Record<string, string> }[] =>
  Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && typeof item.id === 'string' && item.values) : []

/** The next member number, worked out exactly as the cashier screen does (MEM-1001, MEM-1002…). */
export function nextMemberNumber(customers: unknown): string {
  const numbers = entries(customers)
    .map(entry => Number((entry.values.memberId || '').match(/(\d+)/)?.[1] ?? NaN))
    .filter(Number.isFinite)
  return `MEM-${Math.max(1000, ...numbers) + 1}`
}

export function publicFormsRouter(deps: PublicFormDeps = {}) {
  const env = deps.env || process.env
  const origins = list(env.WEBSITE_ORIGINS)
  const branches = list(env.WEBSITE_BRANCHES)
  const key = env.WEBSITE_FORM_KEY || ''
  const database = deps.database || orderDatabase
  const branchOpen = deps.branchOpen || ((branch: string) => Boolean(getBranch(staffDatabase(), branch)?.active))
  const broadcast = deps.broadcast || broadcastEvent
  const notify = deps.notify || ((message: string, branch: string) => notifyAdmins(message, branch))
  const now = deps.now || (() => new Date())
  const newId = deps.newId || ((prefix: string) => `${prefix}-${crypto.randomUUID()}`)
  const windowMs = deps.windowMs ?? 15 * 60_000
  const router = Router()

  const answer = (res: Response, status: number, body: Record<string, string>) => {
    res.setHeader('Cache-Control', 'no-store')
    res.status(status).json(body)
  }

  // Only the website's own address. A call with no Origin (a script, not a browser on the website) is refused too.
  router.use((req, res, next) => {
    const origin = req.headers.origin
    if (!origin || !origins.includes(origin)) {
      answer(res, 403, { status: 'refused' })
      return
    }
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'POST')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Website-Key')
      res.setHeader('Access-Control-Max-Age', '600')
      res.status(204).end()
      return
    }
    if (req.method !== 'POST') {
      answer(res, 405, { status: 'refused' })
      return
    }
    if (key && !sameKey(req.headers['x-website-key'], key)) {
      answer(res, 403, { status: 'refused' })
      return
    }
    next()
  })

  const busy = (_req: Request, res: Response) => answer(res, 429, { status: 'busy' })
  router.use(rateLimit({ windowMs, limit: deps.perVisitor ?? 5, standardHeaders: 'draft-8', legacyHeaders: false, handler: busy }))
  router.use(rateLimit({ windowMs, limit: deps.allVisitors ?? 120, keyGenerator: () => 'all', standardHeaders: false, legacyHeaders: false, handler: busy }))
  router.use(express.json({ limit: '4kb', type: 'application/json' }))

  /** Reads the form; answers and returns undefined when it is not good. */
  function read<T extends { branch: string }>(req: Request, res: Response, schema: z.ZodType<T>): T | undefined {
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0]
      answer(res, 400, { status: 'invalid', ...(typeof field === 'string' ? { field } : {}) })
      return undefined
    }
    if (!branches.includes(parsed.data.branch) || !branchOpen(parsed.data.branch)) {
      answer(res, 400, { status: 'invalid', field: 'branch' })
      return undefined
    }
    return parsed.data
  }

  /** Writes one change through the staff merge path; the work may return 'duplicate' to write nothing. */
  function write(branch: string, change: (stored: Workspace) => object | 'duplicate'): 'saved' | 'duplicate' {
    return withState(database(branch), { only: true }, state => {
      const stored = state.workspace as Workspace | undefined
      if (!stored) throw new ServiceError(409, 'Not set up.')
      const body = change(stored)
      if (body === 'duplicate') return 'duplicate'
      state.workspace = restorePhotos(stored, applyWorkspaceChanges(stored, body, WEBSITE_ACTOR))
      return 'saved'
    })
  }

  function tellStaff(branch: string, message: string) {
    try {
      broadcast({ type: 'workspace:updated', branch, actorName: WEBSITE_ACTOR.name, actorRole: 'website', audience: STAFF_ROLES, message })
    } catch {
      // Screens refresh on their own as well; a failed live push must not lose the saved entry.
    }
    void Promise.resolve()
      .then(() => notify(message, branch))
      .catch(() => undefined)
  }

  router.post('/reservations', (req, res) => {
    const form = read(req, res, reservationInput(now()))
    if (!form) return
    try {
      const note = form.note ? `Website booking request: ${form.note}` : 'Website booking request'
      write(form.branch, () => ({
        records: {
          reservations: {
            upsert: [
              {
                id: newId('res-web'),
                values: {
                  name: form.name,
                  phone: form.phone,
                  date: form.date,
                  time: form.time,
                  guests: String(form.guests),
                  table: '',
                  status: WEBSITE_BOOKING_STATUS,
                  source: WEBSITE_SOURCE,
                  notes: note,
                  requestedAt: now().toISOString(),
                },
              },
            ],
          },
        },
      }))
      tellStaff(form.branch, `New website booking request: ${form.name}, ${form.guests} guests on ${form.date} at ${form.time}. Confirm it and choose a table.`)
      answer(res, 201, { status: 'received' })
    } catch {
      answer(res, 503, { status: 'unavailable' })
    }
  })

  router.post('/members', (req, res) => {
    const form = read(req, res, memberInput(now()))
    if (!form) return
    const number = normalizeWhatsAppNumber(form.phone)
    try {
      let memberId = ''
      const result = write(form.branch, stored => {
        const customers = entries(stored.records?.customers)
        if (customers.some(entry => normalizeWhatsAppNumber(entry.values.phone || '') === number)) return 'duplicate'
        memberId = nextMemberNumber(customers)
        return {
          records: {
            customers: {
              upsert: [
                {
                  id: newId('cust-web'),
                  values: {
                    memberId,
                    name: form.name,
                    phone: form.phone,
                    tier: env.WEBSITE_MEMBER_TIER || 'Regular',
                    birthday: form.birthday,
                    points: String(Math.max(0, Math.floor(Number(env.WEBSITE_SIGNUP_POINTS ?? 50)) || 0)),
                    address: form.favourite,
                    offers: form.offers ? 'Yes' : 'No',
                    source: WEBSITE_SOURCE,
                    notes: 'Member signed up on the website',
                  },
                },
              ],
            },
          },
        }
      })
      if (result === 'duplicate') {
        answer(res, 200, { status: 'already-registered' })
        return
      }
      tellStaff(form.branch, `New member from the website: ${form.name} (${memberId}).`)
      answer(res, 201, { status: 'received' })
    } catch {
      answer(res, 503, { status: 'unavailable' })
    }
  })

  router.use((_req, res) => answer(res, 404, { status: 'refused' }))
  // A body that is not JSON, or too large.
  router.use((_error: unknown, _req: Request, res: Response, _next: NextFunction) => answer(res, 400, { status: 'invalid' }))
  return router
}
