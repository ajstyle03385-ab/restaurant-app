import { z } from 'zod'
export type Field = { key: string; label: string; type?: 'text' | 'number' | 'date' | 'time' | 'email'; options?: string[]; optional?: boolean; min?: number; step?: string }
export type Module = { id: string; title: string; singular: string; description: string; fields: Field[] }
const name = { key: 'name', label: 'Name' }
const phone = { key: 'phone', label: 'Phone', optional: true }
const notes = { key: 'notes', label: 'Notes', optional: true }
const amount = { key: 'amount', label: 'Amount (Rs)', type: 'number' as const, min: 0.01, step: '0.01' }
const date = { key: 'date', label: 'Date', type: 'date' as const }
export const modules: Module[] = [
  { id: 'menu', title: 'Menu', singular: 'menu item', description: 'Prices and availability are shared with the POS. Existing orders keep their original prices.', fields: [name,{key:'category',label:'Category'},{key:'price',label:'Price (Rs)',type:'number',min:0,step:'0.01'},{key:'detail',label:'Description',optional:true},{key:'available',label:'Availability',options:['Available','Unavailable']}] },
  { id: 'tables', title: 'Tables', singular: 'table', description: 'Maintain table numbers and capacity. Active POS orders determine occupancy.', fields: [name,{key:'seats',label:'Seats',type:'number',min:1},{key:'area',label:'Area',options:['Main hall','Family area','Outdoor']}] },
  { id: 'reservations', title: 'Reservations', singular: 'reservation', description: 'Record bookings and arrival status. A booked table shows its booking on the waiter and POS screens.', fields: [name,phone,date,{key:'time',label:'Time',type:'time'},{key:'guests',label:'Guests',type:'number',min:1},{key:'table',label:'Table number'},{key:'status',label:'Status',options:['Requested','Booked','Arrived','Cancelled']},notes] },
  { id: 'inventory', title: 'Inventory', singular: 'ingredient', description: 'Simple manual stock counts. Deliveries, issues to the kitchen and approvals are in the Store.', fields: [name,{key:'unit',label:'Unit',options:['lb','oz','gallon','fl oz','piece','pack']},{key:'quantity',label:'On hand',type:'number',min:0,step:'0.001'},{key:'minimum',label:'Low-stock threshold',type:'number',min:0,step:'0.001'},notes] },
  { id: 'suppliers', title: 'Suppliers', singular: 'supplier', description: 'Keep supplier contact details in one place.', fields: [name,phone,{key:'address',label:'Address',optional:true},notes] },
  { id: 'purchases', title: 'Purchases', singular: 'purchase', description: 'A simple register of purchase invoices and whether they are paid. Stock received is recorded in the Store.', fields: [{key:'name',label:'Invoice / reference'},{key:'supplier',label:'Supplier'},date,amount,{key:'status',label:'Payment status',options:['Unpaid','Paid']},notes] },
  {
    id: 'customers',
    title: 'Customers & Memberships',
    singular: 'customer member',
    description: 'Registered restaurant members, loyalty tiers, birthdays, and past order preferences synced with Waiter Tablets & Cashier.',
    fields: [
      { key: 'memberId', label: 'Member ID' },
      name,
      { key: 'phone', label: 'Phone / WhatsApp' },
      { key: 'tier', label: 'Membership Tier', options: ['Regular', 'Silver', 'Gold', 'VIP Platinum'] },
      { key: 'birthday', label: 'Birthday', type: 'date', optional: true },
      { key: 'points', label: 'Loyalty Points', type: 'number', min: 0, optional: true },
      { key: 'address', label: 'Favorite Dish / Address', optional: true },
      { key: 'offers', label: 'WhatsApp offers', options: ['Yes', 'No'], optional: true },
      notes,
    ],
  },
  { id: 'expenses', title: 'Expenses', singular: 'expense', description: 'Track operating expenses separately from purchases. Reports use these entries.', fields: [{key:'name',label:'Expense description'},{key:'category',label:'Category',options:['Rent','Utilities','Salaries','Maintenance','Other']},date,amount,notes] },
  { id: 'staff', title: 'Staff directory', singular: 'staff profile', description: 'Directory only: adding a profile does not create a login or change server permissions.', fields: [name,phone,{key:'role',label:'Role',options:['Manager','Cashier','Waiter','Kitchen']},{key:'shift',label:'Shift',options:['Morning','Evening','Full day']},notes] },
]
export const recordSchema = z.object({ id: z.string(), archived: z.boolean().default(false), values: z.record(z.string()) })
export type Entry = z.infer<typeof recordSchema>
export const TIME_ZONES = ['Asia/Karachi','Asia/Dubai','Asia/Riyadh','Europe/London','America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Phoenix','America/Anchorage','Pacific/Honolulu'] as const
/** A tax the cashier can put on bills: GST, service charge, card fee… set up by the admin. */
export const taxPresetSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(40),
  kind: z.enum(['percent', 'fixed']),
  value: z.number().positive().max(1_000_000),
  /** Payment methods it applies to. */
  methods: z.array(z.enum(['Cash', 'Card', 'Online'])).min(1),
  /** Ticked automatically on every bill; the cashier can still untick it. */
  auto: z.boolean().default(true),
})
export type TaxPreset = z.infer<typeof taxPresetSchema>
/** A part of the kitchen with its own KDS screen: Pizza, Grill, Bar… set up by the admin. */
export const stationSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(40),
  /** Menu categories cooked here. A category belongs to one station only. */
  categories: z.array(z.string().max(250)).max(100).default([]),
  /** Waiter is told to serve these as soon as they are ready (drinks), not together with the rest. */
  serveNow: z.boolean().default(false),
  /** Ids of the kitchen logins that work on this station; they only see this station's dishes. */
  staff: z.array(z.string().max(80)).max(50).default([]),
  /**
   * Restaurants sharing the place whose dishes are cooked here; empty means all of them. With restaurants chosen
   * and no categories, the station takes every dish of those restaurants.
   */
  brands: z.array(z.string().max(60)).max(6).default([]),
})
export type Station = z.infer<typeof stationSchema>
/**
 * A restaurant sharing this place with another ("brand"): same tables, waiters and cash drawer, but its own
 * menu, logo, bill heading and accounts. With fewer than two, the place is simply one restaurant.
 */
