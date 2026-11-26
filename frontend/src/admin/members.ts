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
