import { BILL_LATE_MINUTES, billOut, useNow } from './admin/bill-out'
import { refreshOrders, advanceSharedOrder, subscribeRealtime, syncWorkspaceToServer, setHistoryDays, refundedCents } from './admin/service'
import { orderTickets, ticketWord } from './admin/stations'
import './admin/StationSettings.css'
import Billing from './Billing'
import ShiftClose from './ShiftClose'
import { loadPayments, paymentKey, type Payment } from './admin/payments'
import {
  restaurantTimeZone,
  orderKey,
  money,
  localDate,
  initialData,
  dataKey,
  putWorkspaceRaw,
  dataSchema,
  isCustomerBirthdayToday,
  tierDiscountPercent,
  nextMemberId,
  buildWhatsAppUrl,
  type AdminData,
  type Entry,
  type Order,
  newId,
} from './admin/model'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Plus,
  ReceiptText,
  ArrowUpRight,
  Search,
  ShoppingBag,
  Bell,
  CheckCheck,
  Wallet,
  Banknote,
  UserCheck,
  Calendar,
  Award,
  Cake,
  Tag,
  Phone,
  UserPlus,
  MessageSquareShare,
  Gift,
  X,
  Clock,
  Users,
  LockKeyhole,
} from 'lucide-react'
import { loadDemoWorkspace } from './admin/demo-data'
import DateRange from './admin/DateRange'
import { inDates, type Dates } from './admin/dates'
import Pager from './admin/Pager'
import { usePage } from './admin/usePage'
import { brandsOf, brandsOnOrder } from './admin/brands'
import BrandChip from './admin/BrandChip'
import { formatBookingTime, normalizeTableName, tablesFreeAt } from './admin/bookings'
import MemberForm from './admin/MemberForm'
import MemberOrders from './admin/MemberOrders'
import { memberOrders, type NewMemberValues } from './admin/members'
import './Cashier.css'
import './Kitchen.css'

