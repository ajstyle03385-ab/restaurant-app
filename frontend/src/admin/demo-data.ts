import { orderKey, workspaceInHand, putWorkspaceRaw, orderListSchema, initialData, localDate, ensurePkrWorkspace, ordersInHand, type AdminData, type Entry, type Order } from './model'

const version = 3

export function seedDemoWorkspace(data: AdminData, orders: Order[], now = new Date()): { data: AdminData; orders: Order[] } {
  if (data.demoSeedVersion === version) return { data, orders }
  const date = localDate(now.toISOString())
  const todayMonthDay = date.slice(5) // MM-DD so birthday is ALWAYS today for demo member MEM-1001!

  const samples: Record<string, Record<string, string>[]> = {
    reservations: [
      { name: 'Ahmed Khan (MEM-1001)', phone: '03098130583', date, time: '19:30', guests: '4', table: '04', status: 'Booked', notes: 'VIP Platinum Member · Birthday table setup' },
      { name: 'Sara Ali (MEM-1002)', phone: '+923219876543', date, time: '20:00', guests: '6', table: '08', status: 'Booked', notes: 'Gold Member · Window seating' },
    ],
    inventory: [
      { name: 'Demo · Long-grain rice', unit: 'lb', quantity: '25', minimum: '10', notes: 'Sample stock count' },
      { name: 'Demo · Chicken', unit: 'lb', quantity: '3', minimum: '5', notes: 'Sample low-stock alert' },
      { name: 'Demo · Cooking oil', unit: 'gallon', quantity: '12', minimum: '5', notes: 'Sample stock count' },
      { name: 'Demo · Bread flour', unit: 'lb', quantity: '4', minimum: '8', notes: 'Sample low-stock alert' },
    ],
    suppliers: [
      { name: 'Demo · Fresh Foods Supply', phone: '', address: 'Sample supplier address', notes: 'Demo record · poultry and vegetables' },
      { name: 'Demo · Pantry Wholesale', phone: '', address: 'Sample wholesale address', notes: 'Demo record · rice, flour and oil' },
    ],
    purchases: [
      { name: 'DEMO-INV-001', supplier: 'Demo · Fresh Foods Supply', date, amount: '42000', status: 'Paid', notes: 'Sample entry only' },
      { name: 'DEMO-INV-002', supplier: 'Demo · Pantry Wholesale', date, amount: '68500', status: 'Unpaid', notes: 'Sample invoice only' },
    ],
    customers: [
      {
        memberId: 'MEM-1001',
        name: 'Ahmed Khan',
        phone: '03098130583',
        tier: 'VIP Platinum',
        birthday: `1994-${todayMonthDay}`,
        points: '480',
        address: 'Grilled Salmon & Caesar Salad',
        notes: 'VIP Platinum Member · Less spicy, loves Grilled Salmon & Iced Coffee',
      },
      {
        memberId: 'MEM-1002',
        name: 'Sara Ali',
        phone: '+923219876543',
        tier: 'Gold',
        birthday: `1997-${todayMonthDay}`,
        points: '290',
        address: 'Margherita Pizza & House Lemonade',
        notes: 'Gold Member · Prefers family area, extra cheese on pizza',
      },
      {
        memberId: 'MEM-1003',
        name: 'Usman Tariq',
        phone: '+923335551122',
        tier: 'Silver',
        birthday: '1992-11-20',
        points: '140',
        address: 'Classic Cheeseburger & French Fries',
        notes: 'Silver Member · No onions in burger, sauce on side',
      },
    ],
    expenses: [
      { name: 'Demo · Electricity', category: 'Utilities', date, amount: '18500', notes: 'Sample expense only' },
      { name: 'Demo · Equipment repair', category: 'Maintenance', date, amount: '6500', notes: 'Sample expense only' },
    ],
    staff: [
      { name: 'Demo · Cashier', phone: '', role: 'Cashier', shift: 'Morning', notes: 'Directory sample' },
      { name: 'Demo · Waiter', phone: '', role: 'Waiter', shift: 'Evening', notes: 'Directory sample' },
      { name: 'Demo · Chef', phone: '', role: 'Kitchen', shift: 'Full day', notes: 'Directory sample' },
      { name: 'Demo · Manager', phone: '', role: 'Manager', shift: 'Full day', notes: 'Directory sample' },
    ],
    messages: [
      {
        id: 'msg-seed-03098130583',
        memberId: 'MEM-1001',
        customerName: 'Ahmed Khan',
        phone: '03098130583',
        type: 'Auto Birthday Wish',
        discount: 'Birthday',
        text: '🎂 Happy Birthday! Wishing you a wonderful celebration from Bonwei! Visit us today with Member ID MEM-1001 for your special 20% Birthday treat.',
        sentAt: new Date().toISOString(),
        sentBy: 'Auto Birthday System (No Allow)',
      },
    ],
  }

  const records = { ...data.records }
  for (const [module, rows] of Object.entries(samples)) {
    const existing = (records[module] || []).filter(
      e => !e.id.startsWith('demo-customers-') && e.values.memberId !== 'MEM-1001'
    )
    const additional: Entry[] = rows
      .map((values, index) => ({
        id: 'demo-' + module + '-' + index,
        archived: false,
        values,
      }))
      .filter(entry => !existing.some(item => item.id === entry.id || (entry.values.memberId && item.values.memberId === entry.values.memberId)))
    records[module] = [...additional, ...existing]
  }

  const tables = (records.tables || []).filter(item => !item.archived)
  const menu = (records.menu || []).filter(item => !item.archived && item.values.available === 'Available')
  const sampleCustomers = [
    { customerId: 'MEM-1001', customerName: 'Ahmed Khan', customerPhone: '03098130583', membershipTier: 'VIP Platinum' as const, membershipDiscount: 20 },
    { customerId: 'MEM-1002', customerName: 'Sara Ali', customerPhone: '+923219876543', membershipTier: 'Gold' as const, membershipDiscount: 10 },
    { customerId: 'MEM-1003', customerName: 'Usman Tariq', customerPhone: '+923335551122', membershipTier: 'Silver' as const, membershipDiscount: 5 },
    { customerId: 'MEM-1001', customerName: 'Ahmed Khan', customerPhone: '03098130583', membershipTier: 'VIP Platinum' as const, membershipDiscount: 15 },
  ]

  const samplesOrders: Order[] = menu.length
    ? (['New', 'Preparing', 'Ready', 'Completed'] as Order['status'][]).map((status, index) => {
        const item = menu[index % menu.length]
        const secondItem = menu[(index + 1) % menu.length]
        const qty = (index % 2) + 1
        const dineIn = index !== 2 && tables.length > 0
        const table = dineIn ? tables[index % tables.length].values.name : ''
        const cust = sampleCustomers[index % sampleCustomers.length]
        const lines = [
          { id: Number(item.id), name: item.values.name, price: Number(item.values.price), qty },
          ...(secondItem && secondItem.id !== item.id
            ? [{ id: Number(secondItem.id), name: secondItem.values.name, price: Number(secondItem.values.price), qty: 1 }]
            : []),
        ]
        return {
          id: 'demo' + (index + 1) + '-sample-order',
          created: new Date(now.getTime() - (index + 1) * 18 * 60000).toISOString(),
          mode: dineIn ? 'Dine-in' : 'Takeaway',
          table,
          note: index === 0 ? 'Less spicy, please.' : index === 2 ? 'Pack sauces separately.' : 'VIP member preference.',
          lines,
          total: lines.reduce((s, l) => s + l.price * l.qty, 0),
          status,
          ...cust,
        }
      })
    : []

  const upgradedOrders = orders.map((o, idx) => {
    if (!o.customerId && o.id.startsWith('demo')) {
      return { ...o, ...sampleCustomers[idx % sampleCustomers.length] }
    }
    return o
  })

  return {
    data: { ...data, records, demoSeedVersion: version },
    orders: [...upgradedOrders, ...samplesOrders.filter(order => !upgradedOrders.some(item => item.id === order.id))],
  }
}

