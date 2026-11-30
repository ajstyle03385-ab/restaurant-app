import { localDate, type Order } from './model'

export type Period = 'today' | '7d' | '30d' | 'all'
export const PERIODS: { id: Period; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  // The admin screens load three months of orders, so that is what "all" covers.
  { id: 'all', label: '3 months' },
]

export type DishSale = {
  name: string
  category: string
  /** Plates sold. */
  qty: number
  /** Menu price × plates, before discounts and taxes (those are applied to the whole bill at the cashier). */
  revenue: number
  /** Orders that contained this dish. */
  orders: number
  /** Share of all plates sold in the period, 0–100. */
  share: number
}

/** First restaurant-local day (YYYY-MM-DD) of a period that ends today, or null for all time. */
export function periodStart(period: Period, today: string): string | null {
  if (period === 'all') return null
  const days = period === 'today' ? 0 : period === '7d' ? 6 : 29
  const date = new Date(today + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

/**
 * What sold in a period: every dish with plates, sales value and number of orders, plus the dishes on the
 * menu that did not sell at all. Dishes are matched by name, so a dish later removed from the menu still counts.
 */
export function dishSales(
  orders: Order[],
  menu: { name: string; category: string }[],
  from: string | null,
  dayOf: (created: string) => string = localDate
) {
  const inPeriod = orders.filter(order => !from || dayOf(order.created) >= from)
  const category = new Map(menu.map(item => [item.name, item.category]))
  const byName = new Map<string, DishSale>()
  for (const order of inPeriod) {
    const seen = new Set<string>()
    for (const line of order.lines) {
      const row = byName.get(line.name) || { name: line.name, category: category.get(line.name) || '', qty: 0, revenue: 0, orders: 0, share: 0 }
      row.qty += line.qty
      row.revenue += line.qty * line.price
      if (!seen.has(line.name)) row.orders += 1
      seen.add(line.name)
      byName.set(line.name, row)
    }
  }
  const rows = [...byName.values()]
  const totalQty = rows.reduce((sum, row) => sum + row.qty, 0)
  const totalRevenue = rows.reduce((sum, row) => sum + row.revenue, 0)
  for (const row of rows) row.share = totalQty ? Math.round((row.qty / totalQty) * 100) : 0
  return {
    rows,
    totalQty,
    totalRevenue,
    orderCount: inPeriod.length,
    unsold: menu.filter(item => !byName.has(item.name)),
  }
}

/** Best first: by plates sold or by sales value; ties go to the other measure, then the name. */
export function rankDishes(rows: DishSale[], by: 'qty' | 'revenue'): DishSale[] {
  const other = by === 'qty' ? 'revenue' : 'qty'
  return [...rows].sort((a, b) => b[by] - a[by] || b[other] - a[other] || a.name.localeCompare(b.name))
}
