import type { Entry, Order } from './model'

export const MEMBER_TIERS = ['Regular', 'Silver', 'Gold', 'VIP Platinum'] as const
export type MemberTier = (typeof MEMBER_TIERS)[number]

/** What the two-step "new member" form hands back: the customer's own details plus the tier staff picked. */
export type NewMemberValues = {
  name: string
  phone: string
  birthday: string
  favoriteDish: string
  notes: string
  offersOptIn: boolean
  tier: MemberTier
}

/** 0300 1234567 and +92 300 1234567 are the same phone. */
function phoneKey(phone?: string): string {
  const digits = (phone || '').replace(/\D/g, '')
  return digits.startsWith('0') && digits.length === 11 ? '92' + digits.slice(1) : digits
}

/**
 * Every order a member ever placed, newest first.
 * An order that carries a Member ID belongs to that member only; orders without one (taken before the
 * customer was linked) are matched by phone or name, so two members with the same name never share history.
 */
export function memberOrders(orders: Order[], customer: Entry): Order[] {
  const memberId = customer.values.memberId || customer.id
  const name = (customer.values.name || '').trim().toLowerCase()
  const phone = phoneKey(customer.values.phone)
  return orders
    .filter(o => {
      if (o.customerId) return o.customerId === memberId
      if (phone && phoneKey(o.customerPhone) === phone) return true
      return Boolean(name) && (o.customerName || '').trim().toLowerCase() === name
    })
    .sort((a, b) => b.created.localeCompare(a.created))
}

export type UsualDish = { name: string; qty: number; times: number }

/**
 * What a member usually eats: dishes by how many they have had over all their orders, most first; on a tie the
 * one they had most recently comes first. `orders` newest first (see memberOrders).
 */
export function usualDishes(orders: Order[], most = 4): UsualDish[] {
  const dishes = new Map<string, UsualDish & { last: number }>()
  orders.forEach((order, index) => {
    for (const line of order.lines) {
      const key = line.name.trim().toLowerCase()
      if (!key) continue
      const dish = dishes.get(key) || { name: line.name.trim(), qty: 0, times: 0, last: index }
      dish.qty += line.qty
      dish.times += 1
      dish.last = Math.min(dish.last, index)
      dishes.set(key, dish)
    }
  })
  return [...dishes.values()]
    .sort((a, b) => b.qty - a.qty || a.last - b.last)
    .slice(0, most)
    .map(({ name, qty, times }) => ({ name, qty, times }))
}

/** Both lists together, each order once, newest first: the screen's own (freshest) copy wins. */
export function mergeOrders(local: Order[], server: Order[]): Order[] {
  const byId = new Map(server.map(order => [order.id, order]))
  for (const order of local) byId.set(order.id, order)
  return [...byId.values()].sort((a, b) => b.created.localeCompare(a.created))
}