/**
 * Sample members, bookings and DEMO orders are only for the demo install. A real restaurant starts with
 * its own empty menu and never gets sample records. Auth.tsx switches this on when the server says "demo".
 */
let sampleData = false
export function setSampleData(on: boolean) {
  sampleData = on
}

let branchName = ''
/** The branch's name as the owner gave it in Branches; a new branch carries it until its own settings are saved. */
export function setBranchName(name: string) {
  branchName = name.trim().slice(0, 100)
}

/** What a new restaurant starts with: nothing. The owner adds the tables, the menu, the stations and the staff. */
function emptyRestaurant(): AdminData {
  const start = initialData()
  return { ...start, settings: { ...start.settings, name: branchName || 'Bonwei' }, records: { ...start.records, menu: [], tables: [] } }
}

export function loadDemoWorkspace() {
  let data: AdminData = sampleData ? initialData() : emptyRestaurant()
  try {
    // Read once per change: the same object comes back until the workspace changes, so a screen that
    // refreshes every few seconds does not redraw (or re-read megabytes of menu) for nothing.
    const held = workspaceInHand()
    if (held) {
      data = ensurePkrWorkspace(held)
      if (data !== held) putWorkspaceRaw(JSON.stringify(data))
    }
  } catch {
    data = sampleData ? initialData() : emptyRestaurant()
  }
  let orders: Order[] = ordersInHand() || []
  try {
    const rawOrders = ordersInHand() ? null : localStorage.getItem(orderKey)
    if (rawOrders) {
      const parsedOrders = orderListSchema.safeParse(JSON.parse(rawOrders))
      if (parsedOrders.success) orders = parsedOrders.data
    }
  } catch {
    orders = []
  }
  if (!sampleData) return { data, orders }
  const seeded = seedDemoWorkspace(data, orders)
  if (data.demoSeedVersion !== version) {
    try {
      localStorage.setItem(orderKey, JSON.stringify(seeded.orders))
      putWorkspaceRaw(JSON.stringify(seeded.data))
    } catch {
      // Ignore storage quota errors
    }
  }
  return seeded
}
