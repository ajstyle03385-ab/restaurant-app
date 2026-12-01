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
  dataSchema,
  isCustomerBirthdayToday,
  tierDiscountPercent,
  nextMemberId,
  buildWhatsAppUrl,
  type AdminData,
  type Entry,
  type Order,
} from './admin/model'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Plus,
  ReceiptText,
  ArrowUpRight,
  Search,
  ShoppingBag,
  Bell,
  CheckCheck,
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
import { brandsOf, brandsOnOrder } from './admin/brands'
import BrandChip from './admin/BrandChip'
import { formatBookingTime, normalizeTableName } from './admin/bookings'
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
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('All')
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
  const autoBirthdayChecked = useRef(false)

  // Reception: Book a Table state
  const [showBookingForm, setShowBookingForm] = useState(false)
  const [bookingFilter, setBookingFilter] = useState<'All' | 'Booked' | 'Arrived' | 'Cancelled'>('All')
  const [newBooking, setNewBooking] = useState(() => ({
    memberId: '',
    name: '',
    phone: '',
    date: localDate(new Date().toISOString()),
    time: '19:30',
    guests: '4',
    table: '01',
    notes: '',
  }))

  // The cashier reopens and refunds bills of the last weeks, so this screen asks for 35 days of orders
  // and payments. It is declared before the loading effect so the first request already asks for them.
  useEffect(() => {
    setHistoryDays(35)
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
  const messageLogs = (adminData.records.messages || []).filter(item => !item.archived)
  const birthdayCustomersToday = customers.filter(c => isCustomerBirthdayToday(c.values.birthday))

  function saveWorkspaceData(next: AdminData) {
    try {
      const validated = dataSchema.parse(next)
      localStorage.setItem(dataKey, JSON.stringify(validated))
      setAdminData(validated)
      void syncWorkspaceToServer(validated)
      return true
    } catch {
      setError('Could not save reception record.')
      return false
    }
  }

  // AUTO BIRTHDAY WISH (No "Allow" prompt needed — sends automatically for today's birthdays!)
  useEffect(() => {
    if (autoBirthdayChecked.current || !birthdayCustomersToday.length) return
    const todayStr = localDate(new Date().toISOString())
    const existingMsgs = adminData.records.messages || []
    const unsentBdays = birthdayCustomersToday.filter(c => {
      const memId = c.values.memberId || c.id
      return !existingMsgs.some(
        m =>
          m.values.memberId === memId &&
          m.values.type?.toLowerCase().includes('birthday') &&
          m.values.sentAt &&
          localDate(m.values.sentAt) === todayStr
      )
    })
    autoBirthdayChecked.current = true
    if (!unsentBdays.length) return

    const newBdayMsgs: Entry[] = unsentBdays.map((c, idx) => {
      const memId = c.values.memberId || c.id
      const text = `🎂 Happy Birthday ${c.values.name} (${memId})! Wishing you a wonderful celebration from ${adminData.settings.name}! Visit us today for your special Birthday treat.`
      return {
        id: 'msg-autobday-' + Date.now() + '-' + idx,
        archived: false,
        values: {
          memberId: memId,
          customerName: c.values.name,
          phone: c.values.phone || '',
          type: 'Auto Birthday Wish',
          discount: 'Birthday',
          text,
          sentAt: new Date().toISOString(),
          sentBy: 'Auto Birthday System (Reception)',
        },
      }
    })
    saveWorkspaceData({
      ...adminData,
      records: {
        ...adminData.records,
        messages: [...newBdayMsgs, ...existingMsgs],
      },
    })
  }, [birthdayCustomersToday, adminData])

  /** Step 2 of the member form: the customer typed their details, the cashier picked the tier. */
  function registerNewMember(newMember: NewMemberValues): boolean {
    if (!newMember.name.trim() || !newMember.phone.trim()) {
      setError('Customer Name and Phone / WhatsApp number are required.')
      return false
    }
    const assignedId = nextMemberId(customers)
    const entry: Entry = {
      id: 'cust-' + Date.now(),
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
        id: 'msg-' + Date.now(),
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
        id: 'msg-bday-' + Date.now(),
        archived: false,
        values: {
          memberId: assignedId,
          customerName: entry.values.name,
          phone: entry.values.phone,
          type: 'Auto Birthday Wish',
          discount: 'Birthday',
          text: bdayText,
          sentAt: new Date().toISOString(),
          sentBy: 'Auto Birthday System',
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
      id: 'msg-disc-' + Date.now(),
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
    setNotice(`✅ Allowed! ${discountPct}% Discount approved & notification sent to ${custName} (${memberId}).`)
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
      id: 'res-' + Date.now(),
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
        id: 'msg-book-' + Date.now(),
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
        table: tables[0]?.values.name || '01',
        notes: '',
      })
      setNotice(
        `📅 Table ${bookingEntry.values.table} booked for ${bookingEntry.values.name} (${bookingEntry.values.guests} guests at ${bookingEntry.values.time})!`
      )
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

  const filteredReservations = reservations.filter(r =>
    bookingFilter === 'All' ? true : r.values.status === bookingFilter
  )

  const visible = [...orders]
    .filter(order => {
      const matchesFilter =
        filter === 'All'
          ? true
          : filter === 'Bill Requested'
          ? Boolean(order.billRequested && !paidOrderIds.has(order.id))
          : filter === 'Unpaid Ready/Served'
          ? billable(order) && !paidOrderIds.has(order.id)
          : filter === 'Paid'
          ? paidOrderIds.has(order.id)
          : order.status === filter
      const matchesQuery = (
        order.id +
        ' ' +
        order.table +
        ' ' +
        (order.waiterName || '') +
        ' ' +
        (order.customerName || '') +
        ' ' +
        (order.customerId || '') +
        ' ' +
        order.lines.map(line => line.name).join(' ')
      )
        .toLowerCase()
        .includes(query.toLowerCase())
      return matchesFilter && matchesQuery
    })
    .sort((a, b) => {
      if (Boolean(b.billRequested && !paidOrderIds.has(b.id)) !== Boolean(a.billRequested && !paidOrderIds.has(a.id))) {
        return b.billRequested ? 1 : -1
      }
      return Date.parse(b.created) - Date.parse(a.created)
    })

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
          <Link className="cashier-new" to="/pos">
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
                : 'Lookup Member IDs & past orders. Birthday wishes send automatically (No Allow); Discounts ask for Allow.'}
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
            <Link to="/pos" className="cashier-btn-solid">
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
          <div onClick={() => setTab('billing')}>
            <ShoppingBag size={20} />
            <span>
              Orders today
              <strong>{todaysOrders.length}</strong>
              <small>{active.length} currently in kitchen/ready</small>
            </span>
          </div>
          <div onClick={() => setTab('billing')}>
            <Bell size={20} />
            <span>
              Ready for Billing
              <strong>{readyUnpaidOrders.length}</strong>
              <small>{billRequestedOrders.length} with urgent bill request</small>
            </span>
          </div>
          <div onClick={() => setTab('bookings')}>
            <Calendar size={20} />
            <span>
              Table Bookings (Book a Table)
              <strong>{reservations.length}</strong>
              <small>{activeBookingsCount} upcoming · Tap to manage</small>
            </span>
          </div>
          <div onClick={() => setTab('members')}>
            <Award size={20} />
            <span>
              Registered Members & Wishes
              <strong>{customers.length}</strong>
              <small>{birthdayCustomersToday.length} 🎂 Birthdays today (Auto-Wish)</small>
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
                    <select
                      value={newBooking.table}
                      onChange={e => setNewBooking({ ...newBooking, table: e.target.value })}
                    >
                      {tables.map(t => {
                        const times = bookedTimesFor(t.values.name, newBooking.date)
                        return (
                          <option key={t.id} value={t.values.name}>
                            Table {t.values.name} ({t.values.area} · {t.values.seats} seats)
                            {times.length ? ` · Booked ${times.map(formatBookingTime).join(', ')}` : ''}
                          </option>
                        )
                      })}
                    </select>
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
                {(['All', 'Booked', 'Arrived', 'Cancelled'] as const).map(st => (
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
                        <small>
                          <Phone size={11} /> {res.values.phone || 'No phone'}
                        </small>
                      </td>
                      <td>
                        <strong>Table {res.values.table}</strong>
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
                              : 'preparing')
                          }
                        >
                          {res.values.status}
                        </span>
                      </td>
                      <td>
                        <div className="cashier-row-actions">
                          {res.values.status !== 'Arrived' && (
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
                                `📅 Reminder from ${name}: Your booking for Table ${res.values.table} (${res.values.guests} guests) on ${res.values.date} at ${res.values.time} is confirmed!`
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
                      Birthday Today! (Auto Birthday Wish Sent ✓)
                    </strong>
                    <p>
                      Birthday Wishes go <b>100% automatically (No Allow required)</b>. Click WhatsApp below to open the
                      message directly for <b>03098130583</b>, or click <b>Apply 20% Discount (Ask Allow)</b>!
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
                          <em className="cashier-wish-sent">✓ Wish Auto-Sent</em>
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
                {matchingCustomers.map(c => {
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
                            <Cake size={13} /> ✓ Birthday Wish Auto-Sent (No Allow)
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
                    <p>Auto Birthday Wishes (No Allow) & Approved Discounts</p>
                  </div>
                  <span>{messageLogs.length} sent</span>
                </div>
                <div className="crm-outbox-list">
                  {messageLogs.map(msg => (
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
                          {new Date(msg.values.sentAt || Date.now()).toLocaleTimeString('en-US', {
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

        {/* TAB 1: LIVE COUNTER & TABLE BILLING QUEUE */}
        {tab === 'billing' && (
          <section className="cashier-orders">
            <div className="cashier-orders-heading">
              <div>
                <h2>Live Counter & Table Billing Queue</h2>
                <p>Track Waiter, Kitchen status, Customer Member IDs, Served timestamps, and settle bills.</p>
              </div>
              <span>{visible.length} orders</span>
            </div>
            <div className="cashier-filters">
              <label>
                <Search size={17} />
                <input
                  aria-label="Search counter orders"
                  placeholder="Search order #, table, member ID, waiter or dish…"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
              </label>
              <select aria-label="Filter counter orders" value={filter} onChange={e => setFilter(e.target.value)}>
                {[
                  'All',
                  'Bill Requested',
                  'Unpaid Ready/Served',
                  'Ready',
                  'Completed',
                  'Preparing',
                  'New',
                  'Paid',
                ].map(status => (
                  <option key={status}>{status}</option>
                ))}
              </select>
            </div>
            <div className="cashier-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Order & Time</th>
                    <th>Table / Member / Waiter</th>
                    <th>Items & Notes</th>
                    <th>Kitchen & Service Stage</th>
                    <th className="cashier-money">Order Value</th>
                    <th>Payment / Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(order => {
                    const paidRecord = payments.find(p => p.orderId === order.id)
                    const isPaid = Boolean(paidRecord)
                    // Restaurants sharing the place: whose dishes are on this order (none for a single restaurant,
                    // and none on a bill paid before the restaurants were set up: its money belongs to neither).
                    const orderBrands = paidRecord && !paidRecord.brands?.length ? [] : brandsOnOrder(brandsOf(adminData.settings), order.lines)
                    return (
                      <tr
                        key={order.id}
                        className={order.billRequested && !isPaid ? 'cashier-row-bill-requested' : ''}
                      >
                        <td>
                          <strong>#{order.id.slice(0, 6).toUpperCase()}</strong>
                          <small>
                            {order.id.startsWith('demo') ? 'DEMO · ' : ''}
                            {new Date(order.created).toLocaleTimeString('en-US', {
                              timeZone: restaurantTimeZone(),
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </small>
                          {order.priority && order.priority !== 'Normal' && (
                            <span className={'cashier-prio prio-' + order.priority.toLowerCase()}>
                              {order.priority}
                            </span>
                          )}
                        </td>
                        <td>
                          <strong>{order.mode === 'Dine-in' ? 'Table ' + order.table : 'Takeaway'}</strong>
                          {order.customerName && (
                            <small className="cashier-member-meta">
                              👑 {order.customerName} ({order.customerId || order.membershipTier})
                            </small>
                          )}
                          <small className="cashier-waiter-meta">
                            <UserCheck size={11} /> {order.waiterName || 'POS / Counter'}
                            {order.guests ? ` · ${order.guests} guests` : ''}
                          </small>
                        </td>
                        <td>
                          <div className="cashier-items-cell">
                            {order.lines.map(line => line.qty + ' × ' + line.name).join(', ')}
                          </div>
                          {orderBrands.length > 0 && (
                            <div className="cashier-brand-chips" aria-label={orderBrands.length > 1 ? 'Bill shared by these restaurants' : 'Restaurant'}>
                              {orderBrands.map(brand => (
                                <BrandChip key={brand.id} brand={brand} logo />
                              ))}
                            </div>
                          )}
                          {order.note && <small className="cashier-note-tag">Note: {order.note}</small>}
                        </td>
                        <td>
                          <span className={'cashier-status ' + order.status.toLowerCase()}>
                            {order.status === 'Completed' ? 'Served at Table' : order.status}
                          </span>
                          {order.billRequested && !isPaid && (
                            <span className="cashier-bill-req-pill">🔔 Bill Requested</span>
                          )}
                          {order.status !== 'Completed' && orderTickets(order).filter(t => t.lines.length > 0).length > 1 && (
                            <div className="station-progress" aria-label="Kitchen stations">
                              {orderTickets(order)
                                .filter(t => t.lines.length > 0)
                                .map(t => (
                                  <span key={t.id} className={'station-chip s-' + t.status.toLowerCase()}>
                                    {t.name} · {ticketWord(t)}
                                  </span>
                                ))}
                            </div>
                          )}
                          {order.readyAt && (
                            <small>
                              Ready:{' '}
                              {new Date(order.readyAt).toLocaleTimeString('en-US', {
                                timeZone: restaurantTimeZone(),
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </small>
                          )}
                          {order.servedAt && (
                            <small>
                              Served:{' '}
                              {new Date(order.servedAt).toLocaleTimeString('en-US', {
                                timeZone: restaurantTimeZone(),
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </small>
                          )}
                        </td>
                        <td className="cashier-money">
                          <strong>{money(order.total)}</strong>
                          {order.membershipDiscount ? (
                            <small className="cashier-eligible">
                              Eligible: {order.membershipDiscount}% Off (Ask Allow)
                            </small>
                          ) : null}
                          {paidRecord && paidRecord.amountCents !== Math.round(order.total * 100) && (
                            <small>Billed: {money(paidRecord.amountCents / 100)}</small>
                          )}
                        </td>
                        <td>
                          <span className={isPaid ? 'cashier-paid-pill' : 'cashier-unpaid'}>
                            {isPaid ? `Paid · ${paidRecord?.method}` : 'Unpaid'}
                          </span>
                          {paidRecord && refundedCents(paidRecord.id) > 0 && (
                            <span className="cashier-refunded-pill">Refunded −{money(refundedCents(paidRecord.id) / 100)}</span>
                          )}
                          <div className="cashier-row-actions">
                            <button
                              className="counter-bill-button"
                              disabled={!!error}
                              onClick={() => setBill(order)}
                            >
                              {isPaid ? 'View / print receipt' : 'Pay / print bill'}
                            </button>
                            {order.status === 'Ready' && (
                              <button
                                type="button"
                                className="counter-serve-button"
                                onClick={() => void markCounterServed(order)}
                                title="Mark order as handed over / served"
                              >
                                <CheckCheck size={13} /> Mark Served
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {!visible.length && (
                <div className="module-empty">
                  <ShoppingBag size={30} />
                  <h3>No matching orders</h3>
                  <Link to="/pos">Create a new order →</Link>
                </div>
              )}
            </div>
          </section>
        )}

        <footer className="cashier-footer">
          <span>Reception, Table Booking & Cashier · {name}</span>
          <span>Updates live across waiter, kitchen, cashier and manager</span>
        </footer>
      </main>
      {bill && (
        <Billing
          order={bill}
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
