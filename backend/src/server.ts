import { app } from './app.js'
import { closeAuthDatabase, currentUser, sessionMiddleware, type User } from './auth.js'
import { MAIN_BRANCH } from './branches.js'
import { closeOrderDatabases } from './order-store.js'
import { closeStoreDatabase } from './store.js'
import { closeHrDatabase } from './hr.js'
import { attachSocketServer, closeSocketServer } from './realtime.js'
import { createFirstOwner, ownerExists } from './first-owner.js'
import { dataRoot, startBackups, stopBackups } from './backup.js'
import { z } from 'zod'

const env = z.object({ PORT: z.coerce.number().int().min(1).max(65535).default(3001), HOST: z.string().default('127.0.0.1') }).parse(process.env)

// A host such as Render or Railway has no command line for `npm run staff:create`, so the first owner is made
// from STAFF_USERNAME / STAFF_NAME / STAFF_PASSWORD on the first start. It never changes an existing owner,
// so the variables do nothing afterwards and STAFF_PASSWORD should then be removed from the host's settings.
const firstOwner = z
  .object({ STAFF_USERNAME: z.string().trim().min(1), STAFF_NAME: z.string().trim().min(1), STAFF_PASSWORD: z.string().min(1) })
  .safeParse(process.env)
if (firstOwner.success && !process.env.DATABASE_URL && process.env.HOSTED_DEMO !== 'true') {
  try {
    if (!ownerExists()) {
      const problem = await createFirstOwner({
        username: firstOwner.data.STAFF_USERNAME,
        name: firstOwner.data.STAFF_NAME,
        password: firstOwner.data.STAFF_PASSWORD,
      })
      console.log(problem ? 'First owner account NOT created: ' + problem : 'First owner account created. Remove STAFF_PASSWORD from the host settings now.')
    }
  } catch {
    console.error('First owner account could not be checked. Is the data folder writable?')
  }
}
// Said at every start so whoever installs it can see the data is outside any folder an update replaces.
console.log('Restaurant data is kept in: ' + dataRoot())
const server = app.listen(env.PORT, env.HOST, () => console.log('Restaurant API & Realtime Hub: http://' + env.HOST + ':' + env.PORT))
attachSocketServer(server, {
  session: (req, res, next) => (sessionMiddleware ? sessionMiddleware(req as never, res as never, next) : next()),
  branchOf(req) {
    const user = (req as { session?: { user?: User } }).session?.user
    if (!user) return undefined
    const now = currentUser(user)
    return 'refused' in now ? undefined : now.user.branch || MAIN_BRANCH
  },
})
// A copy of every database once a day, kept for two weeks (see backup.ts).
startBackups()

let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  stopBackups()
  const deadline = setTimeout(() => process.exit(1), 30000)
  deadline.unref()
  void closeSocketServer().finally(() => {
    server.close(async (error) => {
      try {
        closeStoreDatabase()
        closeOrderDatabases()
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
