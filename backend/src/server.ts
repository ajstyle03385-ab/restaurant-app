import { app } from './app.js'
import { closeAuthDatabase } from './auth.js'
import { closeStoreDatabase } from './store.js'
import { closeHrDatabase } from './hr.js'
import { attachSocketServer, closeSocketServer } from './realtime.js'
import { z } from 'zod'

const env = z.object({ PORT: z.coerce.number().int().min(1).max(65535).default(3001), HOST: z.string().default('127.0.0.1') }).parse(process.env)
const server = app.listen(env.PORT, env.HOST, () => console.log('Restaurant API & Realtime Hub: http://' + env.HOST + ':' + env.PORT))
attachSocketServer(server)

let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  const deadline = setTimeout(() => process.exit(1), 30000)
  deadline.unref()
  void closeSocketServer().finally(() => {
    server.close(async (error) => {
      try {
        closeStoreDatabase()
        closeHrDatabase()
        await closeAuthDatabase()
        process.exitCode = error ? 1 : 0
      } catch {
        console.error('Failed to close PostgreSQL pool')
        process.exitCode = 1
      } finally {
        clearTimeout(deadline)
      }
    })
  })
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown)
