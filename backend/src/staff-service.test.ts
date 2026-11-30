import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import session from 'express-session'
import {
  StaffError,
  checkNewLogin,
  createLogin,
  findForSignIn,
  listLogins,
  migrateStaff,
  passwordProblem,
  recordSignIn,
  sessionState,
  setPassword,
  syncEmployee,
  updateLogin,
} from './staff-service.js'
import { SqliteSessionStore } from './staff-store.js'

const owner = { id: 'owner-1', name: 'Owner', role: 'owner' }
const manager = { id: 'manager-1', name: 'Manager', role: 'manager' }
const fresh = () => {
  const db = new DatabaseSync(':memory:')
  migrateStaff(db)
  return db
}
const status = (code: number) => (error: unknown) => error instanceof StaffError && error.status === code

test('only the owner creates logins; usernames are unique and owner accounts stay on the server', () => {
  const db = fresh()
  const waiter = createLogin(db, owner, { username: ' Ali.Raza ', name: 'Ali Raza', role: 'waiter', employeeId: 'emp-1' }, 'hash-1')
  assert.equal(waiter.username, 'ali.raza')
  assert.equal(waiter.active, true)
  assert.equal(waiter.createdBy, 'Owner')
  assert.equal(findForSignIn(db, 'ALI.RAZA')?.passwordHash, 'hash-1')
  assert.equal('passwordHash' in listLogins(db)[0], false, 'the hash is never listed')

  assert.throws(() => createLogin(db, manager, { username: 'sara', name: 'Sara', role: 'cashier' }, 'h'), status(403))
  assert.throws(() => createLogin(db, owner, { username: 'ali.raza', name: 'Other', role: 'cashier' }, 'h'), status(409))
  assert.throws(() => createLogin(db, owner, { username: 'ali2', name: 'Ali again', role: 'cashier', employeeId: 'emp-1' }, 'h'), status(409))
  assert.throws(() => createLogin(db, owner, { username: 'boss', name: 'Second owner', role: 'owner' }, 'h'), status(400))
  assert.throws(() => createLogin(db, owner, { username: 'a b', name: 'Bad', role: 'waiter' }, 'h'), status(400))
  assert.throws(() => checkNewLogin(db, owner, { username: 'ok-name', name: '', role: 'waiter' }), status(400))

  // The first owner is made by the server command.
  const first = createLogin(db, owner, { username: 'admin', name: 'Restaurant Owner', role: 'owner' }, 'h', { allowOwner: true })
  assert.throws(() => updateLogin(db, owner, first.id, { active: false }), status(403))
  assert.throws(() => setPassword(db, owner, first.id, 'x'), status(403))
})

test('passwords: 8 characters for floor staff, 12 for managers and owners, 72 at most', () => {
  assert.equal(passwordProblem('waiter', 'abcd1234'), null)
  assert.match(passwordProblem('waiter', 'abcd123')!, /at least 8/)
  assert.match(passwordProblem('manager', 'abcd12345')!, /at least 12/)
  assert.equal(passwordProblem('manager', 'abcd12345678'), null)
  assert.match(passwordProblem('kitchen', 'x'.repeat(73))!, /too long/)
  assert.ok(passwordProblem('kitchen', undefined))
})

test('blocking, role changes and password resets apply to the signed-in session at once', () => {
  const db = fresh()
  const chef = createLogin(db, owner, { username: 'pizza-kds', name: 'Pizza screen', role: 'kitchen' }, 'old')
  assert.deepEqual(sessionState(db, chef.id), { active: true, role: 'kitchen', name: 'Pizza screen', branch: 'main' })
  assert.equal(sessionState(db, 'demo-kitchen-1'), undefined, 'demo and older accounts are left alone')

  assert.throws(() => updateLogin(db, manager, chef.id, { active: false }), status(403))
  assert.throws(() => updateLogin(db, owner, chef.id, { role: 'owner' }), status(400))
  updateLogin(db, owner, chef.id, { role: 'store' })
  assert.equal(sessionState(db, chef.id)?.role, 'store')
  updateLogin(db, owner, chef.id, { active: false })
  assert.equal(sessionState(db, chef.id)?.active, false)
  assert.equal(findForSignIn(db, 'pizza-kds')?.active, false)
  assert.equal(updateLogin(db, owner, chef.id, { active: true }).role, 'store', 'unblocking keeps the role')

  setPassword(db, owner, chef.id, 'new')
  assert.equal(findForSignIn(db, 'pizza-kds')?.passwordHash, 'new')
  recordSignIn(db, chef.id)
  assert.ok(listLogins(db)[0].lastLoginAt)
  assert.throws(() => setPassword(db, owner, 'missing', 'x'), status(404))
})

