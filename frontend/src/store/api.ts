export type StoreItem = {
  id: string
  name: string
  sku: string
  category: string
  unit: string
  quantity: number
  minLevel: number
  lastCostCents: number
  archived: boolean
  updatedAt: string
}

export type RequestLine = {
  itemId: string
  itemName: string
  unit: string
  qty?: number
  unitCostCents?: number
  expiry?: string
  counted?: number
  expected?: number
}

export type StoreRequest = {
  id: string
  kind: 'receive' | 'waste' | 'count'
  status: 'pending' | 'approved' | 'rejected'
  supplier: string
  invoiceNo: string
  invoiceDate: string
  note: string
  lines: RequestLine[]
  photos: string[]
  totalCents: number
  submittedBy: { id: string; name: string }
  submittedAt: string
  reviewedBy?: { id: string; name: string }
  reviewedAt?: string
  reviewNote: string
}

export type Movement = {
  id: string
  itemId: string
  itemName: string
  unit: string
  type: 'receive' | 'issue' | 'waste' | 'count'
  qty: number
  balance: number
  ref: string
  department: string
  note: string
  actorName: string
  at: string
}

export type StoreData = {
  items: StoreItem[]
  requests: StoreRequest[]
  movements: Movement[]
  settings: { currency: string; alerts: AlertSettings }
  currencies: string[]
  permissions: { approve: boolean; settings: boolean }
  whatsapp: { mode: 'live' | 'demo'; log: AlertLog[] }
}

export type AlertSettings = { branch: string; numbers: string[]; approvals: boolean; lowStock: boolean }
export type AlertLog = { id: string; at: string; event: string; recipient: string; mode: string; status: string; message: string; error: string }

/** Opens WhatsApp (app or web) with the message typed in, ready to send — works with no WhatsApp Business setup. */
export const whatsappLink = (number: string, text: string) => `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
export const showNumber = (digits: string) => '+' + digits

export const UNITS = ['kg', 'g', 'l', 'ml', 'piece', 'pack', 'box', 'dozen', 'tray', 'bottle', 'can', 'bag', 'carton', 'lb', 'oz', 'gallon']
export const CATEGORIES = ['Meat & Poultry', 'Seafood', 'Vegetables', 'Fruit', 'Dairy', 'Dry & Grains', 'Spices', 'Oil & Sauces', 'Bakery', 'Beverages', 'Packaging', 'Cleaning', 'General']
export const DEPARTMENTS = ['Kitchen', 'Tandoor', 'BBQ', 'Bar / Juice', 'Bakery', 'Cafe', 'Front of house', 'Other']

export async function storeApi<T = unknown>(path: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/auth/store/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const data = await response.json().catch(() => ({ error: 'Server unavailable. Check your connection.' }))
  if (!response.ok) throw new Error(data.error || 'Unable to reach the store server.')
  return data as T
}

export const photoUrl = (id: string) => '/api/auth/store/uploads/' + encodeURIComponent(id)

/**
 * Shrinks a phone camera photo (often 4–12 MB) to a sharp, readable ~300–700 KB JPEG before upload,
 * so invoices go through quickly even on slow mobile data.
 */
export async function compressPhoto(file: File, maxSide = 1800, quality = 0.82): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error(file.name + ' is not a photo.')
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser can not prepare photos.')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob) throw new Error('Could not prepare ' + file.name + '.')
  return blob
}

export async function uploadPhoto(file: File): Promise<string> {
  const blob = await compressPhoto(file)
  const response = await fetch('/api/auth/store/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg' },
    body: blob,
    credentials: 'same-origin',
  })
  const data = await response.json().catch(() => ({ error: 'Upload failed. Check your connection.' }))
  if (!response.ok) throw new Error(data.error || 'Upload failed.')
  return data.id as string
}

export function moneyFormatter(currency: string) {
  let format: Intl.NumberFormat
  try {
    format = new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 })
  } catch {
    format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
  }
  return (amountCents: number) => format.format(amountCents / 100)
}

export const qtyText = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 3 })
export const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
/** Local calendar date (YYYY-MM-DD), optionally some days ahead. */
export const today = (addDays = 0) => {
  const d = new Date()
  d.setDate(d.getDate() + addDays)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function stockLevel(item: StoreItem): 'out' | 'low' | 'ok' {
  if (item.quantity <= 0) return 'out'
  if (item.minLevel > 0 && item.quantity <= item.minLevel) return 'low'
  return 'ok'
}

/** Price change of more than 10% against the last approved cost — worth a second look before approving. */
export function priceChange(line: RequestLine, item?: StoreItem): number | null {
  if (!item || !item.lastCostCents || line.unitCostCents === undefined) return null
  const change = (line.unitCostCents - item.lastCostCents) / item.lastCostCents
  return Math.abs(change) >= 0.1 ? change : null
}

export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const escape = (value: string | number) => {
    const text = String(value)
    // Guard against spreadsheet formula injection.
    const safe = /^[=+\-@]/.test(text) && Number.isNaN(Number(text)) ? "'" + text : text
    return /[",\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe
  }
  const csv = '﻿' + rows.map(row => row.map(escape).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
