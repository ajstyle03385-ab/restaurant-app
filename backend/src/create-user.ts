import { hash } from 'bcryptjs'
import { z } from 'zod'
import { closeStaffDatabase, staffDatabase } from './staff-store.js'
import { ROLES, StaffError, createLogin, passwordProblem } from './staff-service.js'

/**
 * Creates a staff login from the command line: used once on a new install for the first owner account
 * (every other login is then made in Admin → Staff Logins). It never overwrites an existing login.
 */
const schema = z.object({
  STAFF_USERNAME: z.string().trim().min(1).max(80),
  STAFF_NAME: z.string().trim().min(1).max(120),
  STAFF_PASSWORD: z.string().min(12).refine(value => Buffer.byteLength(value) <= 72),
  STAFF_ROLE: z.enum(ROLES),
})
try {
  const result = schema.safeParse(process.env)
  if (!result.success) throw new StaffError(400, 'Set STAFF_USERNAME, STAFF_NAME, STAFF_PASSWORD (12–72 characters) and STAFF_ROLE in your environment.')
  const data = result.data
  const problem = passwordProblem(data.STAFF_ROLE, data.STAFF_PASSWORD)
  if (problem) throw new StaffError(400, problem)
  createLogin(
    staffDatabase(),
    { id: 'server', name: 'Server setup', role: 'owner' },
    { username: data.STAFF_USERNAME, name: data.STAFF_NAME, role: data.STAFF_ROLE },
    await hash(data.STAFF_PASSWORD, 12),
    { allowOwner: true }
  )
  console.log('Staff account created.')
} catch (error) {
  console.error(error instanceof StaffError ? error.message : 'Account creation failed. Check the STAFF_* environment values and that the data folder can be written.')
  process.exitCode = 1
} finally {
  closeStaffDatabase()
}
