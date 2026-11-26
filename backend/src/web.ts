import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const dir = process.env.FRONTEND_DIST ? resolve(process.env.FRONTEND_DIST) : ''

/**
 * Folder holding the built frontend (frontend/dist) when this server serves the app itself, as on a host
 * where one service is both the website and the API. Empty in local development (Vite serves the app).
 */
export const webDir = dir && existsSync(join(dir, 'index.html')) ? dir : ''

/**
 * True when a request's Origin header names the very host it was sent to. Only meaningful while this
 * server serves the app (webDir): then the app's address is whatever address the host gave the service.
 */
export function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!webDir || !origin || !host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}
