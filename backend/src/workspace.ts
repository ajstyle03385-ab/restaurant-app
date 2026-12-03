import { z } from 'zod'
import { ServiceError, type Actor } from './order-service.js'

/**
 * The shared workspace (menu, tables, settings, guests, bookings) is one document per branch, and many devices
 * have a copy of it. A device therefore never sends its whole copy back: it sends only the records and settings
 * it changed, and they are merged into what is stored. Two tablets adding a guest at the same moment both keep
 * their guest, and a tablet with an old copy can not put yesterday's prices back.
 */

/** Lists floor staff keep up to date themselves: guests, their bookings and the message log. The rest is the admin's. */
export const STAFF_RECORDS = ['customers', 'reservations', 'messages']

type Entry = { id: string; archived?: boolean; values: Record<string, string> }
export type Workspace = { records?: Record<string, unknown>; settings?: Record<string, unknown>; [key: string]: unknown }

const entryInput = z.object({
  id: z.string().min(1).max(80),
  archived: z.boolean().optional(),
  /** For a new record: the id it comes after in the sender's list (missing = first), so lists keep their order. */
  after: z.string().max(80).optional(),
  // A menu photo is kept in the record as a small image, hence the generous limit per value.
  values: z.record(z.string().max(80), z.string().max(500_000)),
})
const changesInput = z.object({
  /** Setting → new value; null removes it. */
  settings: z.record(z.string().max(60), z.unknown()).optional(),
  records: z
    .record(
      z.string().min(1).max(60),
      z.object({ upsert: z.array(entryInput).max(5000).default([]), remove: z.array(z.string().max(80)).max(5000).default([]) })
    )
    .optional(),
  demoSeedVersion: z.number().int().optional(),
})

const entries = (value: unknown): Entry[] =>
  Array.isArray(value) ? value.filter((item): item is Entry => Boolean(item) && typeof item === 'object' && typeof (item as Entry).id === 'string') : []

const memberNumber = (entry: Entry) => Number((entry.values?.memberId || '').match(/(\d+)/)?.[1] ?? NaN)

export function applyWorkspaceChanges(stored: Workspace | undefined, body: unknown, actor: Actor): Workspace {
  if (!['owner', 'manager', 'waiter', 'cashier'].includes(actor.role)) {
    throw new ServiceError(403, 'Staff access required to update shared workspace.')
  }
  const parsed = changesInput.safeParse(body)
  if (!parsed.success) throw new ServiceError(400, 'Invalid workspace data.')
  const changes = parsed.data
  const admin = actor.role === 'owner' || actor.role === 'manager'
  if (!stored && !admin) throw new ServiceError(409, 'This restaurant is not set up yet. Ask the owner to save the menu first.')
  const workspace: Workspace = { version: 1, ...(stored || {}) }
  const records: Record<string, unknown> = { ...(stored?.records || {}) }

  for (const [list, change] of Object.entries(changes.records || {})) {
    // A waiter or cashier can add a guest or a booking, but never touch the menu, prices, tables or anything
    // else: such changes are left out, exactly as the owner or manager saved them.
    if (!admin && !STAFF_RECORDS.includes(list)) continue
    const removed = new Set(change.remove)
    const next = entries(records[list]).filter(entry => !removed.has(entry.id))
    for (const incoming of change.upsert) {
      const at = next.findIndex(entry => entry.id === incoming.id)
      const record: Entry = { id: incoming.id, archived: incoming.archived ?? false, values: incoming.values }
      if (at >= 0) {
        next[at] = record
        continue
      }
      // Two tablets registering a guest at the same moment both worked out the same next Member ID.
      // The second one to arrive gets the next free number instead.
      if (list === 'customers' && record.values.memberId && next.some(entry => entry.values?.memberId === record.values.memberId)) {
        const highest = Math.max(1000, ...next.map(memberNumber).filter(Number.isFinite))
        record.values = { ...record.values, memberId: `MEM-${highest + 1}` }
      }
      const before = incoming.after ? next.findIndex(entry => entry.id === incoming.after) : -1
      next.splice(before + 1, 0, record)
    }
    records[list] = next
  }
  workspace.records = records

  if (admin && changes.settings) {
    const settings: Record<string, unknown> = { ...(stored?.settings || {}) }
    for (const [key, value] of Object.entries(changes.settings)) {
      if (value === null) delete settings[key]
      else settings[key] = value
    }
    workspace.settings = settings
  }
  workspace.settings ??= {}
  if (admin && changes.demoSeedVersion !== undefined) workspace.demoSeedVersion = changes.demoSeedVersion
  return workspace
}
