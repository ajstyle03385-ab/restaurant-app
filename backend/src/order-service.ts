import { z } from 'zod'
import { MAIN_STATION, actorStations, stationConfigs, stationResolver, type StationConfig } from './stations.js'
import { brandConfigs, brandResolver, brandShares, type BrandShare } from './brands.js'

export const orderLineInput = z.object({
  id: z.number().int(),
  name: z.string().min(1).max(150),
  price: z.number().nonnegative().max(100000).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 0.000001),
  qty: z.number().int().min(1).max(999),
  modifier: z.string().max(120).optional(),
  priority: z.boolean().optional(),
})

export const orderInput = z.object({
  id: z.string().uuid(),
  mode: z.enum(['Dine-in', 'Takeaway']),
  table: z.string().max(40),
  note: z.string().max(250),
  lines: z.array(orderLineInput).min(1).max(100),
  priority: z.enum(['Normal', 'Rush', 'VIP']).optional(),
  guests: z.number().int().min(1).max(50).optional(),
  /** Name of the tablet or PC the order was sent from, as set on that device. */
  device: z.string().trim().max(40).optional(),
  customerId: z.string().max(40).optional(),
  customerName: z.string().max(100).optional(),
  customerPhone: z.string().max(40).optional(),
  membershipTier: z.enum(['Regular', 'Silver', 'Gold', 'VIP Platinum']).optional(),
  membershipDiscount: z.number().min(0).max(50).optional(),
})

/** One kitchen station's part of an order (its dishes are the lines carrying this station's id). */
export type StationTicket = {
  name: string
  status: 'New' | 'Preparing' | 'Ready'
  /** Waiter serves these as soon as they are ready (drinks) instead of waiting for the whole order. */
  serveNow?: boolean
  preparingAt?: string
  readyAt?: string
  /** Waiter collected this station's dishes before the rest of the order was ready. */
  pickedUpAt?: string
}

/** What a status change did, so the route can tell the right people. */
export type StationChange = { station: string; name: string; status: 'Preparing' | 'Ready' | 'PickedUp'; serveNow: boolean }

export type OrderLine = z.infer<typeof orderLineInput> & {
  /** Kitchen station, stamped by the server when the dish is ordered; later menu changes do not move it. */
  station?: string
  /** The restaurant this dish belongs to, when several share the place (brands.ts). Stamped by the server. */
  brand?: string
}

export type Order = Omit<z.infer<typeof orderInput>, 'lines'> & {
  lines: OrderLine[]
  /** Progress per kitchen station. `status` below is worked out from these. Older orders have none. */
  stations?: Record<string, StationTicket>
  created: string
  total: number
  status: 'New' | 'Preparing' | 'Ready' | 'Completed'
  waiterId: string
  waiterName: string
  /** Role of the person who sent the order (waiter, cashier, manager, owner). */
  waiterRole?: string
  preparingAt?: string
  readyAt?: string
  servedAt?: string
  paidAt?: string
  billRequested?: boolean
  billRequestedAt?: string
  /** When the counter last printed this table's bill. Until it is paid, the bill is out with the waiter. */
  billPrintedAt?: string
  readyItems?: number[]
  /**
   * Dishes the kitchen rang the bell for ("come and take this now"), by line id → when it was last rung.
   * Ringing again updates the time, so the waiter is alerted again.
   */
  calls?: Record<string, string>
}

/** A cancelled order: taken out of the live orders (and so out of sales and reports) and kept here for the record. */
export type CancelledOrder = {
  order: Order
  reason: string
  cancelledAt: string
  by: string
  byRole: string
  /** How far the kitchen had got when it was cancelled. */
  stage: Order['status']
}

export type Payment = {
  id: string
  orderId: string
  method: 'Cash' | 'Card' | 'Online'
  subtotalCents?: number
  discountCents?: number
  taxCents?: number
  /** Each tax on the bill (GST, service charge, card fee…), as calculated by the server. */
  taxLines?: TaxLine[]
  amountCents: number
  tenderedCents: number
  changeCents: number
  reference: string
  created: string
  /** How the bill divides between the restaurants sharing the place; missing for a single restaurant. */
  brands?: BrandShare[]
  /** 'demo' on records made by the earlier demo build. */
  source: 'demo' | 'counter'
  order: Order
  cashier: string
}

export type TaxLine = { name: string; kind: 'percent' | 'fixed'; value: number; cents: number }

