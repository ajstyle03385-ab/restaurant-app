import type { Actor, State } from './order-service.js'
import { brandConfigs, brandResolver } from './brands.js'

/**
 * Kitchen stations (Pizza, Grill, Bar…) are set up by the admin and saved in the shared workspace settings.
 * Each station lists the menu categories it cooks and the kitchen logins that work on it.
 * Dishes whose category has no station, and every dish while no stations exist, belong to this one.
 */
export const MAIN_STATION = 'main'

export type StationConfig = {
  id: string
  name: string
  /** Lower-cased menu categories cooked here. None, with restaurants chosen, means every dish of those restaurants. */
  categories: string[]
  /**
   * Restaurants sharing the place whose dishes this station cooks; empty means all of them. Two restaurants can
   * each have a "Soup" category cooked in their own kitchen.
   */
  brands: string[]
  /** Waiter is told to serve this station's items as soon as they are ready (drinks), not with the rest. */
  serveNow: boolean
  /** Ids of the kitchen logins working here. */
  staff: string[]
}

type Workspace = { settings?: { stations?: unknown }; records?: { menu?: unknown } }

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const list = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : [])

/** The workspace is written by browsers, so it is read defensively: broken entries are skipped. */
export function stationConfigs(state: Pick<State, 'workspace'>): StationConfig[] {
  const raw = (state.workspace as Workspace | undefined)?.settings?.stations
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>([MAIN_STATION])
  const stations: StationConfig[] = []
  const brandIds = brandConfigs(state).map(brand => brand.id)
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const source = item as Record<string, unknown>
    const id = text(source.id)
    const name = text(source.name).slice(0, 40)
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    stations.push({
      id,
      name,
      categories: list(source.categories).map(category => category.toLowerCase()),
      // A restaurant that no longer exists is dropped; with none left the station cooks for every restaurant.
      brands: list(source.brands).filter(brand => brandIds.includes(brand)),
      serveNow: source.serveNow === true,
      staff: list(source.staff),
    })
  }
  return stations
}

/**
 * The station that cooks a dish of that category and restaurant, or undefined for the main kitchen.
 * Most exact first: a station naming both the category and the restaurant, then one naming the category for
 * every restaurant, then one that takes a whole restaurant (restaurants chosen, no categories).
 * The same rule is in the admin screens (frontend/src/admin/stations.ts).
 */
export function stationFor(stations: StationConfig[], category: string, brand: string): StationConfig | undefined {
  const wanted = category.trim().toLowerCase()
  const cooks = stations.filter(station => station.categories.includes(wanted))
  return (
    cooks.find(station => station.brands.includes(brand)) ??
    cooks.find(station => !station.brands.length) ??
    stations.find(station => !station.categories.length && station.brands.includes(brand))
  )
}

/**
 * Returns a function giving the station of an ordered dish. The dish's own station (set on the menu item) wins,
 * then the station for its category and restaurant; anything else goes to the main station so no dish is ever
 * left off a screen.
 */
export function stationResolver(state: Pick<State, 'workspace'>): (line: { id: number; name: string }) => string {
  const stations = stationConfigs(state)
  const menu = (state.workspace as Workspace | undefined)?.records?.menu
  if (!stations.length || !Array.isArray(menu)) return () => MAIN_STATION
  const brandOf = brandResolver(state)
  const records = menu.filter(
    (record): record is { id: unknown; archived?: unknown; values: Record<string, unknown> } =>
      Boolean(record) && typeof record === 'object' && typeof (record as { values?: unknown }).values === 'object' && (record as { values?: unknown }).values !== null
  )
  return line => {
    const wanted = line.name.trim().toLowerCase()
    const record = records.find(r => Number(r.id) === line.id) ?? records.find(r => !r.archived && text(r.values.name).toLowerCase() === wanted)
    if (!record) return MAIN_STATION
    const own = text(record.values.station)
    if (own && stations.some(station => station.id === own)) return own
    return stationFor(stations, text(record.values.category), brandOf(line))?.id ?? MAIN_STATION
  }
}

/**
 * Stations a person may work on; null means every station. Owners, managers and kitchen logins that are not
 * put on any station (head chef / pass) see everything. Everyone may handle dishes without a station.
 */
export function actorStations(state: Pick<State, 'workspace'>, actor: Actor): Set<string> | null {
  if (actor.role !== 'kitchen') return null
  const mine = stationConfigs(state)
    .filter(station => station.staff.includes(actor.id))
    .map(station => station.id)
  return mine.length ? new Set([...mine, MAIN_STATION]) : null
}
