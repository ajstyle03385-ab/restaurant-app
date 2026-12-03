import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { dataFile } from './data-home.js'
import session from 'express-session'
import { migrateStaff } from './staff-service.js'
import { migrateBranches } from './branches.js'

let db: DatabaseSync | undefined

/** Staff logins live next to the other restaurant data, so one folder holds everything to back up. */
export function staffDatabase() {
  if (!db) {
    const path = dataFile('STAFF_DATABASE_PATH', 'staff.sqlite')
    mkdirSync(dirname(path), { recursive: true })
    db = new DatabaseSync(path)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
    migrateStaff(db)
    migrateBranches(db)
  }
  return db
}

export function closeStaffDatabase() {
  db?.close()
  db = undefined
}

const EIGHT_HOURS = 8 * 60 * 60 * 1000

/**
 * Keeps signed-in sessions in the staff database, for installs without PostgreSQL.
 * Staff stay signed in when the server restarts; expired sessions are cleared as new ones are saved.
 */
export class SqliteSessionStore extends session.Store {
  constructor(private readonly store: DatabaseSync) {
    super()
    store.exec('CREATE TABLE IF NOT EXISTS staff_sessions (sid TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL)')
  }

  private expiry(data: session.SessionData) {
    const expires = data.cookie?.expires
    return expires ? new Date(expires).getTime() : Date.now() + EIGHT_HOURS
  }

  get(sid: string, callback: (error: unknown, data?: session.SessionData | null) => void) {
    try {
      const row = this.store.prepare('SELECT data, expires FROM staff_sessions WHERE sid = ?').get(sid) as { data: string; expires: number } | undefined
      if (!row || Number(row.expires) <= Date.now()) {
        if (row) this.store.prepare('DELETE FROM staff_sessions WHERE sid = ?').run(sid)
        callback(null, null)
        return
      }
      callback(null, JSON.parse(String(row.data)))
    } catch (error) {
      callback(error)
    }
  }

  set(sid: string, data: session.SessionData, callback?: (error?: unknown) => void) {
    try {
      this.store.prepare('DELETE FROM staff_sessions WHERE expires <= ?').run(Date.now())
      this.store
        .prepare('INSERT INTO staff_sessions (sid, data, expires) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires = excluded.expires')
        .run(sid, JSON.stringify(data), this.expiry(data))
      callback?.()
    } catch (error) {
      callback?.(error)
    }
  }

  touch(sid: string, data: session.SessionData, callback?: () => void) {
    try {
      this.store.prepare('UPDATE staff_sessions SET expires = ? WHERE sid = ?').run(this.expiry(data), sid)
    } catch {
      // A failed touch only means the session keeps its earlier expiry.
    }
    callback?.()
  }

  destroy(sid: string, callback?: (error?: unknown) => void) {
    try {
      this.store.prepare('DELETE FROM staff_sessions WHERE sid = ?').run(sid)
      callback?.()
    } catch (error) {
      callback?.(error)
    }
  }
}