export const taxInput = z.object({
  name: z.string().trim().min(1, 'Give the tax a name').max(40),
  kind: z.enum(['percent', 'fixed']),
  value: z.number().finite().positive('Tax must be more than 0'),
})

/**
 * Taxes are worked out on the amount after discount. Percent taxes use that base; fixed taxes add an amount.
 * Rounded per line, so the receipt lines always add up to the total.
 */
export function calculateTaxes(taxableCents: number, taxes: z.infer<typeof taxInput>[]): TaxLine[] {
  return taxes.map(tax => {
    if (tax.kind === 'percent' && tax.value > 100) throw new ServiceError(400, `${tax.name}: a percentage can not be over 100%.`)
    if (tax.kind === 'fixed' && tax.value > 1_000_000) throw new ServiceError(400, `${tax.name}: amount is too large.`)
    const cents = tax.kind === 'percent' ? Math.round((taxableCents * tax.value) / 100) : Math.round(tax.value * 100)
    return { name: tax.name, kind: tax.kind, value: Math.round(tax.value * 100) / 100, cents }
  })
}

export type State = {
  orders: Order[]
  payments: Payment[]
  /** Cancelled orders, newest first. They are no longer in `orders`. */
  cancelled?: CancelledOrder[]
  workspace?: Record<string, unknown>
  /** Live "86 board": dishes the kitchen/store marked as running low or finished. Missing = available. */
  availability?: Record<string, Availability>
  /** Refunds given on the payments above. A payment is never changed; a refund is a record of its own. */
  refunds?: Refund[]
}

/** Money given back on a paid bill. Several part refunds are allowed up to the amount that was paid. */
export type Refund = {
  id: string
  paymentId: string
  orderId: string
  /** The restaurant whose sale is being given back, on a bill shared by several. */
  brand?: string
  method: Payment['method']
  amountCents: number
  reason: string
  by: string
  byRole: string
  created: string
}

/**
 * Cash put into or taken out of the drawer by hand (opening float, bank deposit, paying a supplier…).
 * Every movement is kept with who, when and why, so the drawer can always be explained.
 */
export type CashMovement = {
  id: string
  type: 'remove' | 'add'
  amountCents: number
  reason: string
  note: string
  by: string
  byRole: string
  at: string
}

/** One cashier shift, closed by counting the drawer. Totals cover everything since the previous close. */
export type Shift = {
  id: string
  openedAt: string
  closedAt: string
  closedBy: string
  closedByRole: string
  note: string
  orders: number
  /** Money taken, per method, before refunds. */
  salesCents: Record<Payment['method'], number>
  refundsCents: Record<Payment['method'], number>
  /** The same money per restaurant, when several share the place. One drawer, separate accounts. */
  brands?: { id: string; name: string; bills: number; salesCents: number; refundsCents: number; netCents: number }[]
  cashAddedCents: number
  cashRemovedCents: number
  cancelledOrders: number
  cancelledValueCents: number
  /** What the drawer should hold, what was counted, and counted − expected. */
  expectedCashCents: number
  countedCashCents: number
  differenceCents: number
}

export function parseMoney(value: unknown, message = 'Enter a valid amount.'): number {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new ServiceError(400, message)
  const [whole, fraction = ''] = text.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(cents) || cents > 10_000_000_000) throw new ServiceError(400, message)
  return cents
}

const cashInput = z.object({
  id: z.string().uuid(),
  type: z.enum(['remove', 'add']),
  amount: z.string(),
  reason: z.string().trim().min(2, 'Choose a reason.').max(80),
  note: z.string().trim().max(200).default(''),
})

/**
 * Owner or manager adds cash to the drawer or takes cash out. `inHandCents` is what the drawer holds now:
 * more than that can not be taken out. The movement is returned for the caller to store.
 */
export function cashMovement(body: unknown, actor: Actor, inHandCents: number): CashMovement {
  if (!['owner', 'manager'].includes(actor.role)) throw new ServiceError(403, 'Only the owner or a manager can add or remove cash.')
  const parsed = cashInput.safeParse(body)
  if (!parsed.success) throw new ServiceError(400, parsed.error.issues[0]?.message || 'Invalid cash entry.')
  const input = parsed.data
  const amountCents = parseMoney(input.amount)
  if (amountCents <= 0) throw new ServiceError(400, 'Enter a valid amount.')
  if (input.type === 'remove' && amountCents > inHandCents) {
    throw new ServiceError(409, `Only ${(Math.max(0, inHandCents) / 100).toFixed(2)} cash is in the drawer.`)
  }
  return { id: input.id, type: input.type, amountCents, reason: input.reason, note: input.note, by: actor.name, byRole: actor.role, at: new Date().toISOString() }
}

