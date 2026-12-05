import express from 'express'
import { join, sep } from 'node:path'
import { frontendOrigins } from './origins.js'
import { authRouter } from './auth.js'
import { iclockRouter } from './hr.js'
import { webDir } from './web.js'
import { publicFormsRouter } from './public-forms.js'
import cors from 'cors'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'

export const app = express()
app.disable('x-powered-by')
// Hosts (Railway, Render, a VPS behind nginx) end HTTPS at their own proxy and pass the request on as plain
// HTTP. TRUST_PROXY = how many such proxies sit in front, so secure cookies and rate limits see the real visitor.
const proxies = Number(process.env.TRUST_PROXY || 0)
if (Number.isInteger(proxies) && proxies > 0) app.set('trust proxy', proxies)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        // Menu photos are previewed from the picked file (blob:) before they are saved.
        'img-src': ["'self'", 'data:', 'blob:'],
        // Only force HTTPS where the site really runs on HTTPS.
        'upgrade-insecure-requests': process.env.NODE_ENV === 'production' ? [] : null,
      },
    },
  })
)
// The restaurant's public website sends Book a Table and Become a Member here. It sits before the staff CORS
// and login rules because it keeps its own: website address only, a few forms per visitor, write-only.
app.use('/api/public', publicFormsRouter())
app.use(cors({ origin: frontendOrigins }))
// Attendance devices (ZKTeco ADMS) post plain text here; they can not log in, so only approved serial numbers count.
app.use('/iclock', rateLimit({ windowMs: 60000, limit: 1200, standardHeaders: 'draft-8', legacyHeaders: false }))
app.use('/iclock', iclockRouter)
app.use(express.json({ limit: '6mb' }))
app.use('/api', rateLimit({ windowMs: 60000, limit: 5000, standardHeaders: 'draft-8', legacyHeaders: false }))
app.get('/api/health', (_req, res) => { res.json({ status: 'ok', service: 'restaurant-api' }) })
app.use('/api/auth', authRouter)
if (webDir) {
  // One service is both the website and the API: built files first, then the app shell for every screen
  // address (/login, /waiter, /kitchen…) so a refresh or a shared link opens the right screen.
  app.use(
    express.static(webDir, {
      index: false,
      setHeaders(res, file) {
        // Vite puts a content hash in every file name under /assets, so those never change.
        if (file.includes(sep + 'assets' + sep)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      },
    })
  )
  app.get(/^\/(?!api\/|socket\.io\/|iclock\/|assets\/)/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(join(webDir, 'index.html'))
  })
}
app.use((_req, res) => { res.status(404).json({ error: 'Route not found' }) })
app.use((error: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = error.status && error.status >= 400 && error.status < 500 ? error.status : 500
  res.status(status).json({ error: status === 500 ? 'Internal server error' : 'Invalid request' })
})
