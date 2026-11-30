/** Shared by Admin → Staff Logins (people) and Admin → Kitchen Screens (KDS tablets). */
export type Role = 'owner' | 'manager' | 'cashier' | 'waiter' | 'kitchen' | 'store'
export type Login = {
  id: string
  username: string
  name: string
  role: Role
  /** Id of the restaurant (branch) this login works in. */
  branch: string
  active: boolean
  /** Employee this login belongs to; empty for a kitchen screen or someone not in the employee list. */
  employeeId: string
  /** A kitchen display (tablet on the wall), not a person. */
  screen: boolean
  createdAt: string
  createdBy: string
  lastLoginAt: string
}

/** Managers and owners can see money and settings, so they need longer passwords. */
export const minPasswordLength = (role: string) => (role === 'manager' || role === 'owner' ? 12 : 8)

export const when = (iso: string) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never')

/** "Ali Raza" → "ali.raza": a first idea for the username, which the owner can change. */
export const suggestUsername = (name: string) =>
  name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+/, '')
    .slice(0, 40)

/** A random password without look-alike characters (no 0/O, 1/l/I), easy to read out to staff. */
export function suggestPassword(role: string) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const picks = crypto.getRandomValues(new Uint32Array(minPasswordLength(role) + 2))
  return [...picks].map(value => alphabet[value % alphabet.length]).join('')
}
