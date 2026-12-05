import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Award,
  Ban,
  Bell,
  BellRing,
  Cake,
  CheckCheck,
  ChefHat,
  Clock,
  CreditCard,
  Flame,
  Gift,
  LayoutGrid,
  MessageSquareShare,
  Minus,
  Phone,
  Plus,
  ReceiptText,
  RotateCcw,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  UserPlus,
  Users,
  UtensilsCrossed,
  Volume2,
  X,
} from 'lucide-react'
import {
  refreshOrders,
  advanceSharedOrder,
  requestSharedOrderBill,
  sendToKitchen,
  appendItemsToOrder,
  syncWorkspaceToServer,
  subscribeRealtime,
  playNotificationChime,
  pickUpStation,
  alertDevice,
  enableDeviceAlerts,
} from './admin/service'
import { orderTickets, ticketWord } from './admin/stations'
import { CancelOrderDialog } from './admin/CancelOrder'
import './admin/StationSettings.css'
import { loadDemoWorkspace } from './admin/demo-data'
import Pager from './admin/Pager'
import { usePage } from './admin/usePage'
import {
  buildWhatsAppUrl,
  putWorkspaceRaw,
  dataSchema,
  isCustomerBirthdayToday,
  money,
  nextMemberId,
  tierDiscountPercent,
  type AdminData,
  type Entry,
  type Order,
  newId,
} from './admin/model'
import { usePayments } from './admin/usePayments'
import { elapsedMinutes } from './admin/kitchen-orders'
import TableBookingBadge from './admin/TableBookingBadge'
import TableTimer from './admin/TableTimer'
import { bookingsForTable, bookingSuffix } from './admin/bookings'
import MemberForm from './admin/MemberForm'
import MemberOrders from './admin/MemberOrders'
import { memberOrders, type NewMemberValues } from './admin/members'
import './Kitchen.css'
import { availabilityMap, useAvailability } from './admin/availability'
import { brandOfItem, brandStyle, brandsOf, brandsOnOrder } from './admin/brands'
import BrandChip from './admin/BrandChip'
import { billOut, useNow } from './admin/bill-out'

const QUICK_MODIFIERS = ['Less spicy', 'Extra spicy', 'No onions', 'No garlic', 'Sauce on side', 'Kids portion', 'Serve first']
/** The restaurant tab this tablet had open last, when several restaurants share the place. */
const brandTabKey = 'restaurant-waiter-brand-tab'
/** "Bonwei and Pave Cafe", "A, B and C". */
const nameList = (names: string[]) => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1])

