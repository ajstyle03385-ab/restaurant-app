import { hash } from 'bcryptjs'
import { closeStaffDatabase, staffDatabase } from './staff-store.js'
import { findForSignIn, passwordProblem } from './staff-service.js'

/**
 * Sets a new password for one login from the command line: the way back in when the owner has forgotten
 * theirs (nobody else can reset an owner). Run on the server, never from a browser:
 *
 *   STAFF_USERNAME=owner STAFF_PASSWORD='a new long password' node dist/reset-password.js
 *
 * With Docker:  docker compose exec -e STAFF_USERNAME=owner -e STAFF_PASSWORD='…' app node dist/reset-password.js
 */
try {
  const username = (process.env.STAFF_USERNAME || '').trim().toLowerCase()
  const password = process.env.STAFF_PASSWORD || ''
  const db = staffDatabase()
  const login = username ? findForSignIn(db, username) : undefined
  if (!login) throw new Error(username ? `No login with the username "${username}".` : 'Set STAFF_USERNAME and STAFF_PASSWORD.')
  const problem = passwordProblem(login.role, password)
  if (problem) throw new Error(problem)
  db.prepare('UPDATE staff_logins SET password_hash = ?, active = 1 WHERE id = ?').run(await hash(password, 12), login.id)
  // Anyone still signed in with the old password is signed out.
  try {
    db.prepare("DELETE FROM staff_sessions WHERE data LIKE '%' || ? || '%'").run(login.id)
  } catch {
    // No sessions are kept in this file (PostgreSQL sessions, or the server never ran): nothing to clear.
  }
  console.log(`Password changed for "${login.username}" (${login.role}). Sign in with the new password.`)
} catch (error) {
  console.error(error instanceof Error ? error.message : 'The password could not be changed.')
  process.exitCode = 1
} finally {
  closeStaffDatabase()
}