/**
 * Gives money back on a paid bill. Owner or manager only, with a reason. Part refunds add up to at most
 * what was paid. A cash refund needs that much cash in the drawer (`cashInHandCents`).
 */
export function refundPayment(state: State, orderId: string, body: unknown, actor: Actor, cashInHandCents: number): Refund {
  if (!['owner', 'manager'].includes(actor.role)) throw new ServiceError(403, 'Only the owner or a manager can refund a bill.')
  const parsed = z
    .object({ id: z.string().uuid(), amount: z.string(), reason: z.string().trim().min(3, 'Give a reason for the refund.').max(200), brand: z.string().max(60).optional() })
    .safeParse(body)
  if (!parsed.success) throw new ServiceError(400, parsed.error.issues[0]?.message || 'Invalid refund.')
  const payment = state.payments.find(p => p.orderId === orderId)
  if (!payment) throw new ServiceError(404, 'This order has no payment to refund.')
  state.refunds ??= []
  const existing = state.refunds.find(refund => refund.id === parsed.data.id)
  if (existing) return existing
  const amountCents = parseMoney(parsed.data.amount)
  if (amountCents <= 0) throw new ServiceError(400, 'Enter the amount to refund.')
  const already = state.refunds.filter(refund => refund.paymentId === payment.id).reduce((sum, refund) => sum + refund.amountCents, 0)
  const left = payment.amountCents - already
  if (amountCents > left) {
    throw new ServiceError(409, left <= 0 ? 'This bill is already fully refunded.' : `Only ${(left / 100).toFixed(2)} of this bill can still be refunded.`)
  }
  if (payment.method === 'Cash' && amountCents > cashInHandCents) {
    throw new ServiceError(409, `Only ${(Math.max(0, cashInHandCents) / 100).toFixed(2)} cash is in the drawer.`)
  }
  // A bill shared by several restaurants: the refund comes out of one restaurant's part of it.
  const shares = payment.brands || []
  let brand: string | undefined = shares.length === 1 ? shares[0].id : undefined
  if (shares.length > 1) {
    const part = shares.find(item => item.id === parsed.data.brand)
    if (!part) throw new ServiceError(400, 'Choose which restaurant this refund is for.')
    const given = state.refunds.filter(refund => refund.paymentId === payment.id && refund.brand === part.id).reduce((sum, refund) => sum + refund.amountCents, 0)
    if (amountCents > part.amountCents - given) {
      throw new ServiceError(409, `Only ${((part.amountCents - given) / 100).toFixed(2)} of ${part.name}'s part of this bill can still be refunded.`)
    }
    brand = part.id
  }
  const refund: Refund = {
    id: parsed.data.id,
    paymentId: payment.id,
    orderId,
    ...(brand ? { brand } : {}),
    method: payment.method,
    amountCents,
    reason: parsed.data.reason,
    by: actor.name,
    byRole: actor.role,
    created: new Date().toISOString(),
  }
  state.refunds.push(refund)
  return refund
}

export type Availability = {
  itemId: number
  name: string
  status: 'low' | 'out'
  /** For "low": portions still possible. Each order takes from it; at 0 the dish is marked out automatically. */
  portions?: number
  reason: string
  by: string
  byRole: string
  at: string
}

const availabilityInput = z.object({
  itemId: z.number().int(),
  name: z.string().trim().min(1).max(150),
  status: z.enum(['available', 'low', 'out']),
  portions: z.number().int().min(1).max(999).optional(),
  reason: z.string().trim().max(120).default(''),
})

/** Kitchen, store keeper, manager or owner marks a dish low / out / back in stock. */
export function setAvailability(state: State, body: unknown, actor: Actor) {
  allow(actor, ['kitchen', 'store'])
  const input = availabilityInput.parse(body)
  state.availability ??= {}
  const key = String(input.itemId)
  const previous = state.availability[key]
  if (input.status === 'available') {
    delete state.availability[key]
    return { entry: null, previous, name: input.name }
  }
  const entry: Availability = {
    itemId: input.itemId,
    name: input.name,
    status: input.status,
    portions: input.status === 'low' ? input.portions : undefined,
    reason: input.reason,
    by: actor.name,
    byRole: actor.role,
    at: new Date().toISOString(),
  }
  state.availability[key] = entry
  return { entry, previous, name: input.name }
}

