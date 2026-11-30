// Runs the BUILT app on this PC as a real (non-demo) install, for looking at the client version:
//
//   npm --prefix frontend run build
//   npm --prefix backend run build
//   node scripts/preview-client.mjs            →  http://127.0.0.1:3002
//
// Its data lives in backend/data-preview (ignored by git). The first owner account is made from
// PREVIEW_OWNER_USERNAME / PREVIEW_OWNER_PASSWORD on the very first start only.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const data = join(root, 'backend', 'data-preview')
const port = process.env.PREVIEW_PORT || '3002'
mkdirSync(data, { recursive: true })

// The cookie-signing secret is kept with the data, so sign-ins survive a restart of the preview.
const secretFile = join(data, 'preview-secret.txt')
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'))

for (const key of ['DATABASE_URL', 'LOCAL_DEMO_AUTH', 'HOSTED_DEMO', 'DEMO_PASSWORD_HASH', 'NODE_ENV']) delete process.env[key]
Object.assign(process.env, {
  HOST: '127.0.0.1',
  PORT: port,
  FRONTEND_ORIGIN: 'http://127.0.0.1:' + port,
  FRONTEND_DIST: join(root, 'frontend', 'dist'),
  SESSION_SECRET: readFileSync(secretFile, 'utf8').trim(),
  ORDER_DATABASE_PATH: join(data, 'orders.sqlite'),
  STAFF_DATABASE_PATH: join(data, 'staff.sqlite'),
  HR_DATABASE_PATH: join(data, 'hr.sqlite'),
  STORE_DATABASE_PATH: join(data, 'store.sqlite'),
  STORE_UPLOAD_PATH: join(data, 'store-uploads'),
})
if (process.env.PREVIEW_OWNER_PASSWORD) {
  Object.assign(process.env, {
    STAFF_USERNAME: process.env.PREVIEW_OWNER_USERNAME || 'testowner',
    STAFF_NAME: 'Test Owner',
    STAFF_PASSWORD: process.env.PREVIEW_OWNER_PASSWORD,
  })
}
await import(pathToFileURL(join(root, 'backend', 'dist', 'server.js')).href)
