import { hash } from 'bcryptjs'
import { staffDatabase } from './staff-store.js'
import { StaffError, createLogin, listLogins, passwordProblem } from './staff-service.js'

/**
 * Creates the first owner account where nobody can run `npm run staff:create`:
 * - the Windows desktop app (desktop/main.js) asks for it in a setup window;
 * - a hosted install (server.ts) takes it from STAFF_USERNAME / STAFF_NAME / STAFF_PASSWORD on first start.
 */
export function ownerExists(): boolean {
  return listLogins(staffDatabase()).some(login => login.role === 'owner')
}

/** Creates the first owner. Returns null on success, or a message to show the person. */
export async function createFirstOwner(input: { username: string; name: string; password: string }): Promise<string | null> {
  if (ownerExists()) return 'An owner account already exists. Sign in with it instead.'
  const problem = passwordProblem('owner', input.password)
  if (problem) return problem
  try {
    createLogin(
      staffDatabase(),
      { id: 'server', name: 'First-run setup', role: 'owner' },
      { username: input.username, name: input.name, role: 'owner' },
      await hash(input.password, 12),
      { allowOwner: true }
    )
    return null
  } catch (error) {
    return error instanceof StaffError ? error.message : 'The account could not be created. Check that the data folder can be written.'
  }
}
