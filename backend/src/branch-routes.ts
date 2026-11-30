import { Router, type Response } from 'express'
import { staffDatabase } from './staff-store.js'
import { BranchError, MAIN_BRANCH, createBranch, getBranch, listBranches, updateBranch } from './branches.js'
import { branchFigures, branchProfile } from './orders.js'

/**
 * Admin → Branches (/api/auth/branches…): the owner adds restaurants, renames or closes them, and reads
 * every branch's figures side by side.
 */
export const branchRouter = Router()

function fail(res: Response, error: unknown) {
  if (error instanceof BranchError) {
    res.status(error.status).json({ error: error.message })
    return
  }
  console.error('Branch request failed', error)
  res.status(503).json({ error: 'Branches are unavailable. Try again shortly.' })
}

branchRouter.use('/branches', (req, res, next) => {
  if (!req.session?.user) {
    res.status(401).json({ error: 'Please sign in.' })
    return
  }
  res.setHeader('Cache-Control', 'no-store')
  next()
})

/** Owner: every branch, open or closed. Everyone else: only the one they work in. */
branchRouter.get('/branches', (req, res) => {
  try {
    const user = req.session.user!
    const all = listBranches(staffDatabase())
    res.json({ branches: user.role === 'owner' ? all : all.filter(branch => branch.id === (user.branch || MAIN_BRANCH)) })
  } catch (error) {
    fail(res, error)
  }
})

branchRouter.post('/branches', (req, res) => {
  try {
    res.status(201).json({ branch: createBranch(staffDatabase(), req.session.user!, req.body) })
  } catch (error) {
    fail(res, error)
  }
})

/** Local midnight `daysBack` days ago in a restaurant's time zone, as a UTC timestamp. */
function dayStart(timeZone: string, daysBack: number): string {
  const now = new Date()
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  }
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value || 0)
  const intoDay = ((part('hour') * 60 + part('minute')) * 60 + part('second')) * 1000 + now.getMilliseconds()
  return new Date(now.getTime() - intoDay - daysBack * 86_400_000).toISOString()
}

const PERIODS: Record<string, number> = { today: 0, '7d': 6, '30d': 29 }

/**
 * Head-office view: each open branch's sales, refunds, cancelled orders, open orders and cash drawer for
 * today, the last 7 days or the last 30 days, plus the company total. Owner only.
 */
branchRouter.get('/branches/summary', (req, res) => {
  try {
    if (req.session.user!.role !== 'owner') throw new BranchError(403, 'Only the owner sees all branches together.')
    const period = typeof req.query.period === 'string' && req.query.period in PERIODS ? req.query.period : 'today'
    const rows = listBranches(staffDatabase())
      .filter(branch => branch.active)
      .map(branch => {
        const profile = branchProfile(branch.id)
        const figures = branchFigures(branch.id, dayStart(profile.timeZone, PERIODS[period]))
        const sales = figures.salesCents.Cash + figures.salesCents.Card + figures.salesCents.Online
        const refunds = figures.refundsCents.Cash + figures.refundsCents.Card + figures.refundsCents.Online
        return { id: branch.id, name: branch.name, logo: profile.logo, ...figures, totalSalesCents: sales, totalRefundsCents: refunds, netSalesCents: sales - refunds }
      })
    const add = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((sum, row) => sum + pick(row), 0)
    res.json({
      period,
      branches: rows,
      total: {
        orders: add(row => row.orders),
        totalSalesCents: add(row => row.totalSalesCents),
        totalRefundsCents: add(row => row.totalRefundsCents),
        netSalesCents: add(row => row.netSalesCents),
        cancelledOrders: add(row => row.cancelledOrders),
        cancelledValueCents: add(row => row.cancelledValueCents),
        openOrders: add(row => row.openOrders),
        cashInHandCents: add(row => row.cashInHandCents),
      },
    })
  } catch (error) {
    fail(res, error)
  }
})

branchRouter.post('/branches/:id', (req, res) => {
  try {
    const id = String(req.params.id)
    const branch = updateBranch(staffDatabase(), req.session.user!, id, req.body)
    // Closing the branch the owner is standing in moves them back to the first one on the next request.
    res.json({ branch, current: getBranch(staffDatabase(), req.session.user!.branch || MAIN_BRANCH) })
  } catch (error) {
    fail(res, error)
  }
})