export default function Waiter({
  userId,
  waiterName = 'Waiter',
  management = false,
}: {
  userId?: string
  waiterName?: string
  management?: boolean
}) {
  const { payments } = usePayments()
  const board = availabilityMap(useAvailability())
  // What this tablet last received (or an empty restaurant), never the sample menu.
  const [adminData, setAdminData] = useState<AdminData>(() => loadDemoWorkspace().data)
  const [orders, setOrders] = useState<Order[]>([])
  const [allOrdersForHistory, setAllOrdersForHistory] = useState<Order[]>([])
  const [error, setError] = useState('')
  /** The order whose "cancel with a reason" dialog is open. */
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null)
  const [notice, setNotice] = useState('')
  const [sound, setSound] = useState(false)
  const [tab, setTab] = useState<'queue' | 'order' | 'floor' | 'members'>('queue')
  const [lane, setLane] = useState<'all' | 'ready' | 'served' | 'kitchen'>('all')
  const now = useNow()

  // Tablet Order Pad state
  const [mode, setMode] = useState<'Dine-in' | 'Takeaway'>('Dine-in')
  const [tableChoice, setSelectedTable] = useState('')
  const [guests, setGuests] = useState(2)
  const [priority, setPriority] = useState<'Normal' | 'Rush' | 'VIP'>('Normal')
  const [category, setCategory] = useState('All items')
  const [brandTab, setBrandTab] = useState(() => localStorage.getItem(brandTabKey) || '')
  const [search, setSearch] = useState('')
  const [note, setNote] = useState('')
  const [cart, setCart] = useState<
    { id: number; name: string; price: number; qty: number; priority?: boolean; modifier?: string }[]
  >([])
  const [appendTargetOrder, setAppendTargetOrder] = useState<Order | null>(null)
  const [busy, setBusy] = useState(false)
  const pendingId = useRef<string | null>(null)

  // Customer Membership & Lookup state on Waiter Tablet
  const [customerLookupQuery, setCustomerLookupQuery] = useState('')
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('')
  const [customDiscountPct, setCustomDiscountPct] = useState<number | null>(0)
  const [pendingDiscountPrompt, setPendingDiscountPrompt] = useState<{
    customer: Entry
    discountPct: number
    reason: string
  } | null>(null)
  const [showNewMemberForm, setShowNewMemberForm] = useState(false)
  const [lastWhatsAppLink, setLastWhatsAppLink] = useState<{ label: string; url: string } | null>(null)

  const audio = useRef<AudioContext | null>(null)
  const seen = useRef(new Set<string>())
  const primed = useRef(false)

  // Restaurants sharing this place: empty for a single restaurant, and then nothing about them shows.
  const brands = brandsOf(adminData.settings)
  const activeBrand = brands.find(brand => brand.id === brandTab) || brands[0]
  const menu = (adminData.records.menu || [])
    .filter(item => !item.archived && item.values.available === 'Available')
    .map(item => ({
      id: Number(item.id),
      name: item.values.name,
      category: item.values.category,
      price: Number(item.values.price),
      detail: item.values.detail,
      photo: item.values.photo,
      brand: brandOfItem(brands, item.values)?.id,
    }))
  // The menu and the categories of the open tab; the whole menu for a single restaurant.
  const tabMenu = activeBrand ? menu.filter(item => item.brand === activeBrand.id) : menu
  const categories = ['All items', ...new Set(tabMenu.map(item => item.category))]
  const shownCategory = categories.includes(category) ? category : 'All items'
  const shownMenu = tabMenu.filter(
    item =>
      (shownCategory === 'All items' || item.category === shownCategory) &&
      (item.name + ' ' + item.category).toLowerCase().includes(search.toLowerCase())
  )
  // On an upright tablet the order sits below a long menu: a bar at the bottom of the screen jumps to it.
  const cartBox = useRef<HTMLElement>(null)
  const cartCount = cart.reduce((sum, line) => sum + line.qty, 0)
  // The shown dishes under their category, categories in the menu's own order.
  const menuGroups = categories
    .filter(name => name !== 'All items')
    .map(name => ({ name, items: shownMenu.filter(item => item.category === name) }))
    .filter(group => group.items.length > 0)
  // Whose dish a cart line is: by the menu item, also one that is sold out or off the menu by now.
  const brandOfDish = new Map((adminData.records.menu || []).map(item => [Number(item.id), brandOfItem(brands, item.values)]))
  const lineBrand = (line: { id: number; brand?: string }) =>
    brands.find(brand => brand.id === line.brand) || brandOfDish.get(line.id) || brands[0]
  const tables = (adminData.records.tables || []).filter(item => !item.archived)
  // Tables are named by the restaurant ("01", "T1", "Terrace 2"…): the choice is only ever one that exists.
  const selectedTable = tables.some(item => item.values.name === tableChoice) ? tableChoice : tables[0]?.values.name || ''
  const customers = (adminData.records.customers || []).filter(item => !item.archived)
  const messageLogs = (adminData.records.messages || []).filter(item => !item.archived)

  const selectedCustomer = customers.find(
    c => c.values.memberId === selectedCustomerId || c.id === selectedCustomerId
  )
  const isSelectedBirthday = isCustomerBirthdayToday(selectedCustomer?.values.birthday)
  const autoMemberDiscount = selectedCustomer
    ? tierDiscountPercent(selectedCustomer.values.tier, isSelectedBirthday)
    : 0
  // Discount is 0% until explicitly Allowed via the "Allow Discount" prompt!
  const activeDiscountPct = customDiscountPct !== null ? customDiscountPct : 0

  // Every saved order of the selected customer, newest first
  const customerPastOrders = selectedCustomer ? memberOrders(allOrdersForHistory, selectedCustomer) : []

  const birthdayCustomersToday = customers.filter(c => isCustomerBirthdayToday(c.values.birthday))

  useEffect(() => {
    let alive = true
    let running = false
    const refresh = async () => {
      if (running) return
      running = true
      try {
        const all = await refreshOrders()
        if (!alive) return
        const latestWorkspace = loadDemoWorkspace()
        setAdminData(latestWorkspace.data)
        setAllOrdersForHistory(all)
        const own = all.filter(o => management || !o.waiterId || o.waiterId === userId)
        // Everything the waiter should hear about: whole orders ready, a station ready to serve now
        // (drinks), and every dish the kitchen ticks off, so the waiter always knows how far the food is.
        const news = new Map<string, { title: string; body: string; loud: boolean }>()
        for (const o of own) {
          if (o.status === 'Completed') continue
          const place = o.mode === 'Dine-in' ? 'Table ' + o.table : 'Takeaway'
          const done = new Set(o.readyItems || [])
          for (const line of o.lines) {
            // The kitchen rang the bell for this dish: loud, and loud again each time they ring.
            const rung = o.calls?.[String(line.id)]
            if (rung) {
              news.set(o.id + '!' + line.id + '@' + rung, {
                title: `PICK UP NOW · ${place}`,
                body: `${line.qty}× ${line.name} is waiting at the kitchen pass.`,
                loud: true,
              })
            }
            if (!done.has(line.id)) continue
            news.set(o.id + '#' + line.id, {
              title: `${place}: ${line.qty}× ${line.name} done`,
              body: `${done.size} of ${o.lines.length} dishes ready`,
              loud: false,
            })
          }
          if (o.status === 'Ready') {
            news.set(o.id, { title: `${place} is READY`, body: 'Pick up and serve the order.', loud: true })
            continue
          }
          for (const ticket of orderTickets(o)) {
            if (ticket.status === 'Ready' && ticket.serveNow && !ticket.pickedUpAt) {
              news.set(o.id + ':' + ticket.id, {
                title: `${place}: ${ticket.name} ready — serve now`,
                body: ticket.lines.map(l => `${l.qty}× ${l.name}`).join(', '),
                loud: true,
              })
            }
          }
        }
        // Nothing is announced on the first load, only what changes while the tablet is open.
        const arrived = primed.current ? [...news].filter(([key]) => !seen.current.has(key)).map(([, item]) => item) : []
        if (arrived.length) {
          const top = arrived.find(item => item.loud) || arrived[arrived.length - 1]
          if (sound && arrived.some(item => item.loud)) playNotificationChime('ready')
          alertDevice(top.title, top.body, 'waiter-progress')
        }
        primed.current = true
        seen.current = new Set(news.keys())
        setOrders(own)
        setError('')
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'Connection lost.')
      } finally {
        running = false
      }
    }
    void refresh()
    const timer = setInterval(refresh, 2500)
    const unsub = subscribeRealtime(() => {
      void refresh()
    })
    window.addEventListener('focus', refresh)
    return () => {
      alive = false
      clearInterval(timer)
      unsub()
      window.removeEventListener('focus', refresh)
    }
  }, [userId, management, sound])

  function saveWorkspaceData(next: AdminData) {
    try {
      const validated = dataSchema.parse(next)
      putWorkspaceRaw(JSON.stringify(validated))
      setAdminData(validated)
      // Nothing is "saved" until the server has it: a failure is shown and the screen goes back to the real data.
      syncWorkspaceToServer(validated).catch(error => {
        setNotice('')
        setError(error instanceof Error ? error.message : 'Not saved. Check the connection and do it again.')
        setAdminData(loadDemoWorkspace().data)
      })
      return true
    } catch {
      setError('Could not save customer data.')
      return false
    }
  }

  function selectCustomerWithDiscountPrompt(customer: Entry) {
    const memId = customer.values.memberId || customer.id
    setSelectedCustomerId(memId)
    if (customer.values.notes && !note) {
      setNote(customer.values.notes)
    }
    const isBday = isCustomerBirthdayToday(customer.values.birthday)
    const eligiblePct = tierDiscountPercent(customer.values.tier, isBday)
    if (eligiblePct > 0) {
      // Wait for Waiter to click "Allow" before applying discount & sending discount message!
      setCustomDiscountPct(0)
      setPendingDiscountPrompt({
        customer,
        discountPct: eligiblePct,
        reason: isBday
          ? `🎂 Birthday Special (${eligiblePct}% OFF)`
          : `👑 ${customer.values.tier} Membership (${eligiblePct}% OFF)`,
      })
    } else {
      setCustomDiscountPct(0)
      setPendingDiscountPrompt(null)
    }
  }

  /** Step 2 of the member form: the customer typed their details, the waiter picked the tier. */
  function registerNewMember(newMember: NewMemberValues): boolean {
    if (!newMember.name.trim() || !newMember.phone.trim()) {
      setError('Customer Name and Phone / WhatsApp number are required.')
      return false
    }
    const assignedId = nextMemberId(customers)
    const entry: Entry = {
      id: newId('cust'),
      archived: false,
      values: {
        memberId: assignedId,
        name: newMember.name.trim(),
        phone: newMember.phone.trim(),
        tier: newMember.tier,
        birthday: newMember.birthday || '',
        points: '50',
        address: newMember.favoriteDish.trim(),
        offers: newMember.offersOptIn ? 'Yes' : 'No',
        notes: newMember.notes.trim() || `${newMember.tier} Member registered on Waiter Tablet`,
      },
    }
    const nextCustomers = [entry, ...(adminData.records.customers || [])]
    const welcomeText = `Welcome to ${adminData.settings.name}, ${entry.values.name}! Your Member ID is ${assignedId} (${entry.values.tier} Tier · ${tierDiscountPercent(entry.values.tier)}% Member Discount). Show this ID on your next visit!`
    const msgEntry: Entry = {
      id: newId('msg'),
      archived: false,
      values: {
        memberId: assignedId,
        customerName: entry.values.name,
        phone: entry.values.phone,
        type: 'Welcome Membership',
        discount: `${tierDiscountPercent(entry.values.tier)}%`,
        text: welcomeText,
        sentAt: new Date().toISOString(),
        sentBy: waiterName,
      },
    }
    const nextMessages = [msgEntry, ...(adminData.records.messages || [])]
    if (
      saveWorkspaceData({
        ...adminData,
        records: { ...adminData.records, customers: nextCustomers, messages: nextMessages },
      })
    ) {
      selectCustomerWithDiscountPrompt(entry)
      setShowNewMemberForm(false)
      setError('')
      setLastWhatsAppLink({
        label: `Send Welcome Card to ${entry.values.name} on WhatsApp`,
        url: buildWhatsAppUrl(entry.values.phone, welcomeText),
      })
      setNotice(
        `🎉 New Member Registered! ID: ${assignedId} (${entry.values.name} · ${entry.values.tier}). ${
          tierDiscountPercent(entry.values.tier, isCustomerBirthdayToday(entry.values.birthday)) > 0
            ? 'Please click ALLOW on the discount prompt if you want to apply their discount.'
            : 'Tap the WhatsApp button to send their welcome card.'
        }`
      )
      return true
    }
    return false
  }

  function sendBirthdayOrDiscountMessage(
    customer: Entry,
    msgType: 'Birthday Wish' | 'Discount Alert',
    discountPct: number
  ) {
    const memberId = customer.values.memberId || customer.id
    const custName = customer.values.name
    const phone = customer.values.phone || ''
    const text =
      msgType === 'Birthday Wish'
        ? `🎂 Happy Birthday ${custName} (${memberId})! From all of us at ${adminData.settings.name}, enjoy a special ${discountPct}% Birthday Discount on your meal today! Use code: BDAY-${memberId}`
        : `🏷️ Special Offer for ${custName} (${memberId} · ${customer.values.tier || 'Member'})! A ${discountPct}% Membership Discount has been activated on your order at ${adminData.settings.name}. Thank you for being our valued guest!`

    const msgEntry: Entry = {
      id: newId('msg'),
      archived: false,
      values: {
        memberId,
        customerName: custName,
        phone,
        type: msgType,
        discount: `${discountPct}%`,
        text,
        sentAt: new Date().toISOString(),
        sentBy: waiterName,
      },
    }
    const nextMessages = [msgEntry, ...(adminData.records.messages || [])]
    saveWorkspaceData({
      ...adminData,
      records: { ...adminData.records, messages: nextMessages },
    })
    setSelectedCustomerId(memberId)
    setCustomDiscountPct(discountPct)
    if (phone) {
      setLastWhatsAppLink({
        label: `Open WhatsApp to send ${msgType} to ${custName} (${phone})`,
        url: buildWhatsAppUrl(phone, text),
      })
    }
    setNotice(
      `✅ ${msgType} (${discountPct}% OFF) sent & logged for ${custName} (${memberId})! Discount applied to current order.`
    )
  }

  function repeatPastOrder(pastOrder: Order) {
    const validLines = pastOrder.lines.map(l => {
      const currentMenuMatch = menu.find(m => m.id === l.id || m.name === l.name)
      return {
        id: currentMenuMatch ? currentMenuMatch.id : l.id,
        name: l.name,
        price: currentMenuMatch ? currentMenuMatch.price : l.price,
        qty: l.qty,
      }
    })
    setCart(validLines)
    if (pastOrder.note && !note) {
      setNote(pastOrder.note.replace(/^DEMO ORDER · /, ''))
    }
    if (selectedCustomer?.values.tier === 'VIP Platinum') {
      setPriority('VIP')
    }
    setTab('order')
    setNotice(
      `🔄 Loaded ${validLines.reduce((s, l) => s + l.qty, 0)} items from ${
        selectedCustomer?.values.name || 'customer'
      }'s previous order (#${pastOrder.id.slice(0, 6).toUpperCase()}) into cart!`
    )
  }

  async function serve(order: Order) {
    try {
      const updated = await advanceSharedOrder(order)
      setOrders(updated.filter(o => management || !o.waiterId || o.waiterId === userId))
      setNotice(
        `${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} marked as Received & Served! Cashier can now settle the bill.`
      )
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to mark served.')
    }
  }

  /** Drinks (or another serve-now station) collected while the rest of the order is still cooking. */
  async function pickUp(order: Order, stationId: string, stationName: string) {
    try {
      const updated = await pickUpStation(order.id, stationId)
      setOrders(updated.filter(o => management || !o.waiterId || o.waiterId === userId))
      setNotice(`${stationName} picked up for ${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'}.`)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to mark picked up.')
    }
  }

  async function requestBill(order: Order) {
    try {
      const updated = await requestSharedOrderBill(order.id, !order.billRequested)
      setOrders(updated.filter(o => management || !o.waiterId || o.waiterId === userId))
      setNotice(
        !order.billRequested
          ? `Cashier alerted! Bill requested for ${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()}).`
          : `Bill request cleared for #${order.id.slice(0, 6).toUpperCase()}.`
      )
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to request bill.')
    }
  }

  async function enableSound() {
    try {
      audio.current ??= new AudioContext()
      await audio.current.resume()
      setSound(true)
      playNotificationChime('ready')
      void enableDeviceAlerts()
    } catch {
      setError('Sound is unavailable on this browser. Ready tickets remain visible.')
    }
  }

  function addToCart(item: (typeof menu)[number]) {
    if (busy) return
    const stock = board.get(item.id)
    if (stock?.status === 'out') {
      setError(`${item.name} is finished${stock.reason ? ' (' + stock.reason + ')' : ''}. Please offer the guest something else.`)
      return
    }
    if (stock?.portions !== undefined && (cart.find(l => l.id === item.id)?.qty || 0) >= stock.portions) {
      setError(`Only ${stock.portions} ${item.name} left.`)
      return
    }
    setError('')
    setCart(current =>
      current.some(l => l.id === item.id)
        ? current.map(l => (l.id === item.id ? { ...l, qty: l.qty + 1 } : l))
        : [...current, { id: item.id, name: item.name, price: item.price, qty: 1 }]
    )
  }

  function updateQty(id: number, delta: number) {
    if (busy) return
    setCart(current => current.map(l => (l.id === id ? { ...l, qty: l.qty + delta } : l)).filter(l => l.qty > 0))
  }

  function togglePriorityLine(id: number) {
    if (busy) return
    setCart(current => current.map(l => (l.id === id ? { ...l, priority: !l.priority } : l)))
  }

  function setLineNote(id: number, modifier: string) {
    setCart(current => current.map(l => (l.id === id ? { ...l, modifier: modifier.slice(0, 120) } : l)))
  }

  function cleanLines() {
    return cart.map(({ priority, modifier, ...rest }) => ({
      ...rest,
      ...(priority ? { priority: true } : {}),
      ...(modifier?.trim() ? { modifier: modifier.trim() } : {}),
    }))
  }

  function addModifierChip(chip: string) {
    setNote(prev => (prev.includes(chip) ? prev : prev ? `${prev}, ${chip}` : chip))
  }

  async function submitTabletOrder() {
    if (busy || !cart.length) return
    const finished = cart.filter(l => board.get(l.id)?.status === 'out')
    if (finished.length) {
      setError(`${finished.map(l => l.name).join(', ')} finished in the kitchen. Remove ${finished.length === 1 ? 'it' : 'them'} before sending.`)
      return
    }
    setBusy(true)
    setError('')
    try {
      if (appendTargetOrder) {
        const updated = await appendItemsToOrder(appendTargetOrder.id, cleanLines(), note.trim())
        setOrders(updated.filter(o => management || !o.waiterId || o.waiterId === userId))
        setNotice(
          `Added ${cart.reduce((s, l) => s + l.qty, 0)} items to ${
            appendTargetOrder.mode === 'Dine-in' ? 'Table ' + appendTargetOrder.table : 'Takeaway'
          } and alerted Kitchen!`
        )
        setAppendTargetOrder(null)
        setCart([])
        setNote('')
        setTab('queue')
      } else {
        if (mode === 'Dine-in' && !tables.some(t => t.values.name === selectedTable)) {
          setError('Please select a valid table.')
          setBusy(false)
          return
        }
        const total = cart.reduce((s, l) => s + l.price * l.qty, 0)
        const tierValue = (selectedCustomer?.values.tier || 'Regular') as
          | 'Regular'
          | 'Silver'
          | 'Gold'
          | 'VIP Platinum'

        const newOrder: Order = {
          id: pendingId.current ?? (pendingId.current = crypto.randomUUID()),
          created: new Date().toISOString(),
          mode,
          table: mode === 'Dine-in' ? selectedTable : '',
          note: note.trim(),
          lines: cleanLines(),
          total,
          status: 'New',
          priority: selectedCustomer?.values.tier === 'VIP Platinum' && priority === 'Normal' ? 'VIP' : priority,
          guests: mode === 'Dine-in' ? guests : undefined,
          ...(selectedCustomer
            ? {
                customerId: selectedCustomer.values.memberId || selectedCustomer.id,
                customerName: selectedCustomer.values.name,
                customerPhone: selectedCustomer.values.phone,
                membershipTier: tierValue,
                membershipDiscount: activeDiscountPct,
              }
            : {}),
        }
        const updated = await sendToKitchen(newOrder)
        pendingId.current = null
        setOrders(updated.filter(o => management || !o.waiterId || o.waiterId === userId))
        setAllOrdersForHistory(updated)

        // Award loyalty points & log auto discount message if member has discount
        if (selectedCustomer) {
          const earnedPts = Math.max(10, Math.round(total))
          const nextCustomers = (adminData.records.customers || []).map(c =>
            c.id === selectedCustomer.id
              ? {
                  ...c,
                  values: {
                    ...c.values,
                    points: String(Number(c.values.points || 0) + earnedPts),
                  },
                }
              : c
          )
          const nextMessages = [...(adminData.records.messages || [])]
          if (activeDiscountPct > 0) {
            const savings = (total * activeDiscountPct) / 100
            const msgText = `Dear ${selectedCustomer.values.name} (${selectedCustomer.values.memberId}), your order at Table ${
              mode === 'Dine-in' ? selectedTable : 'Takeaway'
            } has been placed with a ${activeDiscountPct}% ${
              isSelectedBirthday ? 'Birthday' : selectedCustomer.values.tier
            } Discount (You save ${money(savings)})! Earned +${earnedPts} loyalty points.`
            nextMessages.unshift({
              id: newId('msg'),
              archived: false,
              values: {
                memberId: selectedCustomer.values.memberId || selectedCustomer.id,
                customerName: selectedCustomer.values.name,
                phone: selectedCustomer.values.phone || '',
                type: isSelectedBirthday ? 'Birthday Discount Applied' : 'Member Discount Applied',
                discount: `${activeDiscountPct}%`,
                text: msgText,
                sentAt: new Date().toISOString(),
                sentBy: waiterName,
              },
            })
            if (selectedCustomer.values.phone) {
              setLastWhatsAppLink({
                label: `Send ${activeDiscountPct}% Discount Confirmation to ${selectedCustomer.values.name} on WhatsApp`,
                url: buildWhatsAppUrl(selectedCustomer.values.phone, msgText),
              })
            }
          }
          saveWorkspaceData({
            ...adminData,
            records: { ...adminData.records, customers: nextCustomers, messages: nextMessages },
          })
        }

        setCart([])
        setNote('')
        setPriority('Normal')
        setNotice(
          `Order sent to Kitchen KDS for ${mode === 'Dine-in' ? 'Table ' + selectedTable : 'Takeaway'}${
            selectedCustomer
              ? ` · Linked to ${selectedCustomer.values.name} (${selectedCustomer.values.memberId}${
                  activeDiscountPct > 0 ? ` · ${activeDiscountPct}% discount requested: the cashier confirms it on the bill` : ''
                })`
              : ''
          }!`
        )
        setTab('queue')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send order to kitchen.')
    } finally {
      setBusy(false)
    }
  }

  const paidIds = new Set(payments.map(p => p.orderId))
  const ready = orders.filter(o => o.status === 'Ready')
  const inKitchen = orders.filter(o => o.status === 'New' || o.status === 'Preparing')
  // Tables that have their food but have not paid. The ones still needing a bill come first.
  const served = orders
    .filter(o => o.status === 'Completed' && !paidIds.has(o.id))
    // Tables holding a printed bill come first: their money still has to be carried to the counter.
    .sort(
      (a, b) =>
        Number(Boolean(b.billPrintedAt)) - Number(Boolean(a.billPrintedAt)) ||
        Number(Boolean(a.billRequested)) - Number(Boolean(b.billRequested)) ||
        Date.parse(a.created) - Date.parse(b.created)
    )
  const oldestFirst = (list: Order[]) => [...list].sort((a, b) => Date.parse(a.created) - Date.parse(b.created))
  // The service board: one block per job, most urgent on top. Every block is a grid of cards that
  // fills the width of the tablet, so ten tables fit on a screen without swiping sideways.
  /** This waiter's unpaid bill on a table, if it has one: new dishes belong on it, not on a second bill. */
  const runningOn = (name: string) =>
    orders
      .filter(o => o.mode === 'Dine-in' && o.table === name && !paidIds.has(o.id))
      .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))[0]
  const runningHere = mode === 'Dine-in' && !appendTargetOrder ? runningOn(selectedTable) : undefined
  const lanes = [
    {
      key: 'ready' as const,
      state: 'ready',
      title: 'Serve now',
      hint: 'Ready in the kitchen. Carry it to the table, then mark it served.',
      empty: 'Nothing to carry right now. A ready order rings here.',
      list: oldestFirst(ready),
    },
    {
      key: 'served' as const,
      state: 'completed',
      title: 'Served · bill to pay',
      hint: 'Food is on the table. Ask the cashier for the bill when the guests are done.',
      empty: 'No table is waiting to pay.',
      list: served,
    },
    {
      key: 'kitchen' as const,
      state: 'preparing',
      title: 'In the kitchen',
      hint: 'Sent to the kitchen. These move up by themselves when the food is ready.',
      empty: 'Nothing is cooking for your tables.',
      list: oldestFirst(inKitchen),
    },
  ]
  const servedDue = served.reduce((sum, o) => sum + o.total, 0)
  const cartTotal = cart.reduce((s, l) => s + l.price * l.qty, 0)
  // The restaurants on the order being built: the cart, plus what the table already ordered when adding to it.
  const cartBrands = cart.length
    ? brands.filter(brand => [...cart, ...(appendTargetOrder?.lines || [])].some(line => lineBrand(line)?.id === brand.id))
    : []
  const cartMixed = cartBrands.length > 1
  const openBrandTab = (id: string) => {
    setBrandTab(id)
    setCategory('All items')
    localStorage.setItem(brandTabKey, id)
  }
  const discountSavings = (cartTotal * activeDiscountPct) / 100
  const finalEstimatedTotal = Math.max(0, cartTotal - discountSavings)

  const matchingCustomers = customers.filter(c => {
    if (!customerLookupQuery.trim()) return true
    const q = customerLookupQuery.toLowerCase()
    return (
      (c.values.memberId || '').toLowerCase().includes(q) ||
      (c.values.name || '').toLowerCase().includes(q) ||
      (c.values.phone || '').toLowerCase().includes(q) ||
      (c.values.tier || '').toLowerCase().includes(q)
    )
  })
  // Twelve member cards at a time: each card also shows that member's past orders.
  const memberPage = usePage(matchingCustomers, 12, customerLookupQuery)

  return (
    <div className="kitchen-display waiter-tablet-shell">
      <header className="kitchen-header">
        <div className="kitchen-brand">
          <UtensilsCrossed size={28} />
          <div>
            <h1>Waiter Tablet</h1>
            <p>{waiterName} · Tables, kitchen and members, live</p>
          </div>
        </div>
        <div className="waiter-tab-switcher">
          <button
            type="button"
            className={tab === 'queue' ? 'active' : ''}
            onClick={() => {
              setAppendTargetOrder(null)
              setTab('queue')
            }}
          >
            <Bell size={15} />
            Service ({ready.length} ready)
          </button>
          <button
            type="button"
            className={tab === 'floor' ? 'active' : ''}
            onClick={() => setTab('floor')}
          >
            <LayoutGrid size={15} />
            Tables ({tables.length})
          </button>
          <button
            type="button"
            className={tab === 'order' ? 'active' : ''}
            onClick={() => setTab('order')}
          >
            <Plus size={15} />
            {appendTargetOrder ? `Add to Table ${appendTargetOrder.table}` : 'New order'}
          </button>
          <button
            type="button"
            className={tab === 'members' ? 'active' : ''}
            onClick={() => setTab('members')}
          >
            <Award size={15} />
            Members ({customers.length})
          </button>
        </div>
        <nav className="waiter-header-links">
          <Link to="/pos">Full POS</Link>
          {management && <Link to="/admin">Admin</Link>}
        </nav>
      </header>

      <main className="kitchen-main">
        <div className="kitchen-toolbar">
          <h2>
            {ready.length} to serve · {served.length} served, bill to pay · {inKitchen.length} in the kitchen
            {birthdayCustomersToday.length > 0 && ` · 🎂 ${birthdayCustomersToday.length} birthday today`}
          </h2>
          <div className="waiter-toolbar-actions">
            <button type="button" onClick={enableSound} disabled={sound}>
              <Volume2 size={15} />
              {sound ? 'Sound Alerts On' : 'Enable Ready Sound'}
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="kitchen-error">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="kitchen-notice">
            <div>
              <span>{notice}</span>
              {lastWhatsAppLink && (
                <a
                  href={lastWhatsAppLink.url}
                  target="_blank"
                  rel="noreferrer"
                  className="whatsapp-instant-pill"
                >
                  <MessageSquareShare size={13} /> {lastWhatsAppLink.label} ↗
                </a>
              )}
            </div>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice">
              ×
            </button>
          </div>
        )}

        {/* DISCOUNT PERMISSION ("ALLOW MANGY") PROMPT BANNER */}
        {pendingDiscountPrompt && (
          <div role="dialog" aria-label="Discount Approval Required" className="discount-allow-prompt-banner">
            <div className="discount-allow-left">
              <div className="discount-allow-icon">
                <Tag size={20} />
              </div>
              <div>
                <strong>
                  Allow {pendingDiscountPrompt.discountPct}% Discount for{' '}
                  {pendingDiscountPrompt.customer.values.name} ({pendingDiscountPrompt.customer.values.memberId})?
                </strong>
                <p>
                  {pendingDiscountPrompt.reason} · Clicking <b>Allow</b> activates the discount and sends the customer
                  notification.
                </p>
              </div>
            </div>
            <div className="discount-allow-actions">
              <button
                type="button"
                className="discount-allow-btn approve"
                onClick={() => {
                  sendBirthdayOrDiscountMessage(
                    pendingDiscountPrompt.customer,
                    'Discount Alert',
                    pendingDiscountPrompt.discountPct
                  )
                  setPendingDiscountPrompt(null)
                }}
              >
                <CheckCheck size={15} /> Allow {pendingDiscountPrompt.discountPct}% & Send Msg
              </button>
              <button
                type="button"
                className="discount-allow-btn deny"
                onClick={() => {
                  setCustomDiscountPct(0)
                  setPendingDiscountPrompt(null)
                }}
              >
                <X size={15} /> Don't Allow (0%)
              </button>
            </div>
          </div>
        )}

        {ready.length > 0 && (
          <div role="status" aria-live="polite" className="kitchen-notice ready-pulse-banner">
            {'Ready for pickup: ' +
              ready.map(o => (o.mode === 'Dine-in' ? 'Table ' + o.table : 'Takeaway') + ' #' + o.id.slice(0, 6)).join(' · ')}
          </div>
        )}

        {/* TAB 4: DEDICATED MEMBERS, PAST ORDERS, BIRTHDAY WISHES & SMS LOG */}
        {tab === 'members' && (
          <section className="waiter-crm-hub">
            {/* BIRTHDAY RADAR BANNER */}
            {birthdayCustomersToday.length > 0 && (
              <div className="crm-birthday-banner">
                <div className="crm-bday-left">
                  <div className="crm-bday-icon">
                    <Cake size={22} />
                  </div>
                  <div>
                    <strong>
                      🎂 {birthdayCustomersToday.length} Member{birthdayCustomersToday.length > 1 ? 's' : ''} Celebrating
                      Birthday Today!
                    </strong>
                    <p>
                      Wish them in person, or open their card to send a wish on WhatsApp. Applying the 20% Birthday
                      Discount to an order will ask for your <b>Allow</b> confirmation.
                    </p>
                  </div>
                </div>
                <div className="crm-bday-actions">
                  {birthdayCustomersToday.map(c => (
                    <div key={c.id} className="crm-bday-pill">
                      <span>
                        <b>{c.values.memberId}</b> · {c.values.name} ({c.values.phone}) ·{' '}
                        <em>🎂 Birthday today</em>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingDiscountPrompt({
                            customer: c,
                            discountPct: 20,
                            reason: '🎂 Birthday Special (20% OFF)',
                          })
                        }}
                      >
                        <Gift size={13} /> Apply 20% Discount (Ask Allow)
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="crm-hub-top">
              <label className="crm-lookup-input">
                <Search size={17} />
                <input
                  placeholder="Enter Customer Member ID (e.g. MEM-1001), Phone (0300...), or Name to check past orders…"
                  value={customerLookupQuery}
                  onChange={e => setCustomerLookupQuery(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="primary-action-pill"
                onClick={() => setShowNewMemberForm(v => !v)}
              >
                <UserPlus size={15} />
                {showNewMemberForm ? 'Close Registration Form' : '+ Register New Customer / Member'}
              </button>
            </div>

            {showNewMemberForm && (
              <MemberForm staff="Waiter" nextId={nextMemberId(customers)} onSave={registerNewMember} />
            )}

            <div className="crm-hub-columns">
              {/* LEFT: CUSTOMER CARDS WITH PAST ORDERS */}
              <div className="crm-members-list">
                <Pager view={memberPage} noun="members" />
                {memberPage.rows.map(c => {
                  const memId = c.values.memberId || c.id
                  const bdayToday = isCustomerBirthdayToday(c.values.birthday)
                  const disc = tierDiscountPercent(c.values.tier, bdayToday)
                  const past = memberOrders(allOrdersForHistory, c)
                  const totalSpent = past.reduce((s, o) => s + o.total, 0)

                  return (
                    <article key={c.id} className={'crm-member-card ' + (bdayToday ? 'bday-highlight' : '')}>
                      <div className="crm-card-top">
                        <div>
                          <span className="crm-id-badge">{memId}</span>
                          <span className={'crm-tier-badge tier-' + (c.values.tier || 'Regular').toLowerCase().replace(/\s+/g, '-')}>
                            👑 {c.values.tier || 'Regular'} ({disc}% OFF)
                          </span>
                          {bdayToday && <span className="crm-bday-tag">🎂 Birthday Today!</span>}
                        </div>
                        <span className="crm-points-pill">⭐ {c.values.points || 0} pts</span>
                      </div>

                      <div className="crm-card-main">
                        <h3>{c.values.name}</h3>
                        <p className="crm-meta-row">
                          <span>
                            <Phone size={12} /> {c.values.phone || 'No phone'}
                          </span>
                          {c.values.birthday && (
                            <span>
                              <Cake size={12} /> DOB: {c.values.birthday}
                            </span>
                          )}
                          <span>
                            🛍️ {past.length} visits ({money(totalSpent)} spent)
                          </span>
                        </p>
                        {(c.values.address || c.values.notes) && (
                          <p className="crm-pref-note">
                            <strong>Preferences:</strong> {c.values.address} {c.values.notes ? `· ${c.values.notes}` : ''}
                          </p>
                        )}
                      </div>

                      {/* EVERY SAVED ORDER OF THIS MEMBER, NEWEST FIRST */}
                      <MemberOrders
                        orders={past}
                        customer={c}
                        action={
                          past[0] && (
                            <button
                              type="button"
                              className="crm-repeat-btn"
                              onClick={() => {
                                selectCustomerWithDiscountPrompt(c)
                                repeatPastOrder(past[0])
                              }}
                            >
                              <RotateCcw size={12} /> Repeat Last Order
                            </button>
                          )
                        }
                      />

                      <div className="crm-card-actions">
                        <button
                          type="button"
                          className="crm-btn primary"
                          onClick={() => {
                            selectCustomerWithDiscountPrompt(c)
                            setTab('order')
                          }}
                        >
                          <Plus size={13} /> Start Order for {c.values.name.split(' ')[0]}
                        </button>
                        {bdayToday && (
                          <span className="crm-btn bday">
                            <Cake size={13} /> Birthday today
                          </span>
                        )}
                        <button
                          type="button"
                          className="crm-btn disc"
                          onClick={() =>
                            setPendingDiscountPrompt({
                              customer: c,
                              discountPct: Math.max(10, disc),
                              reason: bdayToday
                                ? `🎂 Birthday Special (${Math.max(10, disc)}% OFF)`
                                : `👑 ${c.values.tier || 'Member'} Discount (${Math.max(10, disc)}% OFF)`,
                            })
                          }
                        >
                          <Tag size={13} /> Apply {Math.max(10, disc)}% Discount (Ask Allow)
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>

              {/* RIGHT: SMS / WHATSAPP NOTIFICATION OUTBOX LOG */}
              <aside className="crm-messages-outbox">
                <div className="crm-outbox-head">
                  <div>
                    <h3>📲 Birthday & Discount Message Log</h3>
                    <p>Messages written for members. Tap WhatsApp to send one.</p>
                  </div>
                  <span>{messageLogs.length} logged</span>
                </div>
                <div className="crm-outbox-list">
                  {/* The newest thirty: the log is a reminder of what was written today, not an archive. */}
                  {messageLogs.slice(0, 30).map(msg => (
                    <div key={msg.id} className="crm-msg-item">
                      <div className="crm-msg-top">
                        <span className="crm-msg-type">{msg.values.type}</span>
                        <span className="crm-msg-disc">{msg.values.discount} OFF</span>
                      </div>
                      <strong>
                        {msg.values.customerName} ({msg.values.memberId})
                      </strong>
                      <small>{msg.values.phone}</small>
                      <p>{msg.values.text}</p>
                      <div className="crm-msg-foot">
                        <span>
                          {new Date(msg.values.sentAt || 0).toLocaleTimeString('en-US', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          · by {msg.values.sentBy}
                        </span>
                        {msg.values.phone && (
                          <a
                            href={buildWhatsAppUrl(msg.values.phone, msg.values.text)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            WhatsApp ↗
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                  {!messageLogs.length && <p className="crm-no-orders">No messages yet.</p>}
                </div>
              </aside>
            </div>
          </section>
        )}

        {tab === 'floor' && (
          <section className="waiter-floor-section">
            <div className="waiter-floor-header">
              <div>
                <h2>Interactive Restaurant Floor</h2>
                <p>Tap any free table to start an order, or tap an active table to serve food / request bill.</p>
              </div>
              <div className="waiter-floor-legend">
                <span className="legend-pill free">Available</span>
                <span className="legend-pill cooking">Waiting for food</span>
                <span className="legend-pill ready">Ready for Pickup</span>
                <span className="legend-pill served">Food served</span>
              </div>
            </div>
            <div className="waiter-floor-grid">
              {tables.map(t => {
                const tableName = t.values.name
                // Occupancy comes from every waiter's orders, so a table taken by a colleague never looks free.
                const allTableOrders = allOrdersForHistory.filter(
                  o => o.mode === 'Dine-in' && o.table === tableName && !paidIds.has(o.id)
                )
                const activeTableOrders = allTableOrders.filter(
                  o => management || !o.waiterId || o.waiterId === userId
                )
                const otherWaiterOrder =
                  activeTableOrders.length === 0 ? allTableOrders.find(o => o.waiterId && o.waiterId !== userId) : undefined
                const hasReady = activeTableOrders.some(o => o.status === 'Ready')
                const hasCooking = activeTableOrders.some(o => o.status === 'New' || o.status === 'Preparing')
                const hasServed = activeTableOrders.some(o => o.status === 'Completed')
                const stateClass = hasReady
                  ? 'table-ready'
                  : hasCooking
                  ? 'table-cooking'
                  : hasServed
                  ? 'table-served'
                  : 'table-free'
                const primaryOrder = activeTableOrders[0]
                const tableBookings = bookingsForTable(adminData.records.reservations, tableName)
                const reservedSoon = !primaryOrder && !otherWaiterOrder && tableBookings.some(b => b.soon || b.late)

                return (
                  <div
                    key={t.id}
                    className={
                      'waiter-table-card ' +
                      (otherWaiterOrder
                        ? (allTableOrders.every(o => o.status === 'Completed') ? 'table-served' : 'table-cooking') +
                          ' table-other-waiter'
                        : stateClass) +
                      (reservedSoon ? ' table-reserved' : '')
                    }
                  >
                    <TableBookingBadge bookings={tableBookings} />
                    <div className="waiter-table-top">
                      <small>{t.values.area}</small>
                      <span className="seat-badge">
                        <Users size={12} /> {t.values.seats}
                      </span>
                    </div>
                    <h3>Table {tableName}</h3>
                    <TableTimer orders={allTableOrders} />
                    <p className="waiter-table-status">
                      {otherWaiterOrder
                        ? `🙋 Occupied · ${otherWaiterOrder.waiterName || 'another waiter'}`
                        : hasReady
                        ? '🔔 Order Ready in Kitchen!'
                        : hasCooking
                        ? `👨‍🍳 Cooking (${activeTableOrders.length} ticket)`
                        : hasServed
                        ? primaryOrder?.billRequested
                          ? '💳 Bill Requested at Cashier'
                          : '🍽️ Guests Dining (Served)'
                        : reservedSoon
                        ? `📅 Hold for reservation (${tableBookings[0].timeLabel})`
                        : '✅ Available for Guests'}
                    </p>
                    {primaryOrder?.customerName && (
                      <small className="waiter-table-member">
                        👑 {primaryOrder.customerName} ({primaryOrder.customerId || primaryOrder.membershipTier})
                      </small>
                    )}
                    {primaryOrder && (
                      <p className="waiter-table-amount">
                        #{primaryOrder.id.slice(0, 6).toUpperCase()} ·{' '}
                        <strong>{money(activeTableOrders.reduce((s, o) => s + o.total, 0))}</strong>
                      </p>
                    )}
                    <div className="waiter-table-actions">
                      {otherWaiterOrder ? (
                        <small className="waiter-table-owner-note">
                          This table is being served by {otherWaiterOrder.waiterName || 'another waiter'}.
                        </small>
                      ) : !primaryOrder ? (
                        <button
                          type="button"
                          className="ticket-action"
                          onClick={() => {
                            setMode('Dine-in')
                            setSelectedTable(tableName)
                            setAppendTargetOrder(null)
                            setTab('order')
                          }}
                        >
                          + Take Order
                        </button>
                      ) : (
                        <>
                          {hasReady && (
                            <button
                              type="button"
                              className="ticket-action"
                              onClick={() => {
                                const readyOrd = activeTableOrders.find(o => o.status === 'Ready')
                                if (readyOrd) void serve(readyOrd)
                              }}
                            >
                              Receive & Serve
                            </button>
                          )}
                          <button
                            type="button"
                            className="waiter-secondary-btn"
                            onClick={() => {
                              setAppendTargetOrder(primaryOrder)
                              setTab('order')
                            }}
                          >
                            + Add Items
                          </button>
                          <button
                            type="button"
                            className={'waiter-bill-btn ' + (primaryOrder.billRequested ? 'requested' : '')}
                            onClick={() => void requestBill(primaryOrder)}
                          >
                            <ReceiptText size={13} />
                            {primaryOrder.billRequested ? 'Bill Requested ✓' : 'Send to Cashier'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {tab === 'order' && (
          <section className="waiter-order-pad">
            <div className="waiter-pad-menu">
              <div className="waiter-pad-controls">
                {/* CUSTOMER MEMBER ID LOOKUP & PAST ORDER CHECK RIGHT ON ORDER PAD */}
                {!appendTargetOrder && (
                  <div className="waiter-customer-lookup-box">
                    <div className="lookup-box-header">
                      <div className="lookup-title">
                        <Award size={16} />
                        <strong>Customer Member Lookup & Past Order Check</strong>
                      </div>
                      <div className="lookup-header-btns">
                        <button
                          type="button"
                          className="lookup-new-btn"
                          onClick={() => setShowNewMemberForm(v => !v)}
                        >
                          <UserPlus size={13} /> {showNewMemberForm ? 'Hide Form' : '+ New Customer Form'}
                        </button>
                        {selectedCustomer && (
                          <button
                            type="button"
                            className="lookup-clear-btn"
                            onClick={() => {
                              setSelectedCustomerId('')
                              setCustomDiscountPct(null)
                            }}
                          >
                            <X size={13} /> Clear Member
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="lookup-search-row">
                      <div className="lookup-input-wrap">
                        <Search size={14} />
                        <input
                          placeholder="Type Member ID (MEM-1001), Phone (+92300...), or Name…"
                          value={customerLookupQuery}
                          onChange={e => setCustomerLookupQuery(e.target.value)}
                        />
                      </div>
                      <div className="lookup-quick-pills">
                        {matchingCustomers.slice(0, 4).map(c => {
                          const memId = c.values.memberId || c.id
                          const isSel = selectedCustomer?.id === c.id
                          const isBday = isCustomerBirthdayToday(c.values.birthday)
                          return (
                            <button
                              key={c.id}
                              type="button"
                              className={'member-select-pill ' + (isSel ? 'selected' : '')}
                              onClick={() => selectCustomerWithDiscountPrompt(c)}
                            >
                              <b>{memId}</b> · {c.values.name}
                              {isBday ? ' 🎂' : c.values.tier === 'VIP Platinum' ? ' 👑' : ' ⭐'}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* INLINE NEW CUSTOMER FORM INSIDE ORDER PAD: customer fills step 1, waiter picks the tier in step 2 */}
                    {showNewMemberForm && (
                      <MemberForm
                        compact
                        staff="Waiter"
                        nextId={nextMemberId(customers)}
                        saveNote=" & Attach to This Order"
                        onSave={registerNewMember}
                      />
                    )}

                    {/* SELECTED CUSTOMER PROFILE + PAST ORDERS + BIRTHDAY/DISCOUNT MSG TRIGGERS */}
                    {selectedCustomer && (
                      <div className="selected-member-intelligence">
                        <div className="intel-left">
                          <div className="intel-badges">
                            <span className="crm-id-badge">{selectedCustomer.values.memberId}</span>
                            <span className="crm-tier-badge">
                              👑 {selectedCustomer.values.tier || 'Member'} ({activeDiscountPct}% Discount Active)
                            </span>
                            {isSelectedBirthday && (
                              <span className="crm-bday-tag">🎂 Birthday Today! (20% Off)</span>
                            )}
                            <span className="crm-points-pill">⭐ {selectedCustomer.values.points || 0} pts</span>
                          </div>
                          <h4>
                            {selectedCustomer.values.name} · <small>{selectedCustomer.values.phone}</small>
                          </h4>
                          {(selectedCustomer.values.address || selectedCustomer.values.notes) && (
                            <p className="intel-pref">
                              📌 <b>Saved Preference:</b> {selectedCustomer.values.address}{' '}
                              {selectedCustomer.values.notes ? `· ${selectedCustomer.values.notes}` : ''}
                            </p>
                          )}
                          <div className="intel-msg-btns">
                            {isSelectedBirthday && (
                              <span className="crm-btn bday">
                                <Cake size={12} /> Birthday today
                              </span>
                            )}
                            {activeDiscountPct === 0 && autoMemberDiscount > 0 ? (
                              <button
                                type="button"
                                className="crm-btn disc"
                                onClick={() =>
                                  setPendingDiscountPrompt({
                                    customer: selectedCustomer,
                                    discountPct: autoMemberDiscount,
                                    reason: isSelectedBirthday
                                      ? `🎂 Birthday Special (${autoMemberDiscount}% OFF)`
                                      : `👑 ${selectedCustomer.values.tier || 'Member'} (${autoMemberDiscount}% OFF)`,
                                  })
                                }
                              >
                                <Tag size={12} /> Allow {autoMemberDiscount}% Discount & Send Msg?
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="crm-btn disc"
                                onClick={() =>
                                  setPendingDiscountPrompt({
                                    customer: selectedCustomer,
                                    discountPct: Math.max(10, autoMemberDiscount),
                                    reason: `👑 ${selectedCustomer.values.tier || 'Member'} Discount (${Math.max(
                                      10,
                                      autoMemberDiscount
                                    )}% OFF)`,
                                  })
                                }
                              >
                                <Tag size={12} />{' '}
                                {activeDiscountPct > 0
                                  ? `✓ ${activeDiscountPct}% Discount Allowed (Resend Msg)`
                                  : `Ask Allow for ${Math.max(10, autoMemberDiscount)}% Discount`}
                              </button>
                            )}
                          </div>
                        </div>

                        <MemberOrders
                          orders={customerPastOrders}
                          customer={selectedCustomer}
                          empty="First visit! Orders will be saved here from now on."
                          action={
                            customerPastOrders[0] && (
                              <button
                                type="button"
                                className="crm-repeat-btn"
                                onClick={() => repeatPastOrder(customerPastOrders[0])}
                              >
                                <RotateCcw size={12} /> 1-Click Repeat Last Order
                              </button>
                            )
                          }
                        />
                      </div>
                    )}
                  </div>
                )}

                {appendTargetOrder ? (
                  <div className="append-banner">
                    <div>
                      <strong>
                        Adding items to {appendTargetOrder.mode === 'Dine-in' ? 'Table ' + appendTargetOrder.table : 'Takeaway'} (#
                        {appendTargetOrder.id.slice(0, 6).toUpperCase()})
                      </strong>
                      <p>New items will be sent straight to Kitchen KDS and added to the table bill.</p>
                    </div>
                    <button type="button" onClick={() => setAppendTargetOrder(null)}>
                      Switch to New Order
                    </button>
                  </div>
                ) : (
                  <div className="waiter-order-meta-bar">
                    <div className="meta-group">
                      <label>Order Mode</label>
                      <div className="pill-toggle-group">
                        {(['Dine-in', 'Takeaway'] as const).map(m => (
                          <button
                            key={m}
                            type="button"
                            className={mode === m ? 'active' : ''}
                            onClick={() => setMode(m)}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                    {runningHere && (
                      <div className="waiter-running-note" role="status">
                        <span>
                          <b>Table {selectedTable} already has a bill</b> (#{runningHere.id.slice(0, 6).toUpperCase()} · {money(runningHere.total)}).
                          Sending now would make a second, separate bill.
                        </span>
                        <button type="button" onClick={() => setAppendTargetOrder(runningHere)}>
                          <Plus size={14} /> Add to this bill
                        </button>
                      </div>
                    )}
                    {mode === 'Dine-in' && (
                      <>
                        <div className="meta-group">
                          <label>Table #</label>
                          <select
                            value={selectedTable}
                            onChange={e => {
                              setSelectedTable(e.target.value)
                              // A table that is already eating gets its new dishes on the same bill.
                              const open = runningOn(e.target.value)
                              if (open) setAppendTargetOrder(open)
                            }}
                          >
                            {tables.map(t => (
                              <option key={t.id} value={t.values.name}>
                                Table {t.values.name} ({t.values.area} · {t.values.seats} seats)
                                {allOrdersForHistory.some(
                                  o => o.mode === 'Dine-in' && o.table === t.values.name && !paidIds.has(o.id)
                                )
                                  ? ' · In use'
                                  : ''}
                                {bookingSuffix(bookingsForTable(adminData.records.reservations, t.values.name))}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="meta-group">
                          <label>Guests</label>
                          <div className="guest-stepper">
                            <button type="button" onClick={() => setGuests(g => Math.max(1, g - 1))}>
                              -
                            </button>
                            <span>{guests}</span>
                            <button type="button" onClick={() => setGuests(g => Math.min(30, g + 1))}>
                              +
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                    <div className="meta-group">
                      <label>Kitchen Priority</label>
                      <div className="pill-toggle-group">
                        {(['Normal', 'Rush', 'VIP'] as const).map(p => (
                          <button
                            key={p}
                            type="button"
                            className={priority === p ? 'active priority-' + p.toLowerCase() : ''}
                            onClick={() => setPriority(p)}
                          >
                            {p === 'Rush' && <Flame size={12} />}
                            {p === 'VIP' && <Sparkles size={12} />}
                            {p}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <div className="waiter-search-and-cats">
                  {activeBrand && (
                    <div className="waiter-brands" role="tablist" aria-label="Restaurant menu">
                      {brands.map(brand => {
                        const on = brand.id === activeBrand.id
                        const dishes = menu.filter(item => item.brand === brand.id).length
                        const inCart = cart.filter(line => lineBrand(line)?.id === brand.id).reduce((sum, line) => sum + line.qty, 0)
                        return (
                          <button
                            key={brand.id}
                            type="button"
                            role="tab"
                            aria-selected={on}
                            className={'waiter-brand' + (on ? ' active' : '')}
                            style={brandStyle(brand)}
                            onClick={() => openBrandTab(brand.id)}
                          >
                            <span className="waiter-brand-logo" aria-hidden="true">
                              {brand.logo ? <img src={brand.logo} alt="" /> : brand.name.slice(0, 1).toUpperCase()}
                            </span>
                            <span className="waiter-brand-name">
                              <strong>{brand.name}</strong>
                              <small>
                                {dishes} {dishes === 1 ? 'dish' : 'dishes'}
                              </small>
                            </span>
                            {inCart > 0 && (
                              <span className="dish-qty-badge" aria-label={`${inCart} in this order`}>
                                {inCart}×
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  )}
                  <label className="waiter-search-box">
                    <Search size={16} />
                    <input
                      placeholder={activeBrand ? `Search ${activeBrand.name}'s dishes…` : 'Search dish name or category…'}
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              {/* Outside the controls block so it can stay pinned under the header while the waiter scrolls the dishes. */}
              <div className="waiter-cat-pills">
                {categories.map(c => (
                  <button
                    key={c}
                    type="button"
                    className={shownCategory === c ? 'active' : ''}
                    onClick={() => setCategory(c)}
                  >
                    {c}
                  </button>
                ))}
              </div>

              {activeBrand && !shownMenu.length && (
                <p className="waiter-menu-empty">
                  {search.trim()
                    ? `No dish of ${activeBrand.name} matches "${search.trim()}".`
                    : `${activeBrand.name} has no dishes to order right now.`}
                </p>
              )}

              {/* Dishes under their category heading, in the menu's own order, so a waiter finds a dish the way the
                  printed menu lists it. One picked category, or a search, shows just those dishes. */}
              {menuGroups.map(group => (
                <section className="waiter-menu-group" key={group.name} aria-label={group.name}>
                  {menuGroups.length > 1 && (
                    <h4 className="waiter-menu-heading">
                      {group.name} <small>{group.items.length}</small>
                    </h4>
                  )}
                  <div className="waiter-menu-grid">
                    {group.items.map(item => {
                      const inCart = cart.find(l => l.id === item.id)
                      const stock = board.get(item.id)
                      return (
                        <button
                          type="button"
                          key={item.id}
                          className={'waiter-dish-card ' + (inCart ? 'in-cart' : '') + (stock?.status === 'out' ? ' dish-unavailable' : '')}
                          aria-disabled={stock?.status === 'out'}
                          onClick={() => addToCart(item)}
                        >
                          <div className="waiter-dish-top">
                            <span className="dish-cat-tag">{item.category}</span>
                            {stock && (
                              <span className={'dish-status-tag ' + stock.status}>
                                {stock.status === 'out' ? 'Finished' : stock.portions ? `${stock.portions} left` : 'Low'}
                              </span>
                            )}
                            {inCart && <span className="dish-qty-badge">{inCart.qty}×</span>}
                          </div>
                          <strong>{item.name}</strong>
                          <small>{item.detail}</small>
                          <div className="waiter-dish-bottom">
                            <span className="dish-price">{money(item.price)}</span>
                            <span className="dish-add-btn">
                              <Plus size={15} /> Add
                            </span>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>

            <aside className="waiter-pad-cart" ref={cartBox}>
              <div className="waiter-cart-head">
                <div>
                  <h3>
                    {appendTargetOrder
                      ? `Add to Table ${appendTargetOrder.table}`
                      : mode === 'Dine-in'
                      ? `Table ${selectedTable} Order`
                      : 'Takeaway Order'}
                  </h3>
                  <small>
                    {cart.reduce((s, l) => s + l.qty, 0)} items · {priority} Priority
                    {cart.some(l => l.priority) && ` · ${cart.filter(l => l.priority).length} item(s) cook first`}
                  </small>
                </div>
                <ShoppingBag size={20} />
              </div>

              {selectedCustomer && (
                <div className="cart-member-strip">
                  <div>
                    <strong>
                      👑 {selectedCustomer.values.name} ({selectedCustomer.values.memberId})
                    </strong>
                    <small>
                      {selectedCustomer.values.tier}
                      {activeDiscountPct > 0 ? ` · ${activeDiscountPct}% Member Discount` : ''}
                    </small>
                  </div>
                </div>
              )}

              {cartMixed && (
                <p className="waiter-cart-mixed" role="note">
                  This order has dishes from {nameList(cartBrands.map(brand => brand.name))}.
                </p>
              )}

              <div className="waiter-cart-items">
                {!cart.length ? (
                  <div className="waiter-cart-empty">
                    <UtensilsCrossed size={28} />
                    <p>Tap dishes on the left or click "Repeat Last Order" to build the table’s order.</p>
                  </div>
                ) : (
                  cart.map(line => (
                    <div key={line.id} className={'waiter-cart-line' + (line.priority ? ' line-priority' : '')}>
                      <div className="waiter-line-info">
                        <strong>
                          {line.priority && <Flame size={13} className="line-priority-icon" aria-hidden="true" />}
                          {line.name}
                          {cartMixed && lineBrand(line) && <BrandChip brand={lineBrand(line)!} />}
                        </strong>
                        <small>{money(line.price)} each</small>
                        <input
                          className="waiter-line-note"
                          placeholder="Item note (e.g. no onions)"
                          maxLength={120}
                          value={line.modifier || ''}
                          onChange={e => setLineNote(line.id, e.target.value)}
                          aria-label={'Note for ' + line.name}
                        />
                      </div>
                      <div className="waiter-line-controls">
                        <button type="button" onClick={() => updateQty(line.id, -1)} aria-label={'Decrease ' + line.name}>
                          <Minus size={12} />
                        </button>
                        <span>{line.qty}</span>
                        <button type="button" onClick={() => updateQty(line.id, 1)} aria-label={'Increase ' + line.name}>
                          <Plus size={12} />
                        </button>
                        <button
                          type="button"
                          className={'priority-line-btn' + (line.priority ? ' active' : '')}
                          onClick={() => togglePriorityLine(line.id)}
                          aria-pressed={Boolean(line.priority)}
                          aria-label={(line.priority ? 'Remove priority from ' : 'Cook first: ') + line.name}
                          title="Kitchen will prepare this item first"
                        >
                          <Flame size={12} /> {line.priority ? 'First' : 'Priority'}
                        </button>
                        <button
                          type="button"
                          className="remove-line-btn"
                          onClick={() => setCart(cart.filter(l => l.id !== line.id))}
                          aria-label={'Remove ' + line.name}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="waiter-modifiers-box">
                <label>Quick Kitchen Modifiers & Notes</label>
                <div className="modifier-chips">
                  {QUICK_MODIFIERS.map(chip => (
                    <button key={chip} type="button" onClick={() => addModifierChip(chip)}>
                      + {chip}
                    </button>
                  ))}
                </div>
                <textarea
                  placeholder="Special instructions for Chef (e.g. No peanuts, extra sauce)…"
                  maxLength={250}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                />
              </div>

              <div className="waiter-cart-footer">
                {selectedCustomer && activeDiscountPct > 0 && cartTotal > 0 && (
                  <div className="waiter-cart-discount-row">
                    <span>
                      {isSelectedBirthday ? '🎂 Birthday' : `👑 ${selectedCustomer.values.tier}`} Discount (
                      {activeDiscountPct}%)
                    </span>
                    <b>-{money(discountSavings)}</b>
                  </div>
                )}
                <div className="waiter-cart-total">
                  <span>{activeDiscountPct > 0 ? 'Net Member Total' : 'Order Total'}</span>
                  <strong>{money(activeDiscountPct > 0 ? finalEstimatedTotal : cartTotal)}</strong>
                </div>
                <button
                  type="button"
                  className="ticket-action send-kot-btn"
                  disabled={!cart.length || busy}
                  onClick={() => void submitTabletOrder()}
                >
                  <span>{busy ? 'Sending to Kitchen…' : 'Send Order to Kitchen (KOT)'}</span>
                  <Send size={16} />
                </button>
              </div>
            </aside>
            {cart.length > 0 && (
              <div className="waiter-cart-bar" role="region" aria-label="Order so far">
                <button type="button" className="waiter-cart-bar-view" onClick={() => cartBox.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                  <ShoppingBag size={18} />
                  <span>
                    <b>
                      {cartCount} {cartCount === 1 ? 'item' : 'items'} · {money(activeDiscountPct > 0 ? finalEstimatedTotal : cartTotal)}
                    </b>
                    <small>See the order</small>
                  </span>
                </button>
                <button type="button" className="waiter-cart-bar-send" disabled={busy} onClick={() => void submitTabletOrder()}>
                  {busy ? 'Sending…' : appendTargetOrder ? `Add to Table ${appendTargetOrder.table}` : 'Send to kitchen'}
                  <Send size={16} />
                </button>
              </div>
            )}
          </section>
        )}

        {tab === 'queue' && (
          <div className="waiter-service">
            <div className="waiter-lane-tabs" role="group" aria-label="Show">
              <button type="button" className={lane === 'all' ? 'on' : ''} aria-pressed={lane === 'all'} onClick={() => setLane('all')}>
                All tables <b>{ready.length + served.length + inKitchen.length}</b>
              </button>
              {lanes.map(item => (
                <button
                  key={item.key}
                  type="button"
                  className={'lane-' + item.key + (lane === item.key ? ' on' : '')}
                  aria-pressed={lane === item.key}
                  onClick={() => setLane(item.key)}
                >
                  {item.title} <b>{item.list.length}</b>
                </button>
              ))}
            </div>
            {lanes
              .filter(item => lane === 'all' || lane === item.key)
              .map(item => (
                <section className={'kitchen-column waiter-lane state-' + item.state} key={item.key}>
                  <div className="column-heading">
                    <h2>{item.title}</h2>
                    <span>{item.list.length}</span>
                  </div>
                  <p className="column-description">
                    {item.hint}
                    {item.key === 'served' && served.length > 0 && (
                      <b>
                        {' '}
                        {money(servedDue)} still to be paid · {served.filter(o => o.billRequested).length} of {served.length} bills requested
                      </b>
                    )}
                  </p>
                  <div className="waiter-lane-grid">
                  {item.list.map(o => {
                    const mins = elapsedMinutes(o.created, Date.now())
                    const readyCount = (o.readyItems || []).length
                    // Whose dish each line is, only worth showing when the order mixes restaurants.
                    const mixed = brandsOnOrder(brands, o.lines).length > 1
                    const status = o.status
                    const isServed = status === 'Completed'
                    const dishes = (
                        <ul>
                          {o.lines.map(l => {
                            const itemDone = o.status === 'Ready' || o.status === 'Completed' || (o.readyItems || []).includes(l.id)
                            return (
                              <li key={l.id} className={(itemDone ? 'item-ready-check ' : '') + (l.priority ? 'kds-line-priority ' : '') + (o.calls?.[String(l.id)] && o.status !== 'Completed' ? 'line-called' : '')}>
                                <b>{l.qty}×</b>
                                <span>
                                  {l.priority && <span className="line-first-tag"><Flame size={12} /> First</span>}
                                  {l.name}
                                  {mixed && <BrandChip brand={brandOfItem(brands, { brand: l.brand })!} />}
                                  {l.modifier && <em className="kds-line-mod">{l.modifier}</em>}
                                </span>
                                {o.calls?.[String(l.id)] && o.status !== 'Completed' && (
                                  <span className="kds-called-tag pick-up-now">
                                    <BellRing size={12} /> Pick up now
                                  </span>
                                )}
                                {itemDone && <CheckCheck size={14} className="item-check-icon" />}
                              </li>
                            )
                          })}
                        </ul>
                    )
                    const out = billOut(o, false, now)
                    return (
                      <article className={'kitchen-ticket waiter-ticket' + (isServed ? ' is-served' : '') + (o.billRequested ? ' bill-asked' : '') + (out ? ' bill-out' : '') + (out?.late ? ' late' : '')} key={o.id}>
                        <div className="kitchen-ticket-top">
                          <span>
                            #{o.id.slice(0, 6).toUpperCase()} · {o.waiterName || waiterName}
                          </span>
                          <span className="ticket-age">
                            <Clock size={12} /> {mins}m
                          </span>
                        </div>
                        <div className="ticket-title-row">
                          <h3>{o.mode === 'Dine-in' ? 'Table ' + o.table : 'Takeaway'}</h3>
                          {o.priority && o.priority !== 'Normal' && (
                            <span className={'priority-badge priority-' + o.priority.toLowerCase()}>{o.priority}</span>
                          )}
                        </div>
                        {o.customerName && (
                          <div className="ticket-member-tag">
                            👑 <b>{o.customerName}</b> ({o.customerId || o.membershipTier || 'Member'})
                            {o.membershipDiscount ? ` · ${o.membershipDiscount}% OFF` : ''}
                          </div>
                        )}
                        {out && (
                          <div className={'ticket-bill-out' + (out.late ? ' late' : '')} role="status">
                            <b>Bill given · {out.label}</b>
                            <span>Take {money(o.total)} to the counter</span>
                          </div>
                        )}
                        <small className="ticket-guests-meta">
                          {o.guests ? `👥 ${o.guests} guests · ` : ''}
                          <b>{money(o.total)}</b>
                          {status === 'New' ? ' · waiting for the kitchen' : status === 'Preparing' ? ' · cooking' : ''}
                          {isServed && o.servedAt ? ` · served ${elapsedMinutes(o.servedAt, Date.now())}m ago` : ''}
                        </small>

                        {isServed ? (
                          <details className="ticket-dishes">
                            <summary>
                              {o.lines.reduce((sum, l) => sum + l.qty, 0)} dishes · {o.lines.map(l => l.qty + '× ' + l.name).join(', ')}
                            </summary>
                            {dishes}
                          </details>
                        ) : (
                          dishes
                        )}

                        {(() => {
                          // Progress of each kitchen station, when the order is split between stations.
                          const tickets = orderTickets(o).filter(t => t.lines.length > 0)
                          if (tickets.length < 2 || status === 'Completed') return null
                          const toServe = status === 'Ready' ? [] : tickets.filter(t => t.status === 'Ready' && t.serveNow && !t.pickedUpAt)
                          return (
                            <>
                              <div className="station-progress" aria-label="Kitchen stations">
                                {tickets.map(t => (
                                  <span
                                    key={t.id}
                                    className={'station-chip ' + (toServe.includes(t) ? 's-serve' : 's-' + t.status.toLowerCase())}
                                  >
                                    {t.name} · {toServe.includes(t) ? 'serve now' : ticketWord(t)}
                                  </span>
                                ))}
                              </div>
                              {toServe.map(t => (
                                <button
                                  key={t.id}
                                  type="button"
                                  className="station-pickup"
                                  disabled={!!error}
                                  onClick={() => void pickUp(o, t.id, t.name)}
                                >
                                  <CheckCheck size={15} /> {t.name} ready — mark picked up
                                </button>
                              ))}
                            </>
                          )
                        })()}

                        {status === 'Preparing' && o.lines.length > 0 && (
                          <div className="prep-progress-bar">
                            <div
                              className="prep-progress-fill"
                              style={{ width: `${Math.round((readyCount / o.lines.length) * 100)}%` }}
                            />
                            <span>
                              {readyCount}/{o.lines.length} dishes plated
                            </span>
                          </div>
                        )}

                        {o.note && (
                          <div className="kitchen-note">
                            <strong>Note</strong>
                            <p>{o.note}</p>
                          </div>
                        )}

                        <div className="waiter-ticket-actions">
                          {status === 'Ready' && (
                            <button
                              type="button"
                              className="ticket-action"
                              onClick={() => void serve(o)}
                              disabled={!!error}
                            >
                              <span>Mark served</span>
                              <CheckCheck size={16} />
                            </button>
                          )}

                          <button
                            type="button"
                            className={'waiter-bill-btn ' + (o.billRequested ? 'requested' : '')}
                            onClick={() => void requestBill(o)}
                          >
                            <CreditCard size={15} />
                            <span>
                              {o.billRequested ? 'Bill requested ✓' : 'Request bill'}
                            </span>
                          </button>

                          <button
                            type="button"
                            className="waiter-secondary-btn"
                            onClick={() => {
                              setAppendTargetOrder(o)
                              setTab('order')
                            }}
                          >
                            <Plus size={14} /> Add items
                          </button>

                          {/* Served orders are cancelled by the manager; a waiter can cancel until then. */}
                          {(status !== 'Completed' || management) && !o.paidAt && (
                            <button type="button" className="waiter-cancel-btn" onClick={() => setCancelTarget(o)}>
                              <Ban size={14} /> Cancel order
                            </button>
                          )}
                        </div>
                      </article>
                    )
                  })}
                  </div>
                  {!item.list.length && (
                    <div className="kitchen-empty waiter-lane-empty">
                      <ChefHat size={20} />
                      <p>{item.empty}</p>
                    </div>
                  )}
                </section>
              ))}
          </div>
        )}
      </main>
      {cancelTarget && (
        <CancelOrderDialog
          order={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onCancelled={(updated, order, reason) => {
            setOrders(updated.filter(o => management || !o.waiterId || o.waiterId === userId))
            setCancelTarget(null)
            setError('')
            setNotice(`${order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'} (#${order.id.slice(0, 6).toUpperCase()}) cancelled: ${reason}. The kitchen has been told.`)
          }}
        />
      )}
    </div>
  )
}