export const brandSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(60),
  /** Small image as a data URL: on the menu tab and on this restaurant's bills. */
  logo: z.string().max(400_000).optional(),
  address: z.string().max(250).optional(),
  phone: z.string().max(40).optional(),
  /** Last line on this restaurant's bills. */
  receiptFooter: z.string().max(160).optional(),
  /** Colour of its menu tab and name tags, as #rrggbb. Unset: the app's own colour. */
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
})
export type Brand = z.infer<typeof brandSchema>
export const settingsSchema = z.object({ name: z.string().trim().min(1).max(100), phone: z.string().max(40), address: z.string().max(250), tagline: z.string().max(80).optional(), /** Logo as a small image (data URL), shown in the top bar and printed on bills. */ logo: z.string().max(400_000).optional(), /** Last line on printed bills, e.g. "Thank you, come again". */ receiptFooter: z.string().max(160).optional(), timeZone: z.enum(TIME_ZONES).default('Asia/Karachi'), currency: z.literal('PKR').optional(), taxes: z.array(taxPresetSchema).max(10).optional(), stations: z.array(stationSchema).max(20).optional(), brands: z.array(brandSchema).max(6).optional() })
export const dataSchema = z.object({ version: z.literal(1), records: z.record(z.array(recordSchema)), settings: settingsSchema, demoSeedVersion: z.number().int().optional() })
export type AdminData = z.infer<typeof dataSchema>
export const dataKey = 'restaurant-admin-us-v1'
export const orderKey = 'restaurant-orders-us-v1'
export const orderSchema = z.object({
  id: z.string(),
  created: z.string().datetime(),
  mode: z.enum(['Dine-in', 'Takeaway']),
  table: z.string(),
  note: z.string(),
  lines: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      price: z.number().nonnegative(),
      qty: z.number().int().positive(),
      modifier: z.string().optional(),
      priority: z.boolean().optional(),
      /** Kitchen station, stamped by the server when the dish is ordered. */
      station: z.string().optional(),
      /** The restaurant the dish belongs to, when several share the place. Stamped by the server. */
      brand: z.string().optional(),
    })
  ),
  /** Progress per kitchen station; the order's own status is worked out from these by the server. */
  stations: z
    .record(
      z.object({
        name: z.string(),
        status: z.enum(['New', 'Preparing', 'Ready']),
        serveNow: z.boolean().optional(),
        preparingAt: z.string().optional(),
        readyAt: z.string().optional(),
        pickedUpAt: z.string().optional(),
      })
    )
    .optional(),
  total: z.number().nonnegative(),
  status: z.enum(['New', 'Preparing', 'Ready', 'Completed']),
  waiterId: z.string().optional(),
  waiterName: z.string().optional(),
  /** Role of the person who sent the order, and the name of the device it was sent from. */
  waiterRole: z.string().optional(),
  device: z.string().optional(),
  preparingAt: z.string().optional(),
  readyAt: z.string().optional(),
  servedAt: z.string().optional(),
  paidAt: z.string().optional(),
  billRequested: z.boolean().optional(),
  billRequestedAt: z.string().optional(),
  billPrintedAt: z.string().optional(),
  readyItems: z.array(z.number()).optional(),
  /** Dishes the kitchen rang the bell for ("take this now"): line id → when it was last rung. */
  calls: z.record(z.string()).optional(),
  priority: z.enum(['Normal', 'Rush', 'VIP']).optional(),
  guests: z.number().int().positive().optional(),
  customerId: z.string().optional(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  membershipTier: z.enum(['Regular', 'Silver', 'Gold', 'VIP Platinum']).optional(),
  membershipDiscount: z.number().optional(),
})
export type Order = z.infer<typeof orderSchema>
export const orderListSchema = z.array(orderSchema)
/** A cancelled order as the server keeps it: the order plus who cancelled it, when, why and at what kitchen stage. */
export const cancelledOrderSchema = z.object({
  order: orderSchema,
  reason: z.string(),
  cancelledAt: z.string(),
  by: z.string(),
  byRole: z.string(),
  stage: z.enum(['New', 'Preparing', 'Ready', 'Completed']),
})
export type CancelledOrder = z.infer<typeof cancelledOrderSchema>
/** Original US sample prices, used once to move an untouched sample menu to rupees. */
const usSamplePrices: Record<string, [string, string]> = { 'Classic Cheeseburger':['14.50','1250'], 'Grilled Salmon':['24.00','3200'], 'BBQ Chicken Wings':['12.00','950'], 'Margherita Pizza':['17.50','1650'], 'Crispy Chicken Sandwich':['13.50','1100'], 'French Fries':['5.00','450'], 'Caesar Salad':['11.00','850'], 'House Lemonade':['4.50','350'], 'Iced Coffee':['4.00','450'] }
const usSampleAmounts: Record<string, [string, string]> = { 'demo-purchases-0':['185.50','42000'], 'demo-purchases-1':['260.00','68500'], 'demo-expenses-0':['95.00','18500'], 'demo-expenses-1':['75.00','6500'] }
const initialMenu = [ ['Classic Cheeseburger','Burgers','1250','Beef patty, cheddar, lettuce and tomato'],['Grilled Salmon','Entrees','3200','Seasonal vegetables and lemon butter'],['BBQ Chicken Wings','Starters','950','Six wings with ranch dressing'],['Margherita Pizza','Pizza','1650','Mozzarella, tomato and fresh basil'],['Crispy Chicken Sandwich','Sandwiches','1100','Pickles and house sauce'],['French Fries','Sides','450','Sea salt · regular'],['Caesar Salad','Salads','850','Romaine, Parmesan and croutons'],['House Lemonade','Beverages','350','Fresh lemon · chilled'],['Iced Coffee','Beverages','450','Cold brew over ice'] ]
export function initialData(): AdminData { return {version:1, settings:{name:'Bonwei',phone:'',address:'',timeZone:'Asia/Karachi',currency:'PKR'},records:{menu:initialMenu.map(([name,category,price,detail],i)=>({id:String(i+1),archived:false,values:{name,category,price,detail,available:'Available'}})),tables:Array.from({length:12},(_,i)=>({id:'table-'+(i+1),archived:false,values:{name:String(i+1).padStart(2,'0'),seats:'4',area:'Main hall'}}))}} }
export function validateEntry(module: Module, values: Record<string,string>): string | null {
  for(const field of module.fields){const value=values[field.key]?.trim()??'';if(!value&&!field.optional)return field.label+' is required.';if(value.length>250)return field.label+' must be under 250 characters.';if(field.options&&value&&!field.options.includes(value))return 'Choose a valid '+field.label.toLowerCase()+'.';if(field.type==='number'&&value&&(!Number.isFinite(Number(value))||Number(value)<(field.min??0)||(field.step===undefined&&!Number.isInteger(Number(value)))))return 'Enter a valid '+field.label.toLowerCase()+'.';if(field.type==='date'&&value&&!/^\d{4}-\d{2}-\d{2}$/.test(value))return 'Enter a valid date.';if(field.type==='time'&&value&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return 'Enter a valid time.';}
  return null
}
/** Pakistani rupees, e.g. "Rs 1,250" (paisa shown only when present). */
// Built once: making a number or date formatter is slow, and lists of a thousand orders ask for thousands.
const wholeRupees=new Intl.NumberFormat('en-PK',{minimumFractionDigits:0,maximumFractionDigits:2})
const rupeesAndPaisa=new Intl.NumberFormat('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2})
export const money=(n:number)=>{const value=Math.round(n*100)/100;const sign=value<0?'-':'';const abs=Math.abs(value);return sign+'Rs '+(Number.isInteger(abs)?wholeRupees:rupeesAndPaisa).format(abs)}

/**
 * One-time move of an older US/dollar workspace to rupees and Pakistan time. Only untouched sample prices are
 * converted; anything the owner typed is kept as it is. Returns the same object once already converted.
 */
export function ensurePkrWorkspace(data: AdminData): AdminData {
  if (data.settings.currency === 'PKR') return data
  const convert = (entries: Entry[] | undefined, pick: (e: Entry) => [string, string] | undefined, key: string) =>
    (entries || []).map(e => {
      const pair = pick(e)
      return pair && Number(e.values[key]) === Number(pair[0]) ? { ...e, values: { ...e.values, [key]: pair[1] } } : e
    })
  const usZone = data.settings.timeZone.startsWith('America/') || data.settings.timeZone.startsWith('Pacific/')
  return {
    ...data,
    settings: { ...data.settings, currency: 'PKR', timeZone: usZone ? 'Asia/Karachi' : data.settings.timeZone },
    records: {
      ...data.records,
      menu: convert(data.records.menu, e => usSamplePrices[e.values.name], 'price'),
      purchases: convert(data.records.purchases, e => usSampleAmounts[e.id], 'amount'),
      expenses: convert(data.records.expenses, e => usSampleAmounts[e.id], 'amount'),
    },
  }
}
// The restaurant's calendar day of a moment. Every list asks this for every order on every redraw, so the
// formatter is built once per time zone and each answer is remembered.
let dayFormat:{zone:string;maker:Intl.DateTimeFormat}|null=null
const dayOf=new Map<string,string>()
export const localDate=(date:string)=>{
  const timeZone=restaurantTimeZone()
  if(!dayFormat||dayFormat.zone!==timeZone){dayFormat={zone:timeZone,maker:new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'})};dayOf.clear()}
  const known=dayOf.get(date)
  if(known!==undefined)return known
  const day=dayFormat.maker.format(new Date(date))
  if(dayOf.size>50000)dayOf.clear()
  dayOf.set(date,day)
  return day
}

// Reports ask for the time zone once per order, thousands of times per screen: the saved workspace is read
// again at most every two seconds instead of being parsed on every call.
let zone = { value: 'Asia/Karachi', readAt: 0 }
export function restaurantTimeZone(): string {
  const now = Date.now()
  if (now - zone.readAt < 2000) return zone.value
  let value = 'Asia/Karachi'
  try {
    const held = workspaceInHand()
    if (held) value = settingsSchema.shape.timeZone.parse(held.settings.timeZone)
  } catch {
    value = 'Asia/Karachi'
  }
  zone = { value, readAt: now }
  return value
}
/** The time zone is read again on the next call (the workspace was just saved or received). */
export function forgetTimeZone() { zone.readAt = 0 }

/**
 * Orders as the server last sent them. They are kept in memory: three months of orders do not fit in the
 * browser's small storage, and a full storage must never stop a screen from refreshing. Storage only keeps a
 * copy when it fits, so a reload shows something at once.
 */
let ordersInMemory: Order[] | null = null
export function keepOrders(orders: Order[]) {
  ordersInMemory = orders
  // The copy for the next page load is written a moment later, once per burst of changes: writing the whole
  // day's orders to the browser's storage on every refresh made tablets stutter in a rush.
  if (orderStoreTimer !== null) return
  orderStoreTimer = setTimeout(() => {
    orderStoreTimer = null
    try {
      localStorage.setItem(orderKey, JSON.stringify(ordersInMemory || []))
    } catch {
      try { localStorage.removeItem(orderKey) } catch { /* storage is off */ }
    }
  }, 3000)
}
let orderStoreTimer: ReturnType<typeof setTimeout> | null = null
export const ordersInHand = () => ordersInMemory
export function forgetOrders() { ordersInMemory = null }

export function isCustomerBirthdayToday(birthday?: string): boolean {
  if (!birthday || birthday.length < 10) return false
  const todayMonthDay = localDate(new Date().toISOString()).slice(5) // MM-DD
  return birthday.slice(5, 10) === todayMonthDay
}

export function tierDiscountPercent(tier?: string, isBirthday = false): number {
  if (isBirthday) return 20
  if (tier === 'VIP Platinum') return 15
  if (tier === 'Gold') return 10
  if (tier === 'Silver') return 5
  return 0
}

/** A record id no other tablet can produce at the same moment. */
export const newId = (prefix: string) => prefix + '-' + crypto.randomUUID()

export function nextMemberId(customers: Entry[]): string {
  const nums = customers
    .map(c => {
      const m = (c.values.memberId || '').match(/(\d+)/)
      return m ? Number(m[1]) : 1000
    })
    .filter(n => Number.isFinite(n))
  const max = nums.length ? Math.max(...nums, 1000) : 1000
  return `MEM-${max + 1}`
}

export function buildWhatsAppUrl(phone: string, text: string): string {
  const digits = phone.replace(/[^\d]/g, '')
  const cleanPhone = digits.startsWith('0') && digits.length === 11 ? '92' + digits.slice(1) : digits
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`
}


// ---------------------------------------------------------------- the workspace this tab holds
// The menu, tables, members and settings. With dish photos it is several megabytes, so it is kept in memory
// and read (parsed) once per change, not once per screen refresh. The browser's storage is only a copy for
// the next time the page opens, and a browser allows about 5 MB there: when the workspace is bigger, the
// copy is saved without the photos, which come back from the server a moment after the page opens.

const slimKey = dataKey + ':no-photos'
let heldRaw: string | null = null
let parsedFor: string | null = null
let parsedValue: AdminData | null = null

/** The saved workspace as text, or null when this device has none. */
export function workspaceRaw(): string | null {
  if (heldRaw !== null) return heldRaw
  try {
    heldRaw = typeof localStorage === 'undefined' ? null : localStorage.getItem(dataKey)
  } catch {
    heldRaw = null
  }
  return heldRaw
}

/** Keeps a workspace for every screen of this tab, and a copy for the next page load. */
export function putWorkspaceRaw(raw: string) {
  heldRaw = raw
  zone.readAt = 0
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(dataKey, raw)
    localStorage.removeItem(slimKey)
  } catch {
    try {
      const copy = JSON.parse(raw)
      for (const item of copy?.records?.menu || []) if (item?.values?.photo) item.values.photo = ''
      localStorage.setItem(dataKey, JSON.stringify(copy))
      localStorage.setItem(slimKey, '1')
    } catch {
      // No room even without photos: this tab still works from memory.
    }
  }
}

export function forgetWorkspace() {
  heldRaw = null
  parsedFor = null
  parsedValue = null
  try {
    localStorage.removeItem(dataKey)
    localStorage.removeItem(slimKey)
  } catch {
    // Storage is unavailable; nothing to remove.
  }
}

/** The workspace, read once per change. The same object is returned until it changes: do not alter it. */
export function workspaceInHand(): AdminData | null {
  const raw = workspaceRaw()
  if (!raw) return null
  if (raw === parsedFor) return parsedValue
  let value: AdminData | null = null
  try {
    const parsed = dataSchema.safeParse(JSON.parse(raw))
    if (parsed.success) value = parsed.data
  } catch {
    value = null
  }
  parsedFor = raw
  parsedValue = value
  return value
}

if (typeof window !== 'undefined') {
  // Another tab of this browser saved: follow it, unless what it could store is the copy without photos.
  window.addEventListener('storage', event => {
    if (event.key !== dataKey) return
    if (event.newValue === null) heldRaw = null
    else if (localStorage.getItem(slimKey) !== '1') heldRaw = event.newValue
  })
}
