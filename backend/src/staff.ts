import { Router, type Response } from 'express'
import { hash } from 'bcryptjs'
import { staffDatabase } from './staff-store.js'
import { employeeBrief } from './hr.js'
import { MAIN_BRANCH, getBranch } from './branches.js'
import {
  MANAGED_ROLES,
  StaffError,
  checkNewLogin,
  createLogin,
  listLogins,
  passwordProblem,
  roleForPassword,
  setPassword,
  updateLogin,
  type Actor,
} from './staff-service.js'

/** Admin → Staff Logins (/api/auth/staff-logins…): the owner creates, blocks and resets staff logins. */
export const staffRouter = Router()

function fail(res: Response, error: unknown) {
  if (error instanceof StaffError) {
    res.status(error.status).json({ error: error.message })
    return
  }
  console.error('Staff login request failed', error)
  res.status(503).json({ error: 'Staff logins are unavailable. Try again shortly.' })
}

staffRouter.use('/staff-logins', (req, res, next) => {
  const actor = req.session?.user
  if (!actor) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  if (actor.role !== 'owner') {
    res.status(403).json({ error: 'Only the owner manages staff logins.' })
    return
  }
  res.setHeader('Cache-Control', 'no-store')
  next()
})

staffRouter.get('/staff-logins', (_req, res) => {
  try {
    res.json({ logins: listLogins(staffDatabase()), roles: MANAGED_ROLES })
  } catch (error) {
    fail(res, error)
  }
})

staffRouter.post('/staff-logins', async (req, res) => {
  try {
    const actor = req.session.user as Actor
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
    // A new login works in the restaurant the owner is looking at, unless another one is named.
    const branch = typeof body.branch === 'string' && body.branch ? body.branch : req.session.user?.branch || MAIN_BRANCH
    if (!getBranch(staffDatabase(), branch)?.active) throw new StaffError(400, 'Choose an open branch for this login.')
    const input: Record<string, unknown> = { ...body, branch }
    // A login made for an employee takes that person's name from the employee list.
    if (typeof input.employeeId === 'string' && input.employeeId.trim()) {
      const employee = employeeBrief(input.employeeId.trim(), branch)
      if (!employee) throw new StaffError(404, 'Employee not found.')
      if (!employee.active) throw new StaffError(409, `${employee.name} is marked as left. Only current employees can get a login.`)
      input.name = employee.name
    }
    const data = checkNewLogin(staffDatabase(), actor, input)
    const problem = passwordProblem(data.role, body.password)
    if (problem) throw new StaffError(400, problem)
    const passwordHash = await hash(String(body.password), 12)
    res.json({ login: createLogin(staffDatabase(), actor, input, passwordHash) })
  } catch (error) {
    fail(res, error)
  }
})

staffRouter.post('/staff-logins/:id/password', async (req, res) => {
  try {
    const actor = req.session.user as Actor
    const id = String(req.params.id)
    const password = (req.body as { password?: unknown } | undefined)?.password
    const problem = passwordProblem(roleForPassword(staffDatabase(), actor, id), password)
    if (problem) throw new StaffError(400, problem)
    const login = setPassword(staffDatabase(), actor, id, await hash(String(password), 12))
    res.json({ login })
  } catch (error) {
    fail(res, error)
  }
})

staffRouter.post('/staff-logins/:id', (req, res) => {
  try {
    const actor = req.session.user as Actor
    const id = String(req.params.id)
    if (id === actor.id) throw new StaffError(400, 'You can not change your own login here.')
    const move = (req.body as { branch?: unknown } | undefined)?.branch
    if (move !== undefined && !(typeof move === 'string' && getBranch(staffDatabase(), move)?.active)) throw new StaffError(400, 'Choose an open branch for this login.')
    res.json({ login: updateLogin(staffDatabase(), actor, id, req.body) })
  } catch (error) {
    fail(res, error)
  }
})
