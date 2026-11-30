import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBackup } from './backup.js'

function makeDb(path: string, value: string) {
  mkdirSync(join(path, '..'), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE t (v TEXT)')
  db.prepare('INSERT INTO t VALUES (?)').run(value)
  db.close()
}
const read = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return (db.prepare('SELECT v FROM t').get() as { v: string }).v
  } finally {
    db.close()
  }
}

test('daily backup copies every branch database and new photos, once a day, and keeps 14 days', () => {
  const root = mkdtempSync(join(tmpdir(), 'restaurant-backup-'))
  try {
    const backups = join(root, 'backups')
    makeDb(join(root, 'orders.sqlite'), 'main orders')
    makeDb(join(root, 'staff.sqlite'), 'logins')
    makeDb(join(root, 'branches', 'pave-cafe', 'orders.sqlite'), 'pave orders')
    mkdirSync(join(root, 'store-uploads'), { recursive: true })
    writeFileSync(join(root, 'store-uploads', 'invoice-1.jpg'), 'photo')

    const day1 = runBackup(new Date('2026-12-01T03:00:00Z'), root, backups)
    assert.deepEqual([day1.databases, day1.photos, day1.failed.length, day1.skipped], [3, 1, 0, false])
    assert.equal(read(join(backups, '2026-12-01', 'orders.sqlite')), 'main orders')
    assert.equal(read(join(backups, '2026-12-01', 'branches', 'pave-cafe', 'orders.sqlite')), 'pave orders')
    assert.ok(existsSync(join(backups, 'uploads', 'store-uploads', 'invoice-1.jpg')))

    // The same day again does nothing; the backup folder itself is never backed up into itself.
    const again = runBackup(new Date('2026-12-01T09:00:00Z'), root, backups)
    assert.deepEqual([again.skipped, again.databases, again.photos], [true, 0, 0])
    assert.equal(existsSync(join(backups, '2026-12-01', 'backups')), false)

    // Fifteen more days: only the newest 14 daily copies stay.
    for (let day = 2; day <= 16; day++) runBackup(new Date(`2026-12-${String(day).padStart(2, '0')}T03:00:00Z`), root, backups)
    const kept = readdirSync(backups).filter(name => /^\d{4}-/.test(name)).sort()
    assert.equal(kept.length, 14)
    assert.equal(kept[0], '2026-12-03')
    assert.equal(kept.at(-1), '2026-12-16')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