/**
 * Server-side guard used by new orders and added items: a dish marked out can not be ordered from any device,
 * and limited portions are counted down. Returns dishes that just ran out so every station can be told.
 */
export function reserveAvailability(state: State, lines: { id: number; name: string; qty: number }[]) {
  const board = state.availability
  if (!board) return [] as Availability[]
  const wanted = new Map<number, { name: string; qty: number }>()
  for (const line of lines) {
    const current = wanted.get(line.id)
    wanted.set(line.id, { name: line.name, qty: (current?.qty || 0) + line.qty })
  }
  for (const [id, want] of wanted) {
    const entry = board[String(id)]
    if (!entry) continue
    if (entry.status === 'out') {
      throw new ServiceError(409, `${want.name} is finished (marked out by ${entry.by}${entry.reason ? ': ' + entry.reason : ''}). Remove it from the order.`)
    }
    if (entry.portions !== undefined && want.qty > entry.portions) {
      throw new ServiceError(409, `Only ${entry.portions} ${want.name} left. Reduce the quantity.`)
    }
  }
  const soldOut: Availability[] = []
  for (const [id, want] of wanted) {
    const entry = board[String(id)]
    if (!entry || entry.portions === undefined) continue
    entry.portions -= want.qty
    if (entry.portions <= 0) {
      entry.status = 'out'
      entry.portions = undefined
      entry.reason = 'All limited portions sold'
      entry.at = new Date().toISOString()
      soldOut.push(entry)
    }
  }
  return soldOut
}

export type Actor = { id: string; name: string; role: string }

export class ServiceError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

function allow(actor: Actor, roles: string[]) {
  if (!['owner', 'manager', ...roles].includes(actor.role)) {
    throw new ServiceError(403, 'Your role cannot perform this action.')
  }
}

const lineStation = (line: OrderLine) => line.station || MAIN_STATION

function newTicket(configs: StationConfig[], station: string): StationTicket {
  const config = configs.find(item => item.id === station)
  // Dishes without a station are "Other items" next to named stations, and simply the kitchen when there are none.
  const name = config?.name ?? (configs.length ? 'Other items' : 'Kitchen')
  return { name, status: 'New', ...(config?.serveNow ? { serveNow: true } : {}) }
}

/** Orders saved before stations existed get one ticket holding the whole order, at the order's own status. */
function ensureTickets(order: Order): Record<string, StationTicket> {
  order.stations ??= { [MAIN_STATION]: { name: 'Kitchen', status: order.status === 'Completed' ? 'Ready' : order.status } }
  for (const line of order.lines) order.stations[lineStation(line)] ??= { name: 'Kitchen', status: 'New' }
  return order.stations
}

/** New until a station starts, Ready only when every station is ready. */
function kitchenStatus(order: Order): 'New' | 'Preparing' | 'Ready' {
  const statuses = Object.values(order.stations || {}).map(ticket => ticket.status)
  if (statuses.every(status => status === 'Ready')) return 'Ready'
  if (statuses.every(status => status === 'New')) return 'New'
  return 'Preparing'
}

function normalizeComparableOrder(input: z.infer<typeof orderInput>) {
  return {
    id: input.id,
    mode: input.mode,
    table: input.table,
    note: input.note,
    // Name and price are the menu's, not the tablet's, so a retry is the same order when dishes and amounts match.
    lines: input.lines.map(l => ({ id: l.id, qty: l.qty })),
  }
}

type LineInput = z.infer<typeof orderLineInput>

/**
 * The name and price of an ordered dish are the menu's, never the tablet's: whatever the browser sent is
 * replaced with what the admin saved, and a dish that is not on the menu (any more) is refused.
 * Without a saved menu (first start, tests) the lines are kept as sent.
 */
export function menuPriced<T extends LineInput>(state: Pick<State, 'workspace'>, lines: T[]): T[] {
  const menu = (state.workspace as { records?: { menu?: unknown } } | undefined)?.records?.menu
  if (!Array.isArray(menu)) return lines
  const dishes = new Map<number, { name: string; price: number }>()
  for (const record of menu) {
    if (!record || typeof record !== 'object') continue
    const { id, archived, values } = record as { id?: unknown; archived?: unknown; values?: Record<string, unknown> }
    if (archived || !values || typeof values !== 'object') continue
    const cents = Math.round(Number(values.price) * 100)
    const name = typeof values.name === 'string' ? values.name.trim().slice(0, 150) : ''
    if (!name || !Number.isSafeInteger(cents) || cents < 0 || cents > 10_000_000) continue
    dishes.set(Number(id), { name, price: cents / 100 })
  }
  return lines.map(line => {
    const dish = dishes.get(line.id)
    if (!dish) throw new ServiceError(409, `${line.name} is no longer on the menu. Remove it and send again.`)
    return { ...line, name: dish.name, price: dish.price }
  })
}