test('an employee marked as left loses their login; a corrected name follows', () => {
  const db = fresh()
  const login = createLogin(db, owner, { username: 'sara', name: 'Sara Khan', role: 'cashier', employeeId: 'emp-7' }, 'h')
  assert.equal(syncEmployee(db, { id: 'emp-7', name: 'Sara Khan Ahmed', active: true }), false)
  assert.equal(sessionState(db, login.id)?.name, 'Sara Khan Ahmed')
  assert.equal(syncEmployee(db, { id: 'emp-7', name: 'Sara Khan Ahmed', active: false }), true)
  assert.equal(sessionState(db, login.id)?.active, false)
  // Coming back does not quietly re-open the login: the owner unblocks it.
  assert.equal(syncEmployee(db, { id: 'emp-7', name: 'Sara Khan Ahmed', active: true }), false)
  assert.equal(sessionState(db, login.id)?.active, false)
  assert.equal(syncEmployee(db, { id: 'someone-else', name: 'No login', active: false }), false)
})

test('kitchen screens are logins of their own kind: kitchen role, no employee', () => {
  const db = fresh()
  const screen = createLogin(db, owner, { username: 'pizza-kds', name: 'Pizza screen', role: 'kitchen', screen: true }, 'h')
  assert.equal(screen.screen, true)
  assert.equal(createLogin(db, owner, { username: 'usman', name: 'Usman', role: 'kitchen' }, 'h').screen, false)
  assert.throws(() => createLogin(db, owner, { username: 'till-1', name: 'Till', role: 'cashier', screen: true }, 'h'), status(400))
  assert.throws(() => createLogin(db, owner, { username: 'grill-kds', name: 'Grill', role: 'kitchen', screen: true, employeeId: 'emp-1' }, 'h'), status(400))
  assert.throws(() => updateLogin(db, owner, screen.id, { role: 'manager' }), status(400))
  assert.equal(updateLogin(db, owner, screen.id, { name: 'Pizza oven screen' }).name, 'Pizza oven screen')

  // A database made before screens existed gains the column and keeps its logins as people.
  const old = new DatabaseSync(':memory:')
  old.exec(
    "CREATE TABLE staff_logins (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, employee_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '', last_login_at TEXT NOT NULL DEFAULT '')"
  )
  old.exec("INSERT INTO staff_logins (id, username, name, password_hash, role, created_at) VALUES ('a', 'ali', 'Ali', 'h', 'waiter', '2026-01-01')")
  migrateStaff(old)
  migrateStaff(old)
  assert.equal(listLogins(old)[0].screen, false)
})

test('sessions are kept in the staff database and expire', async () => {
  const db = fresh()
  const store = new SqliteSessionStore(db)
  const cookie = (ms: number) => ({ originalMaxAge: ms, expires: new Date(Date.now() + ms) }) as unknown as session.Cookie
  const data = (ms: number) => ({ cookie: cookie(ms), user: { id: 'u1', name: 'Ali', role: 'waiter' as const } })
  const get = (sid: string) => new Promise<session.SessionData | null | undefined>((resolve, reject) => store.get(sid, (error, value) => (error ? reject(error) : resolve(value))))

  store.set('live', data(60_000))
  store.set('old', data(-1000))
  assert.equal((await get('live'))?.user?.name, 'Ali')
  assert.equal(await get('old'), null)
  assert.equal(await get('missing'), null)
  store.touch('live', data(-1000))
  assert.equal(await get('live'), null, 'a touched session takes the new expiry')
  store.set('gone', data(60_000))
  store.destroy('gone')
  assert.equal(await get('gone'), null)
})
