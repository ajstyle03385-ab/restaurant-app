import { DatabaseSync } from 'node:sqlite'
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { dataFile } from './data-home.js'

/**
 * Automatic backups. Once a day (and at every start, if today's is missing) every database of every branch
 * is copied into <data>/backups/<date>/, and invoice photos are mirrored into <data>/backups/uploads/.
 * The last KEEP_DAYS daily copies are kept.
 *
 * The copies are taken with SQLite's own "VACUUM INTO", so each one is a complete, consistent database even
 * while the restaurant is taking orders.
 *
 * This protects against a damaged file, a mistake or a bad update. It does NOT protect against losing the
 * whole server or disk: for that, copy the backups folder somewhere else (see DEPLOY.md).
 */
const KEEP_DAYS = 14

/** The folder holding all restaurant data: where the first branch's orders database lives. */
export const dataRoot = () => dirname(dataFile('ORDER_DATABASE_PATH', 'orders.sqlite'))
export const backupRoot = () => resolve(process.env.BACKUP_PATH || join(dataRoot(), 'backups'))

const stamp = (date: Date) => date.toISOString().slice(0, 10)

function databasesUnder(folder: string, skip: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (path === skip) continue
    if (entry.isDirectory()) found.push(...databasesUnder(path, skip))
    else if (entry.name.endsWith('.sqlite')) found.push(path)
  }
  return found
}

function mirrorNewFiles(from: string, to: string) {
  if (!existsSync(from)) return 0
  let copied = 0
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name)
    const target = join(to, entry.name)
    if (entry.isDirectory()) copied += mirrorNewFiles(source, target)
    else if (!existsSync(target)) {
      cpSync(source, target)
      copied++
    }
  }
  return copied
}

/**
 * Takes today's backup unless it already exists. Returns what was done; never throws for one bad file,
 * so a problem with one database does not stop the others from being saved.
 */
export function runBackup(now = new Date(), root = dataRoot(), target = backupRoot()) {
  const result = { folder: join(target, stamp(now)), databases: 0, photos: 0, failed: [] as string[], skipped: false, removed: [] as string[] }
  if (!existsSync(root)) return { ...result, skipped: true }
  // Written under a temporary name first and moved into place in one step, so a half-finished backup is never
  // mistaken for a good one. A database that could not be copied (busy, damaged) is tried again at the next
  // check the same day: only the ones missing from today's folder are copied.
  const working = result.folder + '.partial'
  rmSync(working, { recursive: true, force: true })
  const copied: string[] = []
  for (const source of databasesUnder(root, target)) {
    const name = relative(root, source)
    if (existsSync(join(result.folder, name))) continue
    const destination = join(working, name)
    mkdirSync(dirname(destination), { recursive: true })
    try {
      const db = new DatabaseSync(source, { readOnly: true })
      try {
        db.prepare('VACUUM INTO ?').run(destination)
        copied.push(name)
      } finally {
        db.close()
      }
    } catch (error) {
      rmSync(destination, { force: true })
      result.failed.push(name + ': ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  if (copied.length && !existsSync(result.folder)) {
    renameSync(working, result.folder)
  } else {
    for (const name of copied) {
      mkdirSync(dirname(join(result.folder, name)), { recursive: true })
      renameSync(join(working, name), join(result.folder, name))
    }
  }
  rmSync(working, { recursive: true, force: true })
  result.databases = copied.length
  result.skipped = !copied.length && !result.failed.length

  // Invoice photos and employee documents never change once saved, so they are copied once, not every day.
  for (const folder of uploadFolders(root, target)) result.photos += mirrorNewFiles(folder, join(target, 'uploads', relative(root, folder)))

  // Drop daily copies beyond the last KEEP_DAYS.
  const days = existsSync(target)
    ? readdirSync(target)
        .filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name) && statSync(join(target, name)).isDirectory())
        .sort()
    : []
  for (const old of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) {
    rmSync(join(target, old), { recursive: true, force: true })
    result.removed.push(old)
  }
  return result
}

function uploadFolders(root: string, skip: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (!entry.isDirectory() || path === skip) continue
    if (entry.name === 'store-uploads' || entry.name === 'hr-documents') found.push(path)
    else found.push(...uploadFolders(path, skip))
  }
  return found
}

let timer: NodeJS.Timeout | undefined

/** Backs up now and then every 6 hours checks whether a new day needs its copy. BACKUPS=off turns it off. */
export function startBackups() {
  if (process.env.BACKUPS === 'off') return
  const run = () => {
    try {
      const done = runBackup()
      if (done.databases) console.log(`Backup saved: ${done.databases} databases in ${done.folder}`)
      if (done.failed.length) console.error(`BACKUP INCOMPLETE, will try again: ${done.failed.join('; ')}`)
    } catch (error) {
      console.error('Backup failed', error)
    }
  }
  // A minute after start, so the databases exist and start-up is never slowed down.
  setTimeout(run, 60_000).unref()
  timer = setInterval(run, 6 * 60 * 60 * 1000)
  timer.unref()
}

export function stopBackups() {
  if (timer) clearInterval(timer)
  timer = undefined
}