export function createOrder(state: State, body: unknown, actor: Actor, soldOut: Availability[] = []): Order {
  allow(actor, ['waiter', 'cashier'])
  const input = orderInput.parse(body)
  const existing = state.orders.find(o => o.id === input.id)
  if (existing) {
    const existingComparable = normalizeComparableOrder(orderInput.parse(existing))
    const inputComparable = normalizeComparableOrder(input)
    if (JSON.stringify(existingComparable) !== JSON.stringify(inputComparable)) {
      throw new ServiceError(409, 'This order was already submitted with different items. Reload to review it.')
    }
    return existing
  }
  // A tablet that retries a send after the order was cancelled must not bring it back.
  if (state.cancelled?.some(record => record.order.id === input.id)) {
    throw new ServiceError(409, 'This order was cancelled. Start a new order.')
  }
  if (input.mode === 'Dine-in' && !input.table.trim()) {
    throw new ServiceError(400, 'Choose a table.')
  }
  input.lines = menuPriced(state, input.lines)
  const resolve = stationResolver(state)
  const brandOf = brandResolver(state)
  const configs = stationConfigs(state)
  const lines: OrderLine[] = input.lines.map(line => {
    const brand = brandOf(line)
    return { ...line, station: resolve(line), ...(brand ? { brand } : {}) }
  })
  const stations: Record<string, StationTicket> = {}
  for (const line of lines) stations[lineStation(line)] ??= newTicket(configs, lineStation(line))
  const order: Order = {
    ...input,
    lines,
    stations,
    table: input.mode === 'Takeaway' ? '' : input.table,
    created: new Date().toISOString(),
    total: input.lines.reduce((sum, l) => sum + Math.round(l.price * 100) * l.qty, 0) / 100,
    status: 'New',
    waiterId: actor.id,
    waiterName: actor.name,
    waiterRole: actor.role,
    readyItems: [],
    billRequested: false,
  }
  soldOut.push(...reserveAvailability(state, order.lines))
  state.orders.unshift(order)
  return order
}

const stale = () => new ServiceError(409, 'Order changed on another device. Refresh and try again.')

/**
 * Moves an order forward. The kitchen works per station: `station` names the ticket to start or mark ready,
 * and the order itself becomes Ready only when every station is ready. Without `station` the kitchen moves
 * every ticket it is allowed to touch (one-kitchen restaurants, head chef, admin).
 * With expected "Ready" a waiter/cashier marks the order served, or — with `station` — collects one station's
 * dishes early (drinks from the bar) while the rest is still cooking.
 */
export function advanceOrder(state: State, id: string, body: unknown, actor: Actor, changes: StationChange[] = []): Order {
  const { expected, station } = z
    .object({ expected: z.enum(['New', 'Preparing', 'Ready']), station: z.string().min(1).max(80).optional() })
    .parse(body)
  allow(actor, expected === 'Ready' ? ['waiter', 'cashier'] : ['kitchen'])
  const order = state.orders.find(o => o.id === id)
  if (!order) throw new ServiceError(404, 'Order not found.')
  if (actor.role === 'waiter' && order.waiterId !== actor.id) {
    throw new ServiceError(403, 'This order belongs to another waiter.')
  }
  const tickets = ensureTickets(order)
  const now = new Date().toISOString()

  if (expected === 'Ready') {
    if (station !== undefined) {
      const ticket = tickets[station]
      if (!ticket) throw new ServiceError(404, 'This order has nothing from that station.')
      if (order.status === 'Completed' || ticket.status !== 'Ready' || ticket.pickedUpAt) throw stale()
      ticket.pickedUpAt = now
      changes.push({ station, name: ticket.name, status: 'PickedUp', serveNow: Boolean(ticket.serveNow) })
      // Collecting the last station of a ready order is the same as serving it.
      if (order.status === 'Ready' && Object.values(tickets).every(item => item.pickedUpAt)) {
        order.status = 'Completed'
        order.servedAt = now
      }
      return order
    }
    if (order.status !== 'Ready') throw stale()
    order.status = 'Completed'
    order.servedAt = now
    for (const ticket of Object.values(tickets)) ticket.pickedUpAt ??= now
    return order
  }

  const mine = actorStations(state, actor)
  let targets: string[]
  if (station !== undefined) {
    const ticket = tickets[station]
    if (!ticket) throw new ServiceError(404, 'This order has nothing for that station.')
    if (mine && !mine.has(station)) throw new ServiceError(403, 'This ticket belongs to another kitchen station.')
    if (order.status === 'Completed' || ticket.status !== expected) throw stale()
    targets = [station]
  } else {
    if (order.status !== expected) throw stale()
    targets = Object.keys(tickets).filter(
      key => (!mine || mine.has(key)) && (expected === 'New' ? tickets[key].status === 'New' : tickets[key].status !== 'Ready')
    )
    if (!targets.length) throw new ServiceError(403, 'This order is waiting on another kitchen station.')
  }

  for (const key of targets) {
    const ticket = tickets[key]
    if (expected === 'New') {
      ticket.status = 'Preparing'
      ticket.preparingAt = now
    } else {
      ticket.status = 'Ready'
      ticket.readyAt = now
      delete ticket.pickedUpAt
      const done = order.lines.filter(line => lineStation(line) === key).map(line => line.id)
      order.readyItems = [...new Set([...(order.readyItems || []), ...done])]
    }
    changes.push({ station: key, name: ticket.name, status: ticket.status, serveNow: Boolean(ticket.serveNow) })
  }
  order.status = kitchenStatus(order)
  if (order.status !== 'New') order.preparingAt ??= now
  if (order.status === 'Ready') order.readyAt = now
  return order
}

