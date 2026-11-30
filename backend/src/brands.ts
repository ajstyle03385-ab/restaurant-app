import type { State } from './order-service.js'

/**
 * Restaurants sharing one place ("brands"): the same tables, waiters, kitchen and cash drawer, but each with
 * its own menu, logo and accounts. They are set up by the admin and saved in the workspace settings; every
 * menu item belongs to one of them.
 *
 * This is different from a branch (branches.ts), which is a separate place with its own everything.
 * With fewer than two brands nothing here applies and the software behaves as one restaurant.
 */
export type Brand = { id: string; name: string }

type Workspace = { settings?: { brands?: unknown }; records?: { menu?: unknown } }
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** The workspace is written by browsers, so it is read defensively: broken entries are skipped. */
export function brandConfigs(state: Pick<State, 'workspace'>): Brand[] {
  const raw = (state.workspace as Workspace | undefined)?.settings?.brands
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const brands: Brand[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const source = item as Record<string, unknown>
    const id = text(source.id).slice(0, 60)
    const name = text(source.name).slice(0, 60)
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    brands.push({ id, name })
  }
  return brands.length >= 2 ? brands : []
}

/**
 * Returns a function giving the restaurant an ordered dish belongs to: the one set on the menu item, or the
 * first restaurant for a dish that was never given one (so every sale is counted somewhere). Returns '' for
 * every dish while the place runs as a single restaurant.
 */
export function brandResolver(state: Pick<State, 'workspace'>): (line: { id: number; name: string }) => string {
  const brands = brandConfigs(state)
  if (!brands.length) return () => ''
  const menu = (state.workspace as Workspace | undefined)?.records?.menu
  const records = Array.isArray(menu)
    ? menu.filter(
        (record): record is { id: unknown; archived?: unknown; values: Record<string, unknown> } =>
          Boolean(record) && typeof record === 'object' && typeof (record as { values?: unknown }).values === 'object' && (record as { values?: unknown }).values !== null
      )
    : []
  return line => {
    const wanted = line.name.trim().toLowerCase()
    const record = records.find(r => Number(r.id) === line.id) ?? records.find(r => !r.archived && text(r.values.name).toLowerCase() === wanted)
    const own = record ? text(record.values.brand) : ''
    return brands.some(brand => brand.id === own) ? own : brands[0].id
  }
}

export type BrandShare = { id: string; name: string; subtotalCents: number; discountCents: number; taxCents: number; amountCents: number }

/** Splits `total` over the parts in proportion to `weights`, in whole cents, so the parts add up exactly. */
function share(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!sum) return weights.map((_, index) => (index === 0 ? total : 0))
  const parts = weights.map(weight => Math.floor((total * weight) / sum))
  let left = total - parts.reduce((a, b) => a + b, 0)
  // Hand the leftover cents to the largest parts first; ties go to the earlier restaurant.
  const order = weights.map((weight, index) => ({ weight, index })).sort((a, b) => b.weight - a.weight || a.index - b.index)
  for (let i = 0; left > 0; i = (i + 1) % order.length, left--) parts[order[i].index]++
  return parts
}

/**
 * How one paid bill divides between the restaurants on it: each one's dishes, and its fair part of the
 * discount and of the taxes. The amounts add up to the bill exactly. Empty when the bill has no restaurant
 * marked on its dishes (a single-restaurant place).
 */
export function brandShares(
  lines: { price: number; qty: number; brand?: string }[],
  brands: Brand[],
  totals: { discountCents: number; taxCents: number }
): BrandShare[] {
  const marked = lines.filter(line => line.brand)
  if (!marked.length) return []
  const subtotals = new Map<string, number>()
  for (const line of lines) {
    const id = line.brand || marked[0].brand!
    subtotals.set(id, (subtotals.get(id) || 0) + Math.round(line.price * 100) * line.qty)
  }
  const ids = [...subtotals.keys()]
  const subs = ids.map(id => subtotals.get(id)!)
  const discounts = share(totals.discountCents, subs)
  const taxable = subs.map((sub, index) => sub - discounts[index])
  const taxes = share(totals.taxCents, taxable)
  return ids.map((id, index) => ({
    id,
    name: brands.find(brand => brand.id === id)?.name || id,
    subtotalCents: subs[index],
    discountCents: discounts[index],
    taxCents: taxes[index],
    amountCents: taxable[index] + taxes[index],
  }))
}
