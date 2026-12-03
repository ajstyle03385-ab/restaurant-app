import { z } from 'zod'
import { orderSchema, type Order } from './model'
export const paymentKey='restaurant-payments-us-demo-v1'
export const paymentSchema=z.object({
  id:z.string(),
  orderId:z.string(),
  method:z.enum(['Cash','Card','Online']),
  subtotalCents:z.number().int().nonnegative().optional(),
  discountCents:z.number().int().nonnegative().optional(),
  taxCents:z.number().int().nonnegative().optional(),
  taxLines:z.array(z.object({name:z.string(),kind:z.enum(['percent','fixed']),value:z.number(),cents:z.number().int()})).optional(),
  amountCents:z.number().int().nonnegative(),
  tenderedCents:z.number().int().nonnegative(),
  changeCents:z.number().int().nonnegative(),
  reference:z.string(),
  created:z.string().datetime(),
  source:z.enum(['demo','counter']),
  /** How the bill divides between the restaurants sharing the place; missing for a single restaurant. */
  brands:z.array(z.object({id:z.string(),name:z.string(),subtotalCents:z.number().int(),discountCents:z.number().int(),taxCents:z.number().int(),amountCents:z.number().int()})).optional(),
  order:orderSchema,
  cashier:z.string()
})
export type Payment=z.infer<typeof paymentSchema>
/** Money given back on a paid bill. A bill can have several part refunds, up to what was paid. */
export const refundSchema=z.object({id:z.string(),paymentId:z.string(),orderId:z.string(),brand:z.string().optional(),method:z.enum(['Cash','Card','Online']),amountCents:z.number().int().positive(),reason:z.string(),by:z.string(),byRole:z.string(),created:z.string()})
export type Refund=z.infer<typeof refundSchema>
// Payments as the server last sent them, kept in memory for the same reason as orders (see model.ts): each one
// carries a copy of its order, so a few weeks of them do not fit in the browser's storage.
let paymentsInMemory: Payment[] | null = null
export function keepPayments(raw: unknown) {
  const parsed = z.array(paymentSchema).safeParse(raw ?? [])
  paymentsInMemory = parsed.success ? parsed.data : []
  // The copy for the next page load is written a moment later, and once however many payments arrive in a
  // rush: writing hundreds of payments to the browser's storage on every refresh made tablets stutter.
  latestRaw = raw ?? []
  if (storeTimer === null) {
    storeTimer = setTimeout(() => {
      storeTimer = null
      try {
        localStorage.setItem(paymentKey, JSON.stringify(latestRaw))
      } catch {
        try { localStorage.removeItem(paymentKey) } catch { /* storage is off */ }
      }
    }, 3000)
  }
}
let latestRaw: unknown = []
let storeTimer: ReturnType<typeof setTimeout> | null = null
export function forgetPayments() { paymentsInMemory = null }
export function loadPayments():Payment[]{
  if (paymentsInMemory) return paymentsInMemory
  try {
    const parsed = z.array(paymentSchema).safeParse(JSON.parse(localStorage.getItem(paymentKey)||'[]'))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}
export function toCents(value:string){if(!/^\d+(\.\d{1,2})?$/.test(value.trim()))throw new Error('Enter a valid amount with up to two decimals.');const [whole,fraction='']=value.trim().split('.');const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));if(!Number.isSafeInteger(cents)||cents>100000000)throw new Error('Amount is too large.');return cents}
export function preparePayment(order:Order,existing:Payment[],method:Payment['method'],received:string,cashier:string):Payment{if(existing.some(p=>p.orderId===order.id))throw new Error('This order is already paid. Reopen its receipt.');const amountCents=Math.round(order.total*100);if(amountCents!==order.lines.reduce((sum,line)=>sum+Math.round(line.price*100)*line.qty,0))throw new Error('Order total needs review.');const tenderedCents=method==='Cash'?toCents(received):amountCents;if(tenderedCents<amountCents)throw new Error('Insufficient cash received.');return paymentSchema.parse({id:crypto.randomUUID(),orderId:order.id,method,amountCents,tenderedCents,changeCents:tenderedCents-amountCents,reference:method==='Cash'?'Cash demo':'DEMO-'+crypto.randomUUID().slice(0,8),created:new Date().toISOString(),source:'demo',order:structuredClone(order),cashier})}