export function toggleOrderItemReady(state: State, id: string, body: unknown, actor: Actor): Order {
  allow(actor, ['kitchen'])
  const { lineId } = z.object({ lineId: z.number().int() }).parse(body)
  const order = state.orders.find(o => o.id === id)
  if (!order) throw new ServiceError(404, 'Order not found.')
  const line = order.lines.find(l => l.id === lineId)
  if (!line) {
    throw new ServiceError(400, 'Item not found in order.')
  }
  ensureTickets(order)
  const mine = actorStations(state, actor)
  if (mine && !mine.has(lineStation(line))) {
    throw new ServiceError(403, 'This dish belongs to another kitchen station.')
  }
  const current = new Set(order.readyItems || [])
  if (current.has(lineId)) {
    current.delete(lineId)
    // A dish that is not done any more is not waiting for the waiter either.
    if (order.calls) delete order.calls[String(lineId)]
  } else {
    current.add(lineId)
  }
  order.readyItems = [...current]
  return order
}

/**
 * Kitchen rings the bell for one finished dish: "waiter, take this to the table now". Used for dishes that
 * should not wait for the rest of the order (cook-first dishes, Rush and VIP orders, or anything getting cold).
 * The dish is ticked as done if it was not already. Ringing again alerts the waiter again.
 */
export function callWaiterForItem(state: State, id: string, body: unknown, actor: Actor): { order: Order; line: OrderLine } {
  allow(actor, ['kitchen'])
  const { lineId } = z.object({ lineId: z.number().int() }).parse(body)
  const order = state.orders.find(o => o.id === id)
  if (!order) throw new ServiceError(404, 'Order not found.')
  if (order.status === 'Completed') throw new ServiceError(409, 'This order is already served.')
  const line = order.lines.find(l => l.id === lineId)
  if (!line) throw new ServiceError(400, 'Item not found in order.')
  const tickets = ensureTickets(order)
  const mine = actorStations(state, actor)
  if (mine && !mine.has(lineStation(line))) {
    throw new ServiceError(403, 'This dish belongs to another kitchen station.')
  }
  if (tickets[lineStation(line)]?.status === 'New') {
    throw new ServiceError(409, 'Start preparing this ticket before calling the waiter.')
  }
  const ready = new Set(order.readyItems || [])
  ready.add(lineId)
  order.readyItems = [...ready]
  order.calls = { ...order.calls, [String(lineId)]: new Date().toISOString() }
  return { order, line }
}

/**
 * Cancels an order with a reason. The waiter who took the order (or the owner / a manager) can cancel it until
 * it has been served; after that only the owner or a manager can. A paid order can not be cancelled.
 * The order leaves the live list, so the kitchen stops cooking it and it is not billed or counted in sales,
 * and it is kept in `state.cancelled` with who cancelled it, when, why and how far the kitchen had got.
 */
