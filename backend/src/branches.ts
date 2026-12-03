import type { DatabaseSync } from 'node:sqlite'
import { dirname, join } from 'node:path'
import { dataFile } from './data-home.js'
import { z } from 'zod'

/**
 * Branches: one company running several restaurants from one link.
 *
 * Every branch has its own menu, tables, settings, logo, orders, payments, stock and HR: each keeps its own
 * database files, so one restaurant's work can never land in the other's records. Staff logins are shared
 * (one table) and each login belongs to one branch; the owner can switch between branches.
 *
 * The first branch is "main" and keeps the original file paths, so an install that never adds a branch
 * works exactly as before.
 */
export const MAIN_BRANCH = 'main'
export type Branch = { id: string; name: string; active: boolean; createdAt: string }

export class BranchError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

/** Branch ids become folder names, so they are limited to small letters, numbers and dashes. */
export const validBranchId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id)

/**
 * Where a branch keeps one of its files. The main branch uses the configured path (ORDER_DATABASE_PATH…);
 * every other branch gets a folder next to it: <data>/branches/<branch>/<file>.
 */
export function branchPath(branch: string, envKey: string, fileName: string): string {
  if (!validBranchId(branch)) throw new BranchError(400, 'Unknown branch.')
  const main = dataFile(envKey, fileName)
  return branch === MAIN_BRANCH ? main : join(dirname(main), 'branches', branch, fileName)
}

export function migrateBranches(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS branches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`)
  db.prepare('INSERT OR IGNORE INTO branches (id, name, active, created_at) VALUES (?, ?, 1, ?)').run(MAIN_BRANCH, 'Main branch', new Date().toISOString())
}

type Row = Record<string, unknown>
const toBranch = (row: Row): Branch => ({ id: String(row.id), name: String(row.name), active: Number(row.active) === 1, createdAt: String(row.created_at) })

/** Main branch first, then by name. */
export function listBranches(db: DatabaseSync): Branch[] {
  return (db.prepare("SELECT * FROM branches ORDER BY id = 'main' DESC, name COLLATE NOCASE").all() as Row[]).map(toBranch)
}

export function getBranch(db: DatabaseSync, id: string): Branch | undefined {
  const row = db.prepare('SELECT * FROM branches WHERE id = ?').get(id) as Row | undefined
  return row ? toBranch(row) : undefined
}

/** The branch a request works in: the one asked for when it exists and is open, otherwise the main branch. */
export function usableBranch(db: DatabaseSync, id: unknown): string {
  if (!validBranchId(id)) return MAIN_BRANCH
  const branch = getBranch(db, id)
  return branch?.active ? branch.id : MAIN_BRANCH
}

const nameSchema = z.string().trim().min(2, 'Give the branch a name.').max(60)

function slug(name: string) {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'branch'
  )
}

/** Owner adds a restaurant. Its id is made from the name once and never changes (it names the data folder). */
export function createBranch(db: DatabaseSync, actor: { role: string }, input: unknown): Branch {
  if (actor.role !== 'owner') throw new BranchError(403, 'Only the owner adds branches.')
  const parsed = z.object({ name: nameSchema }).safeParse(input)
  if (!parsed.success) throw new BranchError(400, parsed.error.issues[0]?.message || 'Give the branch a name.')
  const name = parsed.data.name
  if (listBranches(db).some(branch => branch.name.toLowerCase() === name.toLowerCase())) {
    throw new BranchError(409, `A branch named "${name}" already exists.`)
  }
  const base = slug(name) === MAIN_BRANCH ? 'branch' : slug(name)
  let id = base
  for (let n = 2; getBranch(db, id); n++) id = `${base}-${n}`
  db.prepare('INSERT INTO branches (id, name, active, created_at) VALUES (?, ?, 1, ?)').run(id, name, new Date().toISOString())
  return getBranch(db, id)!
}

/** Rename a branch, or close / reopen it. A closed branch keeps all its records but nobody can work in it. */
export function updateBranch(db: DatabaseSync, actor: { role: string }, id: string, input: unknown): Branch {
  if (actor.role !== 'owner') throw new BranchError(403, 'Only the owner changes branches.')
  const branch = getBranch(db, id)
  if (!branch) throw new BranchError(404, 'Branch not found.')
  const parsed = z.object({ name: nameSchema.optional(), active: z.boolean().optional() }).safeParse(input)
  if (!parsed.success) throw new BranchError(400, parsed.error.issues[0]?.message || 'Check the branch details.')
  const { name, active } = parsed.data
  if (active === false && id === MAIN_BRANCH) throw new BranchError(400, 'The first branch can not be closed.')
  if (name && listBranches(db).some(other => other.id !== id && other.name.toLowerCase() === name.toLowerCase())) {
    throw new BranchError(409, `A branch named "${name}" already exists.`)
  }
  db.prepare('UPDATE branches SET name = ?, active = ? WHERE id = ?').run(name ?? branch.name, (active ?? branch.active) ? 1 : 0, id)
  return getBranch(db, id)!
}
