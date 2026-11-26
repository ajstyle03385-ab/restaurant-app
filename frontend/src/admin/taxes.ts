import type { TaxPreset } from './model'

export type BillTax = { name: string; kind: 'percent' | 'fixed'; value: number }
export type TaxLine = BillTax & { cents: number }

export const taxLabel = (tax: BillTax) => `${tax.name} (${tax.kind === 'percent' ? tax.value + '%' : 'Rs ' + tax.value.toLocaleString()})`

/** Same rule as the server: percent taxes on the amount after discount, fixed taxes added as they are. */
export function computeTaxLines(taxableCents: number, taxes: BillTax[]): TaxLine[] {
  return taxes.map(tax => ({
    ...tax,
    cents: tax.kind === 'percent' ? Math.round((taxableCents * tax.value) / 100) : Math.round(tax.value * 100),
  }))
}

export const appliesTo = (tax: TaxPreset, method: string) => (tax.methods as string[]).includes(method)