export function cancelOrder(state: State, id: string, body: unknown, actor: Actor): CancelledOrder {
  allow(actor, ['waiter'])
  const parsed = z.object({ reason: z.string().trim().min(3).max(200) }).safeParse(body)
  if (!parsed.success) throw new ServiceError(400, 'Give a reason for cancelling (at least 3 letters).')
  const order = state.orders.find(o => o.id === id)
  if (!order) throw new ServiceError(404, 'Order not found. It may already be cancelled.')
  if (state.payments.some(p => p.orderId === id)) {
    throw new ServiceError(409, 'This order is already paid and can not be cancelled.')
  }
  if (actor.role === 'waiter') {
    if (order.waiterId !== actor.id) throw new ServiceError(403, 'This order belongs to another waiter.')
    if (order.status === 'Completed') throw new ServiceError(403, 'This order is already served. Ask the manager to cancel it.')
  }
  const record: CancelledOrder = {
    order,
    reason: parsed.data.reason,
    cancelledAt: new Date().toISOString(),
    by: actor.name,
    byRole: actor.role,
    stage: order.status,
  }
  state.orders = state.orders.filter(o => o.id !== id)
  state.cancelled = [record, ...(state.cancelled || [])]
  return record
}

export function requestOrderBill(state: State, id: string, body: unknown, actor: Actor): Order {
  allow(actor, ['waiter', 'cashier'])
  const parsed = z.object({ requested: z.boolean().optional() }).safeParse(body || {})
  const requested = parsed.success && parsed.data.requested !== undefined ? parsed.data.requested : true
  const order = state.orders.find(o => o.id === id)
  if (!order) throw new ServiceError(404, 'Order not found.')
  if (state.payments.some(p => p.orderId === id)) {
    throw new ServiceError(409, 'This order is already paid.')
  }
  order.billRequested = requested
  if (requested) {
    order.billRequestedAt = new Date().toISOString()
  }
  return order
}

/**
 * The counter printed the bill of an order that is not paid yet: from now the bill is out with the waiter and
 * the money is awaited. Printing again restarts the wait. Cleared when dishes are added (that bill is out of date).
 */
export function markBillPrinted(state: State, id: string, actor: Actor): Order {
  allow(actor, ['cashier'])
  const order = state.orders.find(o => o.id === id)
  if (!order) throw new ServiceError(404, 'Order not found.')
  if (state.payments.some(p => p.orderId === id)) throw new ServiceError(409, 'This order is already paid.')
  order.billPrintedAt = new Date().toISOString()
  return order
}

/**
 * Adds dishes to a running order. Only the stations that get something new are reopened; stations whose
 * dishes are already done stay done. `touched` receives the ids of the stations that got new work.
 */
export function addItemsToOrder(
  state: State,
  id: string,
  body: unknown,
  actor: Actor,
  soldOut: Availability[] = [],
  touched: string[] = []
): Order {
  allow(actor, ['waiter', 'cashier'])
  const parsed = z.object({
    lines: z.array(orderLineInput).min(1).max(100),
    note: z.string().max(250).optional(),
  }).parse(body)
  const note = parsed.note
  const lines = menuPriced(state, parsed.lines)
  const order = state.orders.find(o => o.id === id)
  if (!order) throw new ServiceError(404, 'Order not found.')
  if (state.payments.some(p => p.orderId === id)) {
    throw new ServiceError(409, 'Paid orders cannot be modified. Create a new order.')
  }
  soldOut.push(...reserveAvailability(state, lines))
  const tickets = ensureTickets(order)
  const resolve = stationResolver(state)
  const brandOf = brandResolver(state)
  const reopened = new Set<string>()
  for (const incoming of lines) {
    const existingLine = order.lines.find(l => l.id === incoming.id && l.price === incoming.price)
    if (existingLine) {
      reopened.add(lineStation(existingLine))
      // More of a dish that was already ticked off: it has to be cooked again.
      order.readyItems = (order.readyItems || []).filter(lineId => lineId !== existingLine.id)
      existingLine.qty += incoming.qty
      if (incoming.priority) existingLine.priority = true
      if (incoming.modifier?.trim()) {
        existingLine.modifier = existingLine.modifier
          ? `${existingLine.modifier} | ${incoming.modifier.trim()}`.slice(0, 120)
          : incoming.modifier.trim()
      }
    } else {
      const station = resolve(incoming)
      reopened.add(station)
      const brand = brandOf(incoming)
      order.lines.push({ ...incoming, station, ...(brand ? { brand } : {}) })
    }
  }
  const configs = stationConfigs(state)
  for (const key of reopened) {
    const ticket = tickets[key]
    if (!ticket) {
      tickets[key] = newTicket(configs, key)
    } else if (ticket.status === 'Ready') {
      ticket.status = 'Preparing'
      delete ticket.readyAt
      delete ticket.pickedUpAt
    }
  }
  touched.push(...reopened)
  if (note && note.trim()) {
    order.note = order.note ? `${order.note} | ${note.trim()}` : note.trim()
  }
  order.total = order.lines.reduce((sum, l) => sum + Math.round(l.price * 100) * l.qty, 0) / 100
  // The printed bill no longer matches the table: it must be printed again before the money is awaited.
  delete order.billPrintedAt
  order.status = kitchenStatus(order)
  return order
}

