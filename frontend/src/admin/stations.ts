import { dataKey, dataSchema, type Entry, type Order, type Station } from './model'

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

/** Same rule as the server: the dish's own station wins, then the station of its category. */
export function stationForMenuItem(stations: Station[], values: Record<string, string>): Station | undefined {
  const own = stations.find(station => station.id === values.station)
  if (own) return own
  const category = values.category || ''
  return stations.find(station => station.categories.some(item => same(item, category)))
}

/** Station ids a kitchen login is put on; null when on none, which means every station (head chef / pass). */
export function assignedStations(stations: Station[], userId?: string): string[] | null {
  if (!userId) return null
  const mine = stations.filter(station => station.staff.includes(userId)).map(station => station.id)
  return mine.length ? mine : null
}

/** Categories used on the menu that no station cooks yet: their dishes show on every kitchen screen. */
export function categoriesWithoutStation(stations: Station[], menu: Entry[]): string[] {
  const loose = menu
    .filter(item => !item.archived && !stations.some(station => station.id === item.values.station))
    .map(item => (item.values.category || '').trim())
    .filter(category => category && !stations.some(station => station.categories.some(item => same(item, category))))
  return [...new Set(loose)]
}

/** A new, empty station. The bar is served as soon as ready by default. */
export const blankStation = (name = ''): Station => ({ id: crypto.randomUUID(), name, categories: [], serveNow: name === 'Bar', staff: [] })

/** Menu categories in use, for the station form. */
export const menuCategories = (menu: Entry[]) => [...new Set(menu.filter(item => !item.archived).map(item => (item.values.category || '').trim()).filter(Boolean))]

/** Adds or replaces a station. A category is cooked at one station only: picking it here takes it from the others. */
export function upsertStation(stations: Station[], station: Station): Station[] {
  const cleaned = stations.map(item =>
    item.id === station.id ? station : { ...item, categories: item.categories.filter(category => !station.categories.some(mine => same(mine, category))) }
  )
  return stations.some(item => item.id === station.id) ? cleaned : [...cleaned, station]
}

/** Stations from the workspace this device last synced (every signed-in role receives it with the orders). */
export function savedStations(): Station[] {
  try {
    const raw = localStorage.getItem(dataKey)
    return raw ? dataSchema.parse(JSON.parse(raw)).settings.stations || [] : []
  } catch {
    return []
  }
}

/** Short word for a station's progress, for chips. */
export function ticketWord(ticket: Pick<StationTicket, 'status' | 'pickedUpAt'>) {
  if (ticket.pickedUpAt) return 'picked up'
  return ticket.status === 'New' ? 'waiting' : ticket.status === 'Preparing' ? 'cooking' : 'ready'
}
