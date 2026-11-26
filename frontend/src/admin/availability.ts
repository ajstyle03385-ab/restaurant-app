import { useSyncExternalStore } from 'react'
import { serviceRequest, subscribeRealtime } from './service'

/**
 * Live "86 board" shared by every station: dishes the kitchen or store marked as running low or finished.
 * One poller per browser tab (every 8 s) plus instant refresh on realtime events.
 */
export type Availability = {
  itemId: number
  name: string
  status: 'low' | 'out'
  portions?: number
  reason: string
  by: string
  byRole: string
  at: string
}

export const MANAGE_AVAILABILITY_ROLES = ['owner', 'manager', 'kitchen', 'store']
export const QUICK_REASONS = ['Ingredient finished', 'Ran out for today', 'Quality issue', 'Equipment problem', 'Waiting for store delivery']

let current: Availability[] = []
let started = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(listener => listener())

async function fetchNow() {
  try {
    const data = await serviceRequest('menu/availability')
    if (Array.isArray(data.availability)) {
      current = data.availability
      emit()
    }
  } catch {
    // signed out or offline: keep the last known board
  }
}

function start() {
  if (started || typeof window === 'undefined') return
  started = true
  void fetchNow()
  window.setInterval(() => void fetchNow(), 8000)
  subscribeRealtime(event => {
    if (event.type === 'menu:availability' || event.type === 'order:created' || event.type === 'order:items-added') void fetchNow()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  start()
  return () => {
    listeners.delete(listener)
  }
}

export function useAvailability(): Availability[] {
  return useSyncExternalStore(subscribe, () => current, () => current)
}

export function availabilityMap(list: Availability[]) {
  return new Map(list.map(entry => [entry.itemId, entry]))
}

export async function updateAvailability(input: { itemId: number; name: string; status: 'available' | 'low' | 'out'; portions?: number; reason?: string }) {
  const data = await serviceRequest('menu/availability', input)
  current = data.availability
  emit()
  return current
}

export const sinceText = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
