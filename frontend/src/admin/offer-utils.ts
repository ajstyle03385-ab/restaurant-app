import type { Entry } from './model'

export const OFFER_AUDIENCES = ['All members', 'Regular', 'Silver', 'Gold', 'VIP Platinum'] as const

export const OFFER_TEMPLATES: { label: string; title: string; message: string }[] = [
  {
    label: 'New Year',
    title: 'New Year Special',
    message:
      '🎉 Happy New Year {name}!\n\nCelebrate with us at {restaurant} — enjoy 20% OFF on your total bill this New Year week.\n\nShow your Member ID {memberId} at the counter.',
  },
  {
    label: 'Weekend deal',
    title: 'Weekend Family Deal',
    message:
      'Hi {name} 👋\n\nThis weekend at {restaurant}: Family Deal — 2 mains + 2 sides + 4 drinks at a special price.\n\nBook your table today!',
  },
  {
    label: 'New dish',
    title: 'New on the Menu',
    message: 'Hi {name}! 🍽️\n\nWe just added a new dish to the {restaurant} menu. Come try it this week and get a free drink with it.',
  },
  {
    label: 'Announcement',
    title: 'Announcement',
    message: 'Dear {name},\n\n{restaurant} has an update for you: ',
  },
]

/** Customers who can receive an offer: have a usable phone number, have not opted out, and match the audience. */
export function offerRecipients(customers: Entry[] | undefined, audience: string) {
  return (customers || []).filter(
    c =>
      !c.archived &&
      c.values.offers !== 'No' &&
      (c.values.phone || '').replace(/\D/g, '').length >= 10 &&
      (audience === 'All members' || !audience || c.values.tier === audience)
  )
}

export function sentIdsOf(offer: Entry | undefined) {
  return new Set((offer?.values.sentIds || '').split(',').filter(Boolean))
}

export function personalizeOffer(
  offer: { message?: string },
  customer: Entry | null,
  restaurant: string,
  validLabel: string,
  includeOptOut = true
) {
  const firstName = (customer?.values.name || 'Guest').replace(/\s*\([^)]*\)\s*$/, '').split(' ')[0]
  const body = (offer.message || '')
    .replaceAll('{name}', firstName)
    .replaceAll('{memberId}', customer?.values.memberId || '')
    .replaceAll('{restaurant}', restaurant)
  const parts = [body.trim()]
  if (validLabel) parts.push(`⏳ Valid till ${validLabel}`)
  if (includeOptOut) parts.push('Reply STOP if you do not want offers from us.')
  return parts.join('\n\n')
}
