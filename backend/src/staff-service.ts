import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

/**
 * Staff logins: who can sign in to the POS, kitchen, store and admin screens.
 * The owner creates them in Admin → Staff Logins, usually for a person from the employee list, sometimes for a
 * shared screen (a KDS tablet on the wall). Passwords are stored only as bcrypt hashes: nobody can read one back.
 */
export const ROLES = ['owner', 'manager', 'cashier', 'waiter', 'kitchen', 'store'] as const
export type Role = (typeof ROLES)[number]
/** Roles the owner hands out from the admin screen. Owner accounts are made on the server only. */
export const MANAGED_ROLES = ['manager', 'cashier', 'waiter', 'kitchen', 'store'] as const

export type Actor = { id: string; name: string; role: string }
export type StaffLogin = {
  id: string
  username: string
  name: string
  role: Role
  active: boolean
  /** HR employee this login belongs to; empty for a kitchen screen or someone not in the employee list. */
  employeeId: string
  /** A kitchen display (a tablet on the wall), managed in Admin → Kitchen Screens, not a person. */
  screen: boolean
  /** The restaurant this login works in. The owner's is only where they start: an owner can switch branch. */
  branch: string
  createdAt: string
  createdBy: string
  lastLoginAt: string
}

export class StaffError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export function migrateStaff(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS staff_logins (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    employee_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT '',
    last_login_at TEXT NOT NULL DEFAULT ''
  )`)
  const columns = (db.prepare('PRAGMA table_info(staff_logins)').all() as { name: string }[]).map(column => column.name)
  if (!columns.includes('kind')) db.exec("ALTER TABLE staff_logins ADD COLUMN kind TEXT NOT NULL DEFAULT 'person'")
  if (!columns.includes('branch')) db.exec("ALTER TABLE staff_logins ADD COLUMN branch TEXT NOT NULL DEFAULT 'main'")
}

type Row = Record<string, unknown>
const toLogin = (row: Row): StaffLogin => ({
  id: String(row.id),
  username: String(row.username),
  name: String(row.name),
  role: String(row.role) as Role,
  active: Number(row.active) === 1,
  employeeId: String(row.employee_id || ''),
  screen: row.kind === 'screen',
  branch: String(row.branch || 'main'),
  createdAt: String(row.created_at),
  createdBy: String(row.created_by || ''),
  lastLoginAt: String(row.last_login_at || ''),
})
const COLUMNS = 'id, username, name, role, active, employee_id, kind, branch, created_at, created_by, last_login_at'

export function listLogins(db: DatabaseSync): StaffLogin[] {
  return (db.prepare(`SELECT ${COLUMNS} FROM staff_logins ORDER BY active DESC, name COLLATE NOCASE`).all() as Row[]).map(toLogin)
}

export function getLogin(db: DatabaseSync, id: string): StaffLogin | undefined {
  const row = db.prepare(`SELECT ${COLUMNS} FROM staff_logins WHERE id = ?`).get(id) as Row | undefined
  return row ? toLogin(row) : undefined
}

/** For sign-in only: the one place the password hash leaves the table. */
export function findForSignIn(db: DatabaseSync, username: string): (StaffLogin & { passwordHash: string }) | undefined {
  const row = db.prepare(`SELECT ${COLUMNS}, password_hash FROM staff_logins WHERE username = ?`).get(username.trim().toLowerCase()) as Row | undefined
  return row ? { ...toLogin(row), passwordHash: String(row.password_hash) } : undefined
}

export function recordSignIn(db: DatabaseSync, id: string) {
  db.prepare('UPDATE staff_logins SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), id)
}

/**
 * Checked on every request of a signed-in staff login, so blocking someone or changing their role
 * takes effect at once instead of when their session runs out. Undefined = not one of these logins.
 */
export function sessionState(db: DatabaseSync, id: string): { active: boolean; role: Role; name: string; branch: string } | undefined {
  const row = db.prepare('SELECT active, role, name, branch FROM staff_logins WHERE id = ?').get(id) as Row | undefined
  return row ? { active: Number(row.active) === 1, role: String(row.role) as Role, name: String(row.name), branch: String(row.branch || 'main') } : undefined
}

/** Shorter passwords are accepted for floor staff; the people who can see money and settings need longer ones. */
export function passwordProblem(role: string, password: unknown): string | null {
  if (typeof password !== 'string' || !password) return 'Enter a password.'
  const minimum = role === 'owner' || role === 'manager' ? 12 : 8
  if (password.length < minimum) return `The password needs at least ${minimum} characters for this role.`
  if (Buffer.byteLength(password) > 72) return 'The password is too long (72 characters at most).'
  return null
}

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,39}$/, 'Username: 3–40 small letters, numbers, dot, dash or underscore, starting with a letter or number.')
const nameSchema = z.string().trim().min(1, 'Enter the name.').max(120)
const createSchema = z.object({
  username: usernameSchema,
  name: nameSchema,
  role: z.enum(ROLES),
  employeeId: z.string().trim().max(80).default(''),
  screen: z.boolean().default(false),
  /** The route fills this in with the branch the owner is working in. */
  branch: z.string().trim().max(40).default('main'),
})
const updateSchema = z.object({
  name: nameSchema.optional(),
  role: z.enum(MANAGED_ROLES, { message: 'Choose a valid role.' }).optional(),
  active: z.boolean().optional(),
  /** Move the login to another restaurant. The route checks that the branch exists. */
  branch: z.string().trim().max(40).optional(),
})

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) throw new StaffError(400, result.error.issues[0]?.message || 'Check the details and try again.')
  return result.data
}

const ownerOnly = (actor: Actor) => {
  if (actor.role !== 'owner') throw new StaffError(403, 'Only the owner manages staff logins.')
}

/** Checks everything except the password, so the route can refuse before spending time on hashing. */
export function checkNewLogin(db: DatabaseSync, actor: Actor, input: unknown, options: { allowOwner?: boolean } = {}) {
  ownerOnly(actor)
  const data = parse(createSchema, input)
  if (data.role === 'owner' && !options.allowOwner) throw new StaffError(400, 'Owner accounts are created on the server, not from this screen.')
  if (data.screen && (data.role !== 'kitchen' || data.employeeId)) throw new StaffError(400, 'A kitchen screen login has the kitchen role and no employee.')
  if (db.prepare('SELECT 1 FROM staff_logins WHERE username = ?').get(data.username)) {
    throw new StaffError(409, `The username "${data.username}" is already taken.`)
  }
  // Employee ids are per branch, so the same id in another branch is another person.
  if (data.employeeId && db.prepare('SELECT 1 FROM staff_logins WHERE employee_id = ? AND branch = ?').get(data.employeeId, data.branch)) {
    throw new StaffError(409, 'This employee already has a login. Reset its password or unblock it instead.')
  }
  return data
}

export function createLogin(db: DatabaseSync, actor: Actor, input: unknown, passwordHash: string, options: { allowOwner?: boolean } = {}): StaffLogin {
  const data = checkNewLogin(db, actor, input, options)
  const id = randomUUID()
  db.prepare(
    'INSERT INTO staff_logins (id, username, name, password_hash, role, active, employee_id, kind, branch, created_at, created_by) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)'
  ).run(id, data.username, data.name, passwordHash, data.role, data.employeeId, data.screen ? 'screen' : 'person', data.branch, new Date().toISOString(), actor.name)
  return getLogin(db, id)!
}

function editable(db: DatabaseSync, actor: Actor, id: string): StaffLogin {
  ownerOnly(actor)
  const login = getLogin(db, id)
  if (!login) throw new StaffError(404, 'Login not found.')
  if (login.role === 'owner') throw new StaffError(403, 'Owner accounts can not be changed from this screen.')
  return login
}

/** Change the role or name, or block / unblock a login. */
export function updateLogin(db: DatabaseSync, actor: Actor, id: string, input: unknown): StaffLogin {
  const login = editable(db, actor, id)
  const data = parse(updateSchema, input)
  if (login.screen && data.role && data.role !== 'kitchen') throw new StaffError(400, 'A kitchen screen login always has the kitchen role.')
  db.prepare('UPDATE staff_logins SET name = ?, role = ?, active = ?, branch = ? WHERE id = ?').run(
    data.name ?? login.name,
    data.role ?? login.role,
    (data.active ?? login.active) ? 1 : 0,
    data.branch || login.branch,
    id
  )
  return getLogin(db, id)!
}

export function setPassword(db: DatabaseSync, actor: Actor, id: string, passwordHash: string): StaffLogin {
  const login = editable(db, actor, id)
  db.prepare('UPDATE staff_logins SET password_hash = ? WHERE id = ?').run(passwordHash, id)
  // Whoever is still signed in with the old password is signed out (a lost tablet, a person who should not know it).
  try {
    db.prepare("DELETE FROM staff_sessions WHERE data LIKE '%' || ? || '%'").run(id)
  } catch {
    // Sessions are not kept in this file (PostgreSQL sessions): nothing to clear here.
  }
  return login
}

/** Role a password is being set for, after checking the actor may do it. */
export function roleForPassword(db: DatabaseSync, actor: Actor, id: string): Role {
  return editable(db, actor, id).role
}

/**
 * Keeps logins in step with the employee list: a person marked as left can no longer sign in,
 * and a corrected name shows on their orders. Returns true when a login was blocked.
 */
export function syncEmployee(db: DatabaseSync, employee: { id: string; name: string; active: boolean }, branch = 'main'): boolean {
  const row = db.prepare('SELECT id, active FROM staff_logins WHERE employee_id = ? AND branch = ?').get(employee.id, branch) as Row | undefined
  if (!row) return false
  db.prepare('UPDATE staff_logins SET name = ? WHERE id = ?').run(employee.name, String(row.id))
  if (employee.active || Number(row.active) !== 1) return false
  db.prepare('UPDATE staff_logins SET active = 0 WHERE id = ?').run(String(row.id))
  return true
}