/** The largest discount a cashier gives alone (the highest member discount). More needs the owner or a manager. */
export const CASHIER_MAX_DISCOUNT = 50

export function payOrder(state: State, id: string, body: unknown, actor: Actor): Payment {
  allow(actor, ['cashier'])
  const input = z.object({
    method: z.enum(['Cash', 'Card', 'Online']),
    received: z.string().max(20),
    /** Card slip or online transfer number typed by the cashier (optional). */
    reference: z.string().trim().max(60).optional(),
    discountPercent: z.number().min(0).max(100).optional(),
    taxPercent: z.number().min(0).max(50).optional(),
    taxes: z.array(taxInput).max(8).optional(),
    /** The total the cashier's screen showed, in cents. A bill that changed since is not charged blind. */
    expectedCents: z.number().int().nonnegative().optional(),
  }).parse(body)
  const order = state.orders.find(o => o.id === id)
  if (!order) throw new ServiceError(404, 'Order not found.')
  if ((input.discountPercent || 0) > CASHIER_MAX_DISCOUNT && !['owner', 'manager'].includes(actor.role)) {
    throw new ServiceError(403, `A discount over ${CASHIER_MAX_DISCOUNT}% needs the owner or a manager.`)
  }
  // Billing does not wait for the kitchen: takeaway guests pay when they order, and a table may ask for its bill
  // at any time. Paying leaves the kitchen status alone, and a paid order takes no more items.
  if (state.payments.some(p => p.orderId === id)) {
    throw new ServiceError(409, 'This order is already paid. Reopen its receipt.')
  }
  const subtotalCents = Math.round(order.total * 100)
  const discountCents = input.discountPercent ? Math.round((subtotalCents * input.discountPercent) / 100) : 0
  const taxableCents = Math.max(0, subtotalCents - discountCents)
  // Named taxes (GST, service charge…) from the cashier; older screens may still send one plain percentage.
  const taxLines = calculateTaxes(
    taxableCents,
    input.taxes ?? (input.taxPercent ? [{ name: 'Tax', kind: 'percent' as const, value: input.taxPercent }] : [])
  )
  const taxCents = taxLines.reduce((sum, line) => sum + line.cents, 0)
  const amountCents = taxableCents + taxCents
  if (input.expectedCents !== undefined && input.expectedCents !== amountCents) {
    throw new ServiceError(409, 'This bill changed (dishes were added or a price changed). Check the new total and take payment again.')
  }

  if (input.method === 'Cash' && !/^\d+(\.\d{1,2})?$/.test(input.received.trim())) {
    throw new ServiceError(400, 'Enter valid cash received.')
  }
  const tenderedCents = input.method === 'Cash' ? Math.round(Number(input.received) * 100) : amountCents
  if (!Number.isSafeInteger(tenderedCents) || tenderedCents < amountCents || tenderedCents > 100000000) {
    throw new ServiceError(400, 'Insufficient or invalid cash received.')
  }
  const snapshot = structuredClone(order)
  // One payment, one drawer; each restaurant on the bill is credited with its own part.
  const shares = brandShares(order.lines, brandConfigs(state), { discountCents, taxCents })
  order.paidAt = new Date().toISOString()
  order.billRequested = false

  const payment: Payment = {
    id: crypto.randomUUID(),
    orderId: id,
    method: input.method,
    subtotalCents,
    discountCents,
    taxCents,
    taxLines,
    amountCents,
    tenderedCents,
    changeCents: tenderedCents - amountCents,
    reference: input.reference || 'RCPT-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
    ...(shares.length ? { brands: shares } : {}),
    created: new Date().toISOString(),
    source: 'counter',
    order: snapshot,
    cashier: actor.name,
  }
  state.payments.push(payment)
  return payment
}
