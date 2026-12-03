import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Where the restaurant's data lives on disk: orders, staff logins, HR, store, uploads and backups.
 *
 * Order of choice:
 *  1. A path given for one file (ORDER_DATABASE_PATH, STAFF_DATABASE_PATH…) is used as given.
 *  2. DATA_DIR names one folder for everything.
 *  3. On a host that replaces the program's folder at every update (Hostinger web apps build into
 *     <site>/hbuilds/versions/<id>/ and delete old versions), data kept beside the program would be lost with
 *     each new version. There the data goes to <site>/restaurant-data, outside the replaced folder and outside
 *     the public web folder.
 *  4. Otherwise "data" in the folder the server was started from, as it always was.
 */
const here = dirname(fileURLToPath(import.meta.url))

/** The site folder when this program sits in a folder the host replaces on every update, else ''. */
export function replacedOnUpdate(programDir: string = here): string {
  const parts = resolve(programDir).split(sep)
  const at = parts.indexOf('hbuilds')
  return at > 0 ? parts.slice(0, at).join(sep) || sep : ''
}

export function dataHome(env: NodeJS.ProcessEnv = process.env, programDir: string = here): string {
  if (env.DATA_DIR?.trim()) return resolve(env.DATA_DIR.trim())
  const site = replacedOnUpdate(programDir)
  return site ? join(site, 'restaurant-data') : resolve('data')
}

/** The path of one data file or folder: its own setting when given, otherwise inside the data home. */
export function dataFile(envKey: string, fileName: string, env: NodeJS.ProcessEnv = process.env, programDir: string = here): string {
  const own = env[envKey]?.trim()
  return own ? resolve(own) : join(dataHome(env, programDir), fileName)
}
