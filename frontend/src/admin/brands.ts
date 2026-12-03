import { builtInLogo } from './brand-logos'
import type { CSSProperties } from 'react'
import type { AdminData, Brand } from './model'

/** Colours a restaurant's menu tab and name tags can take; each is dark enough for white text on it. */
export const BRAND_COLORS = [
  { name: 'Maroon', value: '#8b1e3f' },
  { name: 'Green', value: '#1e7a46' },
  { name: 'Blue', value: '#1f5fa8' },
  { name: 'Orange', value: '#b45309' },
  { name: 'Purple', value: '#6b3fa0' },
  { name: 'Teal', value: '#0f766e' },
] as const

/**
 * The restaurant's own colour for one element and everything in it: the screens' styles read --brand and its
 * soft tints, so setting them here recolours a tab, logo or chip. Nothing when the restaurant has no colour.
 */
export function brandStyle(brand: Pick<Brand, 'color'> | undefined): CSSProperties | undefined {
  if (!brand?.color) return undefined
  return {
    '--brand': brand.color,
    '--brand-strong': `color-mix(in srgb, ${brand.color} 80%, black)`,
    '--brand-soft': `color-mix(in srgb, ${brand.color} 9%, white)`,
    '--brand-soft-2': `color-mix(in srgb, ${brand.color} 20%, white)`,
  } as CSSProperties
}

/**
 * Restaurants sharing one place ("brands"): the same tables, waiters, kitchen and cash drawer, each with its
 * own menu, logo, bill heading and accounts. Helpers for the screens; the server has the same rules in
 * backend/src/brands.ts and stamps the restaurant on every ordered dish.
 */

/** The restaurants of this place, or an empty list while it runs as a single restaurant (fewer than two set up). */
export function brandsOf(settings: AdminData['settings']): Brand[] {
  const brands = settings.brands || []
  // Bonwei and Pavé Cafe carry their own logo even when none was uploaded.
  return brands.length >= 2 ? brands.map(brand => (brand.logo ? brand : { ...brand, logo: builtInLogo(brand.name) || undefined })) : []
}

/** Which restaurant a menu item belongs to: the one set on it, or the first for an item that was never given one. */
export function brandOfItem(brands: Brand[], values: Record<string, string | undefined>): Brand | undefined {
  if (!brands.length) return undefined
  return brands.find(brand => brand.id === values.brand) || brands[0]
}

/** The restaurants that have dishes on an order, in the place's own order. */
export function brandsOnOrder(brands: Brand[], lines: { brand?: string }[]): Brand[] {
  if (!brands.length) return []
  const used = new Set(lines.map(line => line.brand || brands[0].id))
  return brands.filter(brand => used.has(brand.id))
}

/** A short unique id for a new restaurant, from its name. */
export function newBrandId(name: string, taken: string[]): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'restaurant'
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}