export default function Cashier({
  management = false,
  cashierName = 'Cashier',
}: {
  management?: boolean
  cashierName?: string
}) {
  const [tab, setTab] = useState<'billing' | 'bookings' | 'members'>('billing')
  const [adminData, setAdminData] = useState<AdminData>(initialData)
  const [payments, setPayments] = useState<Payment[]>([])
  const [bill, setBill] = useState<Order | null>(null)
  const [closingShift, setClosingShift] = useState(false)
  const [orders, setOrders] = useState<Order[]>([])
  const now = useNow()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('All')
  /** Bills of other days: empty shows today's bills and everything still unpaid. */
  const [billDates, setBillDates] = useState<Dates>({ from: '', to: '' })
  const [name, setName] = useState('')

  // Reception: Customer CRM, Wishes & Discount Allow Prompt state
  const [customerLookupQuery, setCustomerLookupQuery] = useState('')
  const [showNewMemberForm, setShowNewMemberForm] = useState(false)
  const [lastWhatsAppLink, setLastWhatsAppLink] = useState<{ label: string; url: string } | null>(null)
  const [pendingDiscountPrompt, setPendingDiscountPrompt] = useState<{
    customer: Entry
    discountPct: number
    reason: string
  } | null>(null)

  // Reception: Book a Table state
  const [showBookingForm, setShowBookingForm] = useState(false)
  const [bookingFilter, setBookingFilter] = useState<'All' | 'Requested' | 'Booked' | 'Arrived' | 'Cancelled'>('All')
  /** The table staff picked for each website booking request before confirming it. */
  const [requestTables, setRequestTables] = useState<Record<string, string>>({})
  const [bookingDraft, setNewBooking] = useState(() => ({
    memberId: '',
    name: '',
    phone: '',
    date: localDate(new Date().toISOString()),
    time: '19:30',
    guests: '4',
    table: '',
    notes: '',
  }))

  // The counter works on today: it holds today's and yesterday's bills plus everything still unpaid, so the
  // screen stays quick however long the restaurant has been open. Older bills (to reprint or refund) are
  // fetched when the cashier picks their dates. Declared before the loading effect so the first request asks for it.
  useEffect(() => {
    setHistoryDays(2)
    return () => setHistoryDays(0)
  }, [])

  useEffect(() => {
    const load = async () => {
      try {
        const workspace = loadDemoWorkspace()
        setAdminData(workspace.data)
        setOrders(await refreshOrders())
        setPayments(loadPayments())
        setName(workspace.data.settings.name)
        setError('')
      } catch {
        setError('Connection lost. Displayed orders may be outdated; reconnect before billing.')
      }
    }
    void load()
    const timer = setInterval(load, 2500)
    const unsub = subscribeRealtime(() => {
      void load()
    })
    const listener = (event: StorageEvent) => {
      if (event.key === orderKey || event.key === paymentKey || event.key === dataKey || event.key === null) void load()
    }
    window.addEventListener('storage', listener)
    window.addEventListener('focus', load)
    window.addEventListener('restaurant-workspace-changed', load)
    return () => {
      clearInterval(timer)
      unsub()
      window.removeEventListener('storage', listener)
      window.removeEventListener('focus', load)
      window.removeEventListener('restaurant-workspace-changed', load)
    }
  }, [])

  const customers = (adminData.records.customers || []).filter(item => !item.archived)
  const reservations = (adminData.records.reservations || []).filter(item => !item.archived)
  const tables = (adminData.records.tables || []).filter(item => !item.archived)
  // Tables are named by the restaurant ("01", "T1", "Terrace 2"…): the choice is only ever one that exists.
  const newBooking = { ...bookingDraft, table: tables.some(item => item.values.name === bookingDraft.table) ? bookingDraft.table : tables[0]?.values.name || '' }
  const messageLogs = (adminData.records.messages || []).filter(item => !item.archived)
  const birthdayCustomersToday = customers.filter(c => isCustomerBirthdayToday(c.values.birthday))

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
      setError('Could not save reception record.')
      return false
    }
  }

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
        notes: newMember.notes.trim() || `${newMember.tier} Member registered at Cashier / Reception`,
      },
    }
    const nextCustomers = [entry, ...(adminData.records.customers || [])]
    const welcomeText = `Welcome to ${adminData.settings.name}, ${entry.values.name}! Your Member ID is ${assignedId} (${entry.values.tier} Tier). Show this ID on your next visit!`
    const nextMessages: Entry[] = [
      {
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
          sentBy: cashierName,
        },
      },
      ...(adminData.records.messages || []),
    ]
    if (isCustomerBirthdayToday(entry.values.birthday)) {
      const bdayText = `🎂 Happy Birthday ${entry.values.name} (${assignedId})! Wishing you a wonderful celebration from ${adminData.settings.name}!`
      nextMessages.unshift({
        id: newId('msg-bday'),
        archived: false,
        values: {
          memberId: assignedId,
          customerName: entry.values.name,
          phone: entry.values.phone,
          type: 'Birthday wish',
          discount: 'Birthday',
          text: bdayText,
          sentAt: new Date().toISOString(),
          sentBy: cashierName,
        },
      })
    }

    if (
      saveWorkspaceData({
        ...adminData,
        records: { ...adminData.records, customers: nextCustomers, messages: nextMessages },
      })
    ) {
      setShowNewMemberForm(false)
      setError('')
      setLastWhatsAppLink({
        label: `Send Welcome Card to ${entry.values.name} (${entry.values.phone}) on WhatsApp`,
        url: buildWhatsAppUrl(entry.values.phone, welcomeText),
      })
      const eligibleDisc = tierDiscountPercent(entry.values.tier, isCustomerBirthdayToday(entry.values.birthday))
      if (eligibleDisc > 0) {
        setPendingDiscountPrompt({
          customer: entry,
          discountPct: eligibleDisc,
          reason: isCustomerBirthdayToday(entry.values.birthday)
            ? `🎂 Birthday Special (${eligibleDisc}% OFF)`
            : `👑 ${entry.values.tier} Membership (${eligibleDisc}% OFF)`,
        })
      }
      setNotice(`🎉 New Member Registered at Reception! ID: ${assignedId} (${entry.values.name} · ${entry.values.tier}).`)
      return true
    }
    return false
  }

  function sendApprovedDiscountMessage(customer: Entry, discountPct: number) {
    const memberId = customer.values.memberId || customer.id
    const custName = customer.values.name
    const phone = customer.values.phone || ''
    const text = `🏷️ Special Offer Approved for ${custName} (${memberId} · ${customer.values.tier || 'Member'})! A ${discountPct}% Discount has been approved at ${adminData.settings.name} Reception/Cashier. Thank you for visiting us!`
    const msgEntry: Entry = {
      id: newId('msg-disc'),
      archived: false,
      values: {
        memberId,
        customerName: custName,
        phone,
        type: 'Discount Approved & Sent',
        discount: `${discountPct}%`,
        text,
        sentAt: new Date().toISOString(),
        sentBy: cashierName,
      },
    }
    saveWorkspaceData({
      ...adminData,
      records: { ...adminData.records, messages: [msgEntry, ...(adminData.records.messages || [])] },
    })
    if (phone) {
      setLastWhatsAppLink({
        label: `Send ${discountPct}% Discount Msg to ${custName} (${phone}) on WhatsApp`,
        url: buildWhatsAppUrl(phone, text),
      })
    }
    setNotice(`✅ Allowed! ${discountPct}% Discount approved for ${custName} (${memberId}).${phone ? ' Tap the WhatsApp button to tell them.' : ''}`)
  }

  /** The tables a booking on that date and time can be given: not booked around then, and not seated right now. */
  function freeTablesFor(date: string, time: string) {
    const busyNow = orders.filter(order => order.mode === 'Dine-in' && !paidOrderIds.has(order.id)).map(order => order.table)
    const free = tablesFreeAt(tables.map(t => t.values.name), reservations, date, time, { busyNow })
    return tables.filter(t => free.includes(t.values.name))
  }

  function bookedTimesFor(tableName: string, date: string) {
    return reservations
      .filter(
        r =>
          r.values.status === 'Booked' &&
          r.values.date === date &&
          normalizeTableName(r.values.table) === normalizeTableName(tableName)
      )
      .map(r => r.values.time)
      .sort()
  }

  function handleBookTable(e: React.FormEvent) {
    e.preventDefault()
    if (!newBooking.name.trim()) {
      setError('Guest name is required to book a table.')
      return
    }
    if (!freeTablesFor(newBooking.date, newBooking.time).some(t => t.values.name === bookingDraft.table)) {
      setError('Choose a table that is free at that time.')
      return
    }
    const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
    const clash = bookedTimesFor(newBooking.table, newBooking.date).find(
      t => Math.abs(toMinutes(t) - toMinutes(newBooking.time)) < 90
    )
    if (clash) {
      setError(
        `Table ${newBooking.table} is already booked at ${formatBookingTime(clash)} on ${newBooking.date}. Choose another table or a time at least 90 minutes apart.`
      )
      return
    }
    const bookingEntry: Entry = {
      id: newId('res'),
      archived: false,
      values: {
        name: newBooking.memberId ? `${newBooking.name.trim()} (${newBooking.memberId})` : newBooking.name.trim(),
        phone: newBooking.phone.trim(),
        date: newBooking.date,
        time: newBooking.time,
        guests: newBooking.guests,
        table: newBooking.table,
        status: 'Booked',
        notes: newBooking.notes.trim() || 'Booked at Reception / Cashier Desk',
      },
    }
    const nextReservations = [bookingEntry, ...(adminData.records.reservations || [])]
    const confirmText = `📅 Table Booking Confirmed at ${adminData.settings.name}! Guest: ${bookingEntry.values.name}, Table ${bookingEntry.values.table} (${bookingEntry.values.guests} Guests) on ${bookingEntry.values.date} at ${bookingEntry.values.time}. We look forward to welcoming you!`
    const nextMessages = [...(adminData.records.messages || [])]
    if (bookingEntry.values.phone) {
      nextMessages.unshift({
        id: newId('msg-book'),
        archived: false,
        values: {
          memberId: newBooking.memberId || 'BOOKING',
          customerName: bookingEntry.values.name,
          phone: bookingEntry.values.phone,
          type: 'Table Booking Confirmed',
          discount: `Table ${bookingEntry.values.table}`,
          text: confirmText,
          sentAt: new Date().toISOString(),
          sentBy: cashierName,
        },
      })
      setLastWhatsAppLink({
        label: `Send Table ${bookingEntry.values.table} Booking Confirmation to ${bookingEntry.values.phone} on WhatsApp`,
        url: buildWhatsAppUrl(bookingEntry.values.phone, confirmText),
      })
    }
    if (
      saveWorkspaceData({
        ...adminData,
        records: { ...adminData.records, reservations: nextReservations, messages: nextMessages },
      })
    ) {
      setShowBookingForm(false)
      setNewBooking({
        memberId: '',
        name: '',
        phone: '',
        date: localDate(new Date().toISOString()),
        time: '19:30',
        guests: '4',
        table: tables[0]?.values.name || '',
        notes: '',
      })
      setNotice(
        `📅 Table ${bookingEntry.values.table} booked for ${bookingEntry.values.name} (${bookingEntry.values.guests} guests at ${bookingEntry.values.time})!`
      )
    }
  }

  /** A booking request from the website: staff choose the table and confirm it, or decline it. */
  function confirmWebsiteBooking(bookingId: string) {
    const booking = reservations.find(r => r.id === bookingId)
    const table = requestTables[bookingId] || ''
    if (!booking) return
    if (!table) {
      setError(`Choose a table for ${booking.values.name} before confirming.`)
      return
    }
    const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
    const clash = bookedTimesFor(table, booking.values.date).find(t => Math.abs(toMinutes(t) - toMinutes(booking.values.time)) < 90)
    if (clash) {
      setError(`Table ${table} is already booked at ${formatBookingTime(clash)} on ${booking.values.date}. Choose another table.`)
      return
    }
    const updated = (adminData.records.reservations || []).map(r =>
      r.id === bookingId ? { ...r, values: { ...r.values, status: 'Booked', table, confirmedBy: cashierName } } : r
    )
    if (saveWorkspaceData({ ...adminData, records: { ...adminData.records, reservations: updated } })) {
      setNotice(`Website booking confirmed: ${booking.values.name} at Table ${table}. Let the guest know on WhatsApp.`)
      if (booking.values.phone) {
        setLastWhatsAppLink({
          label: `Send the booking confirmation to ${booking.values.phone} on WhatsApp`,
          url: buildWhatsAppUrl(
            booking.values.phone,
            `📅 Your table at ${name} is confirmed! ${booking.values.guests} guests on ${booking.values.date} at ${booking.values.time}, Table ${table}. We look forward to welcoming you!`
          ),
        })
      }
    }
  }

  function updateBookingStatus(bookingId: string, status: 'Booked' | 'Arrived' | 'Cancelled') {
    const updated = (adminData.records.reservations || []).map(r =>
      r.id === bookingId ? { ...r, values: { ...r.values, status } } : r
    )
    if (
      saveWorkspaceData({
        ...adminData,
        records: { ...adminData.records, reservations: updated },
      })
    ) {
      setNotice(`Reservation status updated to "${status}".`)
    }
  }

  async function markCounterServed(order: Order) {
    try {
      setOrders(await advanceSharedOrder(order))
      setNotice(`Order #${order.id.slice(0, 6).toUpperCase()} marked as Served / Handed over.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update order.')
    }
  }

  const paidOrderIds = new Set(payments.map(p => p.orderId))
  const active = orders.filter(order => order.status !== 'Completed')
  const billRequestedOrders = orders.filter(order => order.billRequested && !paidOrderIds.has(order.id))
  // Takeaway guests pay when they order, so their bill does not wait for the kitchen.
  const billable = (order: Order) => ['Ready', 'Completed'].includes(order.status) || order.mode === 'Takeaway'
  const readyUnpaidOrders = orders.filter(order => billable(order) && !paidOrderIds.has(order.id))
  const today = localDate(new Date().toISOString())
  const todaysOrders = orders.filter(order => localDate(order.created) === today)
  const activeBookingsCount = reservations.filter(r => r.values.status === 'Booked').length
  const bookingRequestsCount = reservations.filter(r => r.values.status === 'Requested').length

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

  const filteredReservations = reservations.filter(r =>
    bookingFilter === 'All' ? true : r.values.status === bookingFilter
  )

  const pickedDates = Boolean(billDates.from || billDates.to)
  const paymentOf = new Map(payments.map(payment => [payment.orderId, payment]))
  const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: restaurantTimeZone(), hour: '2-digit', minute: '2-digit' })
  const words = query.trim().toLowerCase()
  const matchesQuery = (order: Order) =>
    !words ||
    [order.id, order.table, order.waiterName || '', order.customerName || '', order.customerId || '', ...order.lines.map(line => line.name)]
      .join(' ')
      .toLowerCase()
      .includes(words)

  const bookingFree = freeTablesFor(newBooking.date, newBooking.time)

  // Bills to collect: every order that is not paid yet, whatever day it was opened. Guests who asked for the
  // bill come first, then the tables that have been waiting longest.
  // A bill that has been at the table too long without the money coming back is put before everything else.
  const urgency = (order: Order) => (billOut(order, false, now)?.late ? 2 : order.billRequested ? 1 : 0)
  const due = orders
    .filter(order => !paidOrderIds.has(order.id) && matchesQuery(order))
    .sort((a, b) => urgency(b) - urgency(a) || Date.parse(a.created) - Date.parse(b.created))
  const billsOut = orders.filter(order => billOut(order, paidOrderIds.has(order.id), now))
  const billsOutTotal = billsOut.reduce((sum, order) => sum + order.total, 0)
  const billsLate = billsOut.filter(order => billOut(order, false, now)?.late).length
  const dueTotal = due.reduce((sum, order) => sum + order.total, 0)
  const duePage = usePage(due, 12, words)

  // Paid bills: today's, or the dates the cashier picked, newest first. Twenty at a time.
  const visible = orders
    .filter(order => paidOrderIds.has(order.id) && (pickedDates ? inDates(localDate(order.created), billDates) : localDate(order.created) === today))
    .filter(order => (filter === 'All' || paymentOf.get(order.id)?.method === filter) && matchesQuery(order))
    .sort((a, b) => Date.parse(paymentOf.get(b.id)?.created || b.created) - Date.parse(paymentOf.get(a.id)?.created || a.created))
  const billPage = usePage(visible, 20, [filter, words, billDates.from, billDates.to].join('|'))

  // What the counter took today, after refunds: the same sum the shift report makes.
  const paymentsToday = payments.filter(payment => localDate(payment.created) === today)
  const takenToday = (method?: string) =>
    paymentsToday.filter(payment => !method || payment.method === method).reduce((sum, payment) => sum + payment.amountCents - refundedCents(payment.id), 0) / 100

  return (
    <div className="cashier-shell">
      <header className="cashier-header">
        <div>
          <ReceiptText size={27} />
          <strong>
            {name}
            <small>Reception, table booking & cashier desk · {cashierName}</small>
          </strong>
        </div>

        <div className="cashier-tabs">
          <button
            type="button"
            className={tab === 'billing' ? 'active' : ''}
            onClick={() => setTab('billing')}
          >
            <ReceiptText size={14} />
            Billing Queue ({readyUnpaidOrders.length})
          </button>
          <button
            type="button"
            className={tab === 'bookings' ? 'active' : ''}
            onClick={() => setTab('bookings')}
          >
            <Calendar size={14} />
            Book a Table ({activeBookingsCount})
            {bookingRequestsCount > 0 && <span className="cashier-request-badge">{bookingRequestsCount} new</span>}
          </button>
          <button
            type="button"
            className={tab === 'members' ? 'active' : ''}
            onClick={() => setTab('members')}
          >
            <Award size={14} />
            Members & Wishes ({customers.length})
          </button>
        </div>

        <nav>
          {management && <Link to="/manager">Manager Hub</Link>}
          <button type="button" onClick={() => setClosingShift(true)}>
            <LockKeyhole size={16} />
            Close shift
          </button>
          <Link className="cashier-new" to="/pos" state={{ from: 'cashier' }}>
            <Plus size={18} />
            New order
          </Link>
        </nav>
      </header>

      <main className="cashier-main">
        <div className="cashier-top-bar">
          <div>
            <h1>
              {tab === 'billing'
                ? 'Cashier & Counter Billing'
                : tab === 'bookings'
                ? 'Table Bookings & Reception Record'
                : 'Customer Memberships, Past Orders & Wishes'}
            </h1>
            <p>
              {tab === 'billing'
                ? 'Settle ready & served orders, print 80mm thermal receipts, and approve member discounts.'
                : tab === 'bookings'
                ? 'Reserve tables for walk-in or phone guests, link Member IDs, and mark guests arrived.'
                : 'Look up Member IDs and past orders, send birthday wishes on WhatsApp, and approve member discounts.'}
            </p>
          </div>
          <div className="cashier-top-actions">
            <button
              type="button"
              className="cashier-btn-outline"
              onClick={() => {
                setTab('bookings')
                setShowBookingForm(true)
              }}
            >
              <Calendar size={15} /> + Book a Table
            </button>
            <button
              type="button"
              className="cashier-btn-outline"
              onClick={() => {
                setTab('members')
                setShowNewMemberForm(true)
              }}
            >
              <UserPlus size={15} /> + New Member
            </button>
            <Link to="/pos" state={{ from: 'cashier' }} className="cashier-btn-solid">
              Open POS <ArrowUpRight size={15} />
            </Link>
          </div>
        </div>

        {billRequestedOrders.length > 0 && (
          <div className="cashier-bill-alert" role="status" aria-live="polite">
            <div className="bill-alert-left">
              <Bell size={20} />
              <div>
                <strong>
                  {billRequestedOrders.length} Table{billRequestedOrders.length > 1 ? 's' : ''} Requested Bill from
                  Waiter!
                </strong>
                <p>
                  {billRequestedOrders
                    .map(
                      o =>
                        `${o.mode === 'Dine-in' ? 'Table ' + o.table : 'Takeaway'} (#${o.id.slice(0, 6).toUpperCase()} · ${money(o.total)})`
                    )
                    .join(' · ')}
                </p>
              </div>
            </div>
            <button type="button" className="settle-now-btn" onClick={() => setBill(billRequestedOrders[0])}>
              Settle {billRequestedOrders[0].mode === 'Dine-in' ? 'Table ' + billRequestedOrders[0].table : 'Order'} Now →
            </button>
          </div>
        )}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <div className="cashier-notice" role="status">
            <div className="cashier-notice-body">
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
            <button type="button" onClick={() => setNotice('')}>
              ×
            </button>
          </div>
        )}

        {/* DISCOUNT PERMISSION ("ALLOW MANGY") PROMPT BANNER */}
        {pendingDiscountPrompt && (
          <div
            role="dialog"
            aria-label="Discount Approval Required"
            className="discount-allow-prompt-banner"
          >
            <div className="discount-allow-left">
              <div className="discount-allow-icon">
                <Tag size={22} />
              </div>
              <div>
                <strong>
                  🛡️ Discount Permission Required: Allow {pendingDiscountPrompt.discountPct}% Discount for{' '}
                  {pendingDiscountPrompt.customer.values.name} ({pendingDiscountPrompt.customer.values.memberId})?
                </strong>
                <p>
                  Eligible for <b>{pendingDiscountPrompt.reason}</b>. Clicking <b>Allow</b> will approve the{' '}
                  <b>{pendingDiscountPrompt.discountPct}% discount</b> AND send the Discount Notification message to{' '}
                  {pendingDiscountPrompt.customer.values.phone || 'customer'}.
                </p>
              </div>
            </div>
            <div className="discount-allow-actions">
              <button
                type="button"
                className="discount-allow-btn approve"
                onClick={() => {
                  sendApprovedDiscountMessage(pendingDiscountPrompt.customer, pendingDiscountPrompt.discountPct)
                  setPendingDiscountPrompt(null)
                }}
              >
                <CheckCheck size={15} /> Allow {pendingDiscountPrompt.discountPct}% Discount & Send Msg
              </button>
              <button
                type="button"
                className="discount-allow-btn deny"
                onClick={() => {
                  setPendingDiscountPrompt(null)
                  setNotice(
                    `Discount not allowed (0% applied) for ${pendingDiscountPrompt.customer.values.name} (${pendingDiscountPrompt.customer.values.memberId}).`
                  )
                }}
              >
                <X size={15} /> Don't Allow (0%)
              </button>
            </div>
          </div>
        )}

        <div className="cashier-summary">
          <div className={due.length ? 'active-kpi' : ''} onClick={() => setTab('billing')}>
            <Wallet size={20} />
            <span>
              To collect
              <strong>{money(dueTotal)}</strong>
              <small>
                {due.length} unpaid {due.length === 1 ? 'bill' : 'bills'} · {readyUnpaidOrders.length} ready to settle
              </small>
            </span>
          </div>
          <div className={billRequestedOrders.length ? 'kpi-alert' : ''} onClick={() => setTab('billing')}>
            <Bell size={20} />
            <span>
              Bill requests
              <strong>{billRequestedOrders.length}</strong>
              <small>{billRequestedOrders.length ? 'Guests are waiting for their bill' : 'Nobody is waiting'}</small>
            </span>
          </div>
          <div onClick={() => setTab('billing')}>
            <Banknote size={20} />
            <span>
              Collected today
              <strong>{money(takenToday())}</strong>
              <small>
                Cash {money(takenToday('Cash'))} · Card {money(takenToday('Card'))} · Online {money(takenToday('Online'))}
              </small>
            </span>
          </div>
          <div onClick={() => setTab('billing')}>
            <ShoppingBag size={20} />
            <span>
              Bills paid today
              <strong>{paymentsToday.length}</strong>
              <small>
                {todaysOrders.length} orders today · {active.length} in the kitchen
              </small>
            </span>
          </div>
        </div>

        {/* TAB 2: BOOK A TABLE & RECEPTION RESERVATIONS RECORD */}
        {tab === 'bookings' && (
          <section className="cashier-orders cashier-bookings">
            <div className="cashier-orders-heading">
              <div>
                <h2>📅 Book a Table & Reception Reservations Record</h2>
                <p>
                  Record guest table bookings, link to Customer Member IDs, assign tables, and track arrival status.
                </p>
              </div>
              <button
                type="button"
                className="primary-action-pill"
                onClick={() => setShowBookingForm(v => !v)}
              >
                <Plus size={15} /> {showBookingForm ? 'Close Booking Form' : '+ Book a Table Now'}
              </button>
            </div>

            {showBookingForm && (
              <form
                className="waiter-member-form cashier-booking-form"
                onSubmit={handleBookTable}
              >
                <div className="member-form-head">
                  <div>
                    <h3>Book a Table (Reception Desk)</h3>
                    <p>Select an existing Member ID to auto-fill guest details, or enter a walk-in/phone guest.</p>
                  </div>
                </div>
                <div className="member-form-grid">
                  <label>
                    Quick Fill from Member ID (Optional)
                    <select
                      value={newBooking.memberId}
                      onChange={e => {
                        const memId = e.target.value
                        const found = customers.find(c => c.values.memberId === memId)
                        if (found) {
                          setNewBooking({
                            ...newBooking,
                            memberId: memId,
                            name: found.values.name,
                            phone: found.values.phone || '',
                            notes: found.values.notes || `${found.values.tier} Member`,
                          })
                        } else {
                          setNewBooking({ ...newBooking, memberId: '' })
                        }
                      }}
                    >
                      <option value="">-- Walk-in / New Guest --</option>
                      {customers.map(c => (
                        <option key={c.id} value={c.values.memberId}>
                          {c.values.memberId} · {c.values.name} ({c.values.phone})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Guest Full Name *
                    <input
                      required
                      placeholder="e.g. Ahmed Khan"
                      value={newBooking.name}
                      onChange={e => setNewBooking({ ...newBooking, name: e.target.value })}
                    />
                  </label>
                  <label>
                    Phone / WhatsApp Number *
                    <input
                      required
                      placeholder="e.g. 03098130583"
                      value={newBooking.phone}
                      onChange={e => setNewBooking({ ...newBooking, phone: e.target.value })}
                    />
                  </label>
                  <label>
                    Booking Date *
                    <input
                      type="date"
                      required
                      value={newBooking.date}
                      onChange={e => setNewBooking({ ...newBooking, date: e.target.value })}
                    />
                  </label>
                  <label>
                    Arrival Time *
                    <input
                      type="time"
                      required
                      value={newBooking.time}
                      onChange={e => setNewBooking({ ...newBooking, time: e.target.value })}
                    />
                  </label>
                  <label>
                    Number of Guests *
                    <input
                      type="number"
                      min="1"
                      max="30"
                      required
                      value={newBooking.guests}
                      onChange={e => setNewBooking({ ...newBooking, guests: e.target.value })}
                    />
                  </label>
                  <label>
                    Assign Table # *
                    {/* Only tables that are free on that date at that time; change the date or time and the list follows. */}
                    <select
                      required
                      value={bookingFree.some(t => t.values.name === bookingDraft.table) ? bookingDraft.table : ''}
                      onChange={e => setNewBooking({ ...newBooking, table: e.target.value })}
                    >
                      <option value="">{bookingFree.length ? `Choose a table… (${bookingFree.length} free)` : 'No table is free at this time'}</option>
                      {bookingFree.map(t => {
                        const times = bookedTimesFor(t.values.name, newBooking.date)
                        return (
                          <option key={t.id} value={t.values.name}>
                            Table {t.values.name} ({t.values.area} · {t.values.seats} seats)
                            {times.length ? ` · also booked ${times.map(formatBookingTime).join(', ')}` : ''}
                          </option>
                        )
                      })}
                    </select>
                    {bookingFree.length < tables.length && (
                      <small className="booking-free-note">
                        {tables.length - bookingFree.length} of {tables.length} tables are taken at {formatBookingTime(newBooking.time)} and are not listed.
                      </small>
                    )}
                  </label>
                  <label className="cashier-span-2">
                    Special Request / Birthday Setup Notes
                    <input
                      placeholder="e.g. Birthday table decor, window seat, VIP guest"
                      value={newBooking.notes}
                      onChange={e => setNewBooking({ ...newBooking, notes: e.target.value })}
                    />
                  </label>
                </div>
                <div className="member-form-actions">
                  <button type="submit" className="counter-bill-button">
                    📅 Save Table Booking & Generate WhatsApp Confirmation
                  </button>
                </div>
              </form>
            )}

            <div className="cashier-filters">
              <div className="cashier-chip-row">
                {(['All', 'Requested', 'Booked', 'Arrived', 'Cancelled'] as const).map(st => (
                  <button
                    key={st}
                    type="button"
                    className={'cashier-chip' + (bookingFilter === st ? ' active' : '')}
                    aria-pressed={bookingFilter === st}
                    onClick={() => setBookingFilter(st)}
                  >
                    {st} ({st === 'All' ? reservations.length : reservations.filter(r => r.values.status === st).length})
                  </button>
                ))}
              </div>
            </div>

            <div className="cashier-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Guest & Phone</th>
                    <th>Table & Party Size</th>
                    <th>Date & Time</th>
                    <th>Notes / Preferences</th>
                    <th>Booking Status</th>
                    <th>Reception Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredReservations.map(res => (
                    <tr key={res.id}>
                      <td>
                        <strong>{res.values.name}</strong>
                        {res.values.source === 'Website' && <span className="cashier-source-tag">Website</span>}
                        <small>
                          <Phone size={11} /> {res.values.phone || 'No phone'}
                        </small>
                      </td>
                      <td>
                        {res.values.status === 'Requested' ? (
                          <select
                            aria-label={`Table for ${res.values.name}`}
                            value={requestTables[res.id] || ''}
                            onChange={e => setRequestTables(current => ({ ...current, [res.id]: e.target.value }))}
                          >
                            <option value="">Choose a table…</option>
                            {freeTablesFor(res.values.date, res.values.time).map(t => (
                              <option key={t.id} value={t.values.name}>
                                {t.values.name}
                                {t.values.seats ? ` (${t.values.seats} seats)` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <strong>{res.values.table ? `Table ${res.values.table}` : 'No table yet'}</strong>
                        )}
                        <small>
                          <Users size={11} /> {res.values.guests} Guests
                        </small>
                      </td>
                      <td>
                        <strong>{res.values.date}</strong>
                        <small>
                          <Clock size={11} /> {res.values.time}
                        </small>
                      </td>
                      <td>
                        <span className="cashier-items-cell">{res.values.notes || 'Standard table booking'}</span>
                      </td>
                      <td>
                        <span
                          className={
                            'cashier-status ' +
                            (res.values.status === 'Arrived'
                              ? 'ready'
                              : res.values.status === 'Cancelled'
                              ? 'completed'
                              : res.values.status === 'Requested'
                              ? 'new'
                              : 'preparing')
                          }
                        >
                          {res.values.status === 'Requested' ? 'Request – confirm' : res.values.status}
                        </span>
                      </td>
                      <td>
                        <div className="cashier-row-actions">
                          {res.values.status === 'Requested' && (
                            <>
                              <button type="button" className="counter-bill-button" onClick={() => confirmWebsiteBooking(res.id)}>
                                ✓ Confirm
                              </button>
                              <button type="button" className="counter-serve-button" onClick={() => updateBookingStatus(res.id, 'Cancelled')}>
                                Decline
                              </button>
                            </>
                          )}
                          {res.values.status !== 'Arrived' && res.values.status !== 'Requested' && (
                            <button
                              type="button"
                              className="counter-bill-button"
                              onClick={() => updateBookingStatus(res.id, 'Arrived')}
                            >
                              ✓ Mark Arrived
                            </button>
                          )}
                          {res.values.status === 'Booked' && (
                            <button
                              type="button"
                              className="counter-serve-button"
                              onClick={() => updateBookingStatus(res.id, 'Cancelled')}
                            >
                              Cancel
                            </button>
                          )}
                          {res.values.phone && (
                            <a
                              href={buildWhatsAppUrl(
                                res.values.phone,
                                res.values.status === 'Requested'
                                  ? `Hello ${res.values.name}, thank you for your booking request at ${name} for ${res.values.guests} guests on ${res.values.date} at ${res.values.time}. We will confirm it shortly.`
                                  : `📅 Reminder from ${name}: Your booking for Table ${res.values.table} (${res.values.guests} guests) on ${res.values.date} at ${res.values.time} is confirmed!`
                              )}
                              target="_blank"
                              rel="noreferrer"
                              className="counter-serve-button"
                            >
                              📲 WhatsApp ↗
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredReservations.length && (
                <div className="module-empty">
                  <h3>No table bookings in this view</h3>
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 3: CUSTOMER ID, PAST ORDERS, AUTO BIRTHDAY WISH & DISCOUNT ALLOW HUB */}
        {tab === 'members' && (
          <section className="waiter-crm-hub">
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
                      Click WhatsApp below to open the birthday wish for that member, or click{' '}
                      <b>Apply 20% Discount (Ask Allow)</b>.
                    </p>
                  </div>
                </div>
                <div className="crm-bday-actions">
                  {birthdayCustomersToday.map(c => {
                    const bdayMsg = `🎂 Happy Birthday ${c.values.name} (${c.values.memberId})! Wishing you a wonderful celebration from ${name}!`
                    return (
                      <div key={c.id} className="crm-bday-pill">
                        <span>
                          <b>{c.values.memberId}</b> · {c.values.name} ({c.values.phone}) ·{' '}
                          <em className="cashier-wish-sent">🎂 Birthday today</em>
                        </span>
                        {c.values.phone && (
                          <a
                            href={buildWhatsAppUrl(c.values.phone, bdayMsg)}
                            target="_blank"
                            rel="noreferrer"
                            className="cashier-wa-btn"
                          >
                            📲 WhatsApp Wish ({c.values.phone}) ↗
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDiscountPrompt({
                              customer: c,
                              discountPct: 20,
                              reason: '🎂 Birthday Special (20% OFF)',
                            })
                          }
                        >
                          <Gift size={13} /> Apply 20% Discount (Ask Allow)
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="crm-hub-top">
              <label className="crm-lookup-input">
                <Search size={17} />
                <input
                  placeholder="Reception Lookup: Enter Customer Member ID (MEM-1001), Phone (03098130583), or Name to check past orders…"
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
              <MemberForm staff="Cashier" nextId={nextMemberId(customers)} onSave={registerNewMember} />
            )}

            <div className="crm-hub-columns">
              <div className="crm-members-list">
                <Pager view={memberPage} noun="members" />
                {memberPage.rows.map(c => {
                  const memId = c.values.memberId || c.id
                  const bdayToday = isCustomerBirthdayToday(c.values.birthday)
                  const disc = tierDiscountPercent(c.values.tier, bdayToday)
                  const past = memberOrders(orders, c)
                  const totalSpent = past.reduce((s, o) => s + o.total, 0)

                  return (
                    <article key={c.id} className={'crm-member-card ' + (bdayToday ? 'bday-highlight' : '')}>
                      <div className="crm-card-top">
                        <div>
                          <span className="crm-id-badge">{memId}</span>
                          <span
                            className={
                              'crm-tier-badge tier-' + (c.values.tier || 'Regular').toLowerCase().replace(/\s+/g, '-')
                            }
                          >
                            👑 {c.values.tier || 'Regular'} ({disc}% Eligible)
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
                            <strong>Preferences:</strong> {c.values.address}{' '}
                            {c.values.notes ? `· ${c.values.notes}` : ''}
                          </p>
                        )}
                      </div>

                      <MemberOrders orders={past} customer={c} />

                      <div className="crm-card-actions">
                        <button
                          type="button"
                          className="crm-btn primary"
                          onClick={() => {
                            setNewBooking({
                              ...newBooking,
                              memberId: memId,
                              name: c.values.name,
                              phone: c.values.phone || '',
                              notes: c.values.notes || `${c.values.tier} Member`,
                            })
                            setShowBookingForm(true)
                            setTab('bookings')
                          }}
                        >
                          <Calendar size={13} /> Book Table for {c.values.name.split(' ')[0]}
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

              <aside className="crm-messages-outbox">
                <div className="crm-outbox-head">
                  <div>
                    <h3>📲 Reception Birthday & Discount Outbox</h3>
                    <p>Birthday wishes and approved discounts. Tap WhatsApp to send one.</p>
                  </div>
                  <span>{messageLogs.length} logged</span>
                </div>
                <div className="crm-outbox-list">
                  {/* The newest thirty: the log is a reminder of what was written today, not an archive. */}
                  {messageLogs.slice(0, 30).map(msg => (
                    <div key={msg.id} className="crm-msg-item">
                      <div className="crm-msg-top">
                        <span className="crm-msg-type">{msg.values.type}</span>
                        <span className="crm-msg-disc">{msg.values.discount}</span>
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
                          · {msg.values.sentBy}
                        </span>
                        {msg.values.phone && (
                          <a
                            href={buildWhatsAppUrl(msg.values.phone, msg.values.text)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Send on WhatsApp ↗
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                  {!messageLogs.length && <p className="crm-no-orders">No messages sent yet.</p>}
                </div>
              </aside>
            </div>
          </section>
        )}

        {/* TAB 1: BILLS TO COLLECT, THEN THE PAID BILLS */}
        {tab === 'billing' && (
          <>
            <section className="cashier-orders cashier-due">
              <div className="cashier-orders-heading">
                <div>
                  <h2>Bills to collect</h2>
                  <p>Every table and takeaway that has not paid yet. Bill requests come first, then the longest wait.</p>
                  {billsOut.length > 0 && (
                    <p className={'cashier-bills-out' + (billsLate ? ' late' : '')} role="status">
                      <b>
                        {billsOut.length} bill{billsOut.length > 1 ? 's' : ''} given, payment awaited
                      </b>{' '}
                      · {money(billsOutTotal)}
                      {billsLate ? ` · ${billsLate} waiting over ${BILL_LATE_MINUTES} min` : ''}
                    </p>
                  )}
                </div>
                <label className="cashier-search">
                  <Search size={17} />
                  <input
                    aria-label="Search bills"
                    placeholder="Search table, order #, member, waiter or dish…"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                  />
                </label>
              </div>
              {due.length === 0 ? (
                <div className="module-empty">
                  <CheckCheck size={30} />
                  <h3>{words ? 'No unpaid bill matches' : 'Everything is paid'}</h3>
                  <Link to="/pos" state={{ from: 'cashier' }}>Create a new order →</Link>
                </div>
              ) : (
                <div className="cashier-due-grid">
                  {duePage.rows.map(order => {
                    const orderBrands = brandsOnOrder(brandsOf(adminData.settings), order.lines)
                    const stations = orderTickets(order).filter(ticket => ticket.lines.length > 0)
                    const out = billOut(order, false, now)
                    return (
                      <article key={order.id} className={'cashier-due-card' + (order.billRequested ? ' asked' : '') + (out ? ' bill-out' : '') + (out?.late ? ' late' : '')}>
                        <header>
                          <div>
                            <strong>{order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'}</strong>
                            <small>
                              #{order.id.slice(0, 6).toUpperCase()} · {clock(order.created)}
                              {localDate(order.created) !== today ? ' · ' + localDate(order.created) : ''}
                            </small>
                          </div>
                          <span className={'cashier-status ' + order.status.toLowerCase()}>{order.status === 'Completed' ? 'Served' : order.status}</span>
                        </header>
                        {order.billRequested && !out && <span className="cashier-bill-req-pill">🔔 Bill requested</span>}
                        {out && (
                          <span className={'cashier-bill-out-pill' + (out.late ? ' late' : '')}>
                            Bill given · {out.label} · payment awaited{order.waiterName ? ' from ' + order.waiterName : ''}
                          </span>
                        )}
                        {order.priority && order.priority !== 'Normal' && <span className={'cashier-prio prio-' + order.priority.toLowerCase()}>{order.priority}</span>}
                        <p className="cashier-due-items">{order.lines.map(line => line.qty + ' × ' + line.name).join(', ')}</p>
                        {order.note && <small className="cashier-note-tag">Note: {order.note}</small>}
                        <small className="cashier-waiter-meta">
                          <UserCheck size={11} /> {order.waiterName || 'POS / Counter'}
                          {order.guests ? ` · ${order.guests} guests` : ''}
                        </small>
                        {order.customerName && (
                          <small className="cashier-member-meta">
                            👑 {order.customerName} ({order.customerId || order.membershipTier})
                            {order.membershipDiscount ? ` · ${order.membershipDiscount}% member discount` : ''}
                          </small>
                        )}
                        {order.status !== 'Completed' && stations.length > 1 && (
                          <div className="station-progress" aria-label="Kitchen stations">
                            {stations.map(ticket => (
                              <span key={ticket.id} className={'station-chip s-' + ticket.status.toLowerCase()}>
                                {ticket.name} · {ticketWord(ticket)}
                              </span>
                            ))}
                          </div>
                        )}
                        {orderBrands.length > 0 && (
                          <div className="cashier-brand-chips" aria-label={orderBrands.length > 1 ? 'Bill shared by these restaurants' : 'Restaurant'}>
                            {orderBrands.map(brand => (
                              <BrandChip key={brand.id} brand={brand} logo />
                            ))}
                          </div>
                        )}
                        <footer>
                          <strong className="cashier-due-amount">{money(order.total)}</strong>
                          <div className="cashier-row-actions">
                            {order.status === 'Ready' && (
                              <button type="button" className="counter-serve-button" onClick={() => void markCounterServed(order)} title="Mark order as handed over / served">
                                <CheckCheck size={13} /> Served
                              </button>
                            )}
                            <button className="counter-bill-button" disabled={!!error} onClick={() => setBill(order)}>
                              Take payment
                            </button>
                          </div>
                        </footer>
                      </article>
                    )
                  })}
                </div>
              )}
              <Pager view={duePage} noun="unpaid bills" />
            </section>

            <section className="cashier-orders cashier-paid">
              <div className="cashier-orders-heading">
                <div>
                  <h2>Paid bills</h2>
                  <p>{pickedDates ? 'Bills of the dates you picked.' : 'Today’s receipts. Pick dates to reprint or refund an older bill.'}</p>
                </div>
                <span>
                  {visible.length} {visible.length === 1 ? 'bill' : 'bills'} · {pickedDates ? 'picked dates' : 'today'}
                </span>
              </div>
              <div className="cashier-filters">
                <div className="cashier-method-tabs" role="group" aria-label="Payment method">
                  {['All', 'Cash', 'Card', 'Online'].map(method => (
                    <button key={method} type="button" className={filter === method ? 'on' : ''} aria-pressed={filter === method} onClick={() => setFilter(method)}>
                      {method}
                    </button>
                  ))}
                </div>
                <DateRange value={billDates} onChange={setBillDates} max={today} />
              </div>
              <div className="cashier-table-wrap">
                <table className="cashier-paid-table">
                  <thead>
                    <tr>
                      <th>Bill</th>
                      <th>Table / guest</th>
                      <th>Items</th>
                      <th className="cashier-money">Paid</th>
                      <th>Method</th>
                      <th aria-label="Receipt" />
                    </tr>
                  </thead>
                  <tbody>
                    {billPage.rows.map(order => {
                      const paid = paymentOf.get(order.id)!
                      const refunded = refundedCents(paid.id)
                      return (
                        <tr key={order.id}>
                          <td>
                            <strong>#{order.id.slice(0, 6).toUpperCase()}</strong>
                            <small>
                              {clock(paid.created)}
                              {pickedDates ? ' · ' + localDate(paid.created) : ''}
                            </small>
                          </td>
                          <td>
                            <strong>{order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'}</strong>
                            <small>
                              {order.customerName ? '👑 ' + order.customerName : order.waiterName || 'POS / Counter'}
                              {order.status !== 'Completed' ? ' · ' + order.status.toLowerCase() + ' in kitchen' : ''}
                            </small>
                          </td>
                          <td>
                            <div className="cashier-items-cell">{order.lines.map(line => line.qty + ' × ' + line.name).join(', ')}</div>
                          </td>
                          <td className="cashier-money">
                            <strong>{money(paid.amountCents / 100)}</strong>
                            {refunded > 0 && <small className="cashier-refunded-pill">Refunded −{money(refunded / 100)}</small>}
                          </td>
                          <td>
                            <span className="cashier-paid-pill">{paid.method}</span>
                          </td>
                          <td className="cashier-receipt-cell">
                            {order.status === 'Ready' && (
                              <button type="button" className="counter-serve-button" onClick={() => void markCounterServed(order)}>
                                <CheckCheck size={13} /> Served
                              </button>
                            )}
                            <button type="button" className="cashier-receipt-button" disabled={!!error} onClick={() => setBill(order)}>
                              Receipt
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                <Pager view={billPage} noun="bills" />
                {!visible.length && (
                  <div className="module-empty">
                    <ShoppingBag size={30} />
                    <h3>{pickedDates ? 'No paid bills on these dates' : 'No bills paid yet today'}</h3>
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        <footer className="cashier-footer">
          <span>Reception, Table Booking & Cashier · {name}</span>
          <span>Updates live across waiter, kitchen, cashier and manager</span>
        </footer>
      </main>
      {bill && (
        <Billing
          // The live order, so dishes added while the bill is open show in the total at once.
          order={orders.find(order => order.id === bill.id) || bill}
          cashier={cashierName}
          canRefund={management}
          onClose={() => setBill(null)}
          onPaid={async () => {
            setOrders(await refreshOrders())
            setPayments(loadPayments())
          }}
        />
      )}
      {closingShift && <ShiftClose restaurant={name} onClose={() => setClosingShift(false)} />}
    </div>
  )
}
