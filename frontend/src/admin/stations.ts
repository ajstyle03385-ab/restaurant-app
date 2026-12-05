import { workspaceInHand, type Entry, type Order, type Station } from './model'

/** Dishes whose category has no station (and every dish while no stations exist) belong to this one. */
export const MAIN_STATION = 'main'

export type TicketStatus = 'New' | 'Preparing' | 'Ready'

/** One station's part of an order, as shown on a KDS card or a progress chip. */
export type StationTicket = {
  id: string
  name: string
  status: TicketStatus
  serveNow: boolean
  readyAt?: string
  pickedUpAt?: string
  lines: Order['lines']
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** An order split into its station tickets. Orders saved before stations existed are one kitchen ticket. */
export function orderTickets(order: Order): StationTicket[] {
  const stations = order.stations ?? {
    [MAIN_STATION]: { name: 'Kitchen', status: order.status === 'Completed' ? ('Ready' as const) : order.status },
  }
  const split = Object.keys(stations).length > 1
  return Object.entries(stations).map(([id, ticket]) => ({
    id,
    // Dishes without a station, next to named stations.
    name: split && id === MAIN_STATION ? 'Other items' : ticket.name,
    status: ticket.status,
    serveNow: Boolean(ticket.serveNow),
    readyAt: ticket.readyAt,
    pickedUpAt: ticket.pickedUpAt,
    lines: order.lines.filter(line => (line.station || MAIN_STATION) === id),
  }))
}

type PlaceBrand = { id: string; name: string }

/** The restaurants sharing this place, from the workspace in hand; none while it runs as a single restaurant. */
export function placeBrands(): PlaceBrand[] {
  try {
    const brands = workspaceInHand()?.settings.brands || []
    return brands.length >= 2 ? brands : []
  } catch {
    return []
  }
}

/** The restaurants a station cooks for that still exist; empty means every restaurant. */
const stationBrands = (station: Station, brands: PlaceBrand[]) => (station.brands || []).filter(id => brands.some(brand => brand.id === id))

/**
 * Same rule as the server (backend/src/stations.ts): the dish's own station wins; then, most exact first, a station
 * naming both its category and its restaurant, one naming the category for every restaurant, and one that takes
 * the whole restaurant (restaurants chosen, no categories).
 */
export function stationForMenuItem(stations: Station[], values: Record<string, string>, brands: PlaceBrand[] = placeBrands()): Station | undefined {
  const own = stations.find(station => station.id === values.station)
  if (own) return own
  const category = values.category || ''
  const brand = brands.length ? (brands.find(item => item.id === values.brand) || brands[0]).id : ''
  const cooks = stations.filter(station => station.categories.some(item => same(item, category)))
  return (
    cooks.find(station => stationBrands(station, brands).includes(brand)) ??
    cooks.find(station => !stationBrands(station, brands).length) ??
    stations.find(station => !station.categories.length && stationBrands(station, brands).includes(brand))
  )
}

/** Station ids a kitchen login is put on; null when on none, which means every station (head chef / pass). */
export function assignedStations(stations: Station[], userId?: string): string[] | null {
  if (!userId) return null
  const mine = stations.filter(station => station.staff.includes(userId)).map(station => station.id)
  return mine.length ? mine : null
}

/**
 * Categories used on the menu that no station cooks yet: their dishes show on every kitchen screen.
 * Where restaurants share the place, the restaurant is named with the category, e.g. "Soup (Bonwei)".
 */
export function categoriesWithoutStation(stations: Station[], menu: Entry[], brands: PlaceBrand[] = placeBrands()): string[] {
  const loose = menu
    .filter(item => !item.archived && (item.values.category || '').trim() && !stationForMenuItem(stations, item.values, brands))
    .map(item => {
      const category = (item.values.category || '').trim()
      const brand = brands.length ? brands.find(one => one.id === item.values.brand) || brands[0] : undefined
      return brand ? `${category} (${brand.name})` : category
    })
  return [...new Set(loose)]
}

/** A new, empty station. The bar is served as soon as ready by default. */
export const blankStation = (name = ''): Station => ({ id: crypto.randomUUID(), name, categories: [], serveNow: name === 'Bar', staff: [], brands: [] })

/** Menu categories in use, for the station form; only those of the given restaurants when some are chosen. */
export function menuCategories(menu: Entry[], onlyBrands: string[] = [], brands: PlaceBrand[] = placeBrands()) {
  const mine = (item: Entry) => !onlyBrands.length || !brands.length || onlyBrands.includes((brands.find(one => one.id === item.values.brand) || brands[0]).id)
  return [...new Set(menu.filter(item => !item.archived && mine(item)).map(item => (item.values.category || '').trim()).filter(Boolean))]
}

/**
 * True when `other` would lose a category that `station` also takes: both cook it for the same restaurants.
 * A station for every restaurant and a station for one restaurant can both list "Soup": the exact one wins.
 */
export function takesCategoryFrom(station: Pick<Station, 'brands'>, other: Pick<Station, 'brands'>) {
  const mine = station.brands || []
  const theirs = other.brands || []
  return theirs.length ? theirs.every(brand => mine.includes(brand)) : !mine.length
}

/** Adds or replaces a station. A category is cooked at one station per restaurant: picking it here takes it from the others. */
export function upsertStation(stations: Station[], station: Station): Station[] {
  const cleaned = stations.map(item =>
    item.id === station.id || !takesCategoryFrom(station, item)
      ? item.id === station.id
        ? station
        : item
      : { ...item, categories: item.categories.filter(category => !station.categories.some(mine => same(mine, category))) }
  )
  return stations.some(item => item.id === station.id) ? cleaned : [...cleaned, station]
}

/** Stations from the workspace this device last synced (every signed-in role receives it with the orders). */
export function savedStations(): Station[] {
  try {
    return workspaceInHand()?.settings.stations || []
  } catch {
    return []
  }
}

/** Short word for a station's progress, for chips. */
export function ticketWord(ticket: Pick<StationTicket, 'status' | 'pickedUpAt'>) {
  if (ticket.pickedUpAt) return 'picked up'
  return ticket.status === 'New' ? 'waiting' : ticket.status === 'Preparing' ? 'cooking' : 'ready'
}
