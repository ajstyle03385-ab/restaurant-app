import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Copy,
  Download,
  ImagePlus,
  Megaphone,
  MessageCircle,
  Pencil,
  Plus,
  Rocket,
  Send,
  Share2,
  Trash2,
  UserX,
  X,
} from 'lucide-react'
import { buildWhatsAppUrl, dataKey, dataSchema, localDate, type AdminData, type Entry } from './model'
import { prepareMenuPhoto } from './menu-photo'
import { OFFER_AUDIENCES, OFFER_TEMPLATES, offerRecipients, personalizeOffer, sentIdsOf } from './offer-utils'
import './Offers.css'

type Draft = { id?: string; name: string; message: string; photo: string; validUntil: string; audience: string }

type WhatsAppStatus = { mode: 'demo' | 'live'; displayNumber: string | null; photoTemplate: boolean; textTemplate: boolean }
type BulkState = {
  running: boolean
  total: number
  done: number
  sent: number
  failures: { name: string; error: string }[]
  mode?: 'demo' | 'live'
  fatal?: string
}

/** Customers sent per request, so the progress bar moves and a long list never times out. */
const BATCH_SIZE = 20

async function requestJson<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/auth/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error((data as { error?: string }).error || 'WhatsApp service unavailable.')
  return data as T
}

const emptyDraft = (): Draft => ({ name: '', message: '', photo: '', validUntil: '', audience: 'All members' })

function formatDay(day: string) {
  if (!day) return ''
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
}

async function photoBlob(dataUrl: string, type: 'image/png' | 'image/jpeg') {
  const image = new Image()
  image.src = dataUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')!.drawImage(image, 0, 0)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Photo unavailable'))), type, 0.9)
  )
}

/**
 * Offers & WhatsApp broadcast: managers/owners write an offer (text + optional photo) and send it to
 * members who gave a WhatsApp number. Messages open in WhatsApp one customer at a time (wa.me links).
 */
export default function Offers({
  data,
  onSave,
  actorName = 'Manager',
}: {
  data: AdminData
  onSave: (next: AdminData, message: string) => void
  actorName?: string
}) {
  const offers = (data.records.offers || []).filter(o => !o.archived)
  const customers = data.records.customers || []
  const today = localDate(new Date().toISOString())
  const [selectedId, setSelectedId] = useState<string>('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [photoError, setPhotoError] = useState('')
  const [hint, setHint] = useState('')
  const [waStatus, setWaStatus] = useState<WhatsAppStatus | null>(null)
  const [bulk, setBulk] = useState<BulkState | null>(null)
  const selected = offers.find(o => o.id === selectedId) || null

  useEffect(() => {
    let alive = true
    requestJson<WhatsAppStatus>('whatsapp/status')
      .then(status => {
        if (alive) setWaStatus(status)
      })
      .catch(() => {
        if (alive) setWaStatus(null)
      })
    return () => {
      alive = false
    }
  }, [])

  /** Latest saved workspace, so a long send never overwrites changes made meanwhile on other stations. */
  function latestData(): AdminData {
    try {
      const raw = localStorage.getItem(dataKey)
      return raw ? dataSchema.parse(JSON.parse(raw)) : data
    } catch {
      return data
    }
  }

  async function sendToAll(offer: Entry, list: Entry[]) {
    if (!list.length || bulk?.running) return
    const demo = waStatus?.mode !== 'live'
    const ok = window.confirm(
      `Send "${offer.values.name}" to ${list.length} customer(s) on WhatsApp?` +
        (demo ? '\n\nDEMO MODE: this is a simulation. No real WhatsApp messages will be sent.' : '')
    )
    if (!ok) return
    const validLabel = formatDay(offer.values.validUntil)
    const sentNow: string[] = []
    const failures: BulkState['failures'] = []
    let mode: 'demo' | 'live' | undefined
    let fatal: string | undefined
    setBulk({ running: true, total: list.length, done: 0, sent: 0, failures: [] })
    for (let i = 0; i < list.length; i += BATCH_SIZE) {
      const chunk = list.slice(i, i + BATCH_SIZE)
      try {
        const result = await requestJson<{
          mode: 'demo' | 'live'
          results: { id: string; status: string; error?: string }[]
        }>('whatsapp/broadcast', {
          offerId: offer.id,
          title: offer.values.name,
          ...(offer.values.photo ? { photo: offer.values.photo } : {}),
          recipients: chunk.map(c => ({
            id: c.id,
            name: c.values.name,
            phone: c.values.phone,
            text: personalizeOffer(offer.values, c, data.settings.name, validLabel, false),
          })),
        })
        mode = result.mode
        for (const r of result.results) {
          if (r.status === 'sent') sentNow.push(r.id)
          else failures.push({ name: chunk.find(c => c.id === r.id)?.values.name || r.id, error: r.error || 'Failed' })
        }
      } catch (e) {
        fatal = e instanceof Error ? e.message : 'Sending stopped.'
        break
      } finally {
        setBulk({
          running: true,
          total: list.length,
          done: Math.min(i + BATCH_SIZE, list.length),
          sent: sentNow.length,
          failures: [...failures],
          mode,
        })
      }
    }
    setBulk({ running: false, total: list.length, done: list.length, sent: sentNow.length, failures, mode, fatal })
    if (!sentNow.length) return
    const latest = latestData()
    const allOffers = latest.records.offers || []
    const merged = sentIdsOf(allOffers.find(o => o.id === offer.id))
    sentNow.forEach(id => merged.add(id))
    onSave(
      {
        ...latest,
        records: {
          ...latest.records,
          offers: allOffers.map(o =>
            o.id === offer.id
              ? {
                  ...o,
                  values: {
                    ...o.values,
                    sentIds: [...merged].join(','),
                    lastSentAt: new Date().toISOString(),
                    lastBroadcast: `${sentNow.length} sent · ${failures.length} failed${mode === 'demo' ? ' · demo' : ''}`,
                  },
                }
              : o
          ),
        },
      },
      `${mode === 'demo' ? '[DEMO] ' : ''}Offer sent to ${sentNow.length} customer(s)${
        failures.length ? `, ${failures.length} failed` : ''
      }.`
    )
  }

  function saveOffers(nextOffers: Entry[], message: string, nextCustomers?: Entry[]) {
    onSave(
      {
        ...data,
        records: { ...data.records, offers: nextOffers, ...(nextCustomers ? { customers: nextCustomers } : {}) },
      },
      message
    )
  }

  function submitDraft(event: React.FormEvent) {
    event.preventDefault()
    if (!draft) return
    if (!draft.name.trim() || !draft.message.trim()) {
      setPhotoError('Offer title and message are required.')
      return
    }
    const all = data.records.offers || []
    if (draft.id) {
      saveOffers(
        all.map(o =>
          o.id === draft.id
            ? {
                ...o,
                values: {
                  ...o.values,
                  name: draft.name.trim(),
                  message: draft.message.trim(),
                  photo: draft.photo,
                  validUntil: draft.validUntil,
                  audience: draft.audience,
                },
              }
            : o
        ),
        `Offer "${draft.name.trim()}" updated.`
      )
      setSelectedId(draft.id)
    } else {
      const id = 'offer-' + Date.now()
      const entry: Entry = {
        id,
        archived: false,
        values: {
          name: draft.name.trim(),
          message: draft.message.trim(),
          photo: draft.photo,
          validUntil: draft.validUntil,
          audience: draft.audience,
          createdBy: actorName,
          createdAt: new Date().toISOString(),
          sentIds: '',
        },
      }
      saveOffers([entry, ...all], `Offer "${entry.values.name}" created. Now send it to your customers.`)
      setSelectedId(id)
    }
    setDraft(null)
    setPhotoError('')
  }

  async function choosePhoto(file?: File) {
    if (!file || !draft) return
    try {
      const photo = await prepareMenuPhoto(file)
      setDraft(d => (d ? { ...d, photo } : d))
      setPhotoError('')
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : 'Photo could not be added.')
    }
  }

  function removeOffer(offer: Entry) {
    if (!window.confirm(`Delete offer "${offer.values.name}"?`)) return
    saveOffers(
      (data.records.offers || []).map(o => (o.id === offer.id ? { ...o, archived: true } : o)),
      'Offer removed.'
    )
    setSelectedId('')
  }

  function markSent(offer: Entry, customerId: string) {
    const sent = sentIdsOf(offer)
    sent.add(customerId)
    saveOffers(
      (data.records.offers || []).map(o =>
        o.id === offer.id
          ? { ...o, values: { ...o.values, sentIds: [...sent].join(','), lastSentAt: new Date().toISOString() } }
          : o
      ),
      'Marked as sent.'
    )
  }

  async function sendTo(offer: Entry, customer: Entry) {
    const text = personalizeOffer(offer.values, customer, data.settings.name, formatDay(offer.values.validUntil))
    // Copy the photo before WhatsApp takes focus, so it can be pasted straight into the chat.
    const copied = offer.values.photo ? await copyPhoto(offer, true) : false
    window.open(buildWhatsAppUrl(customer.values.phone, text), '_blank', 'noopener')
    markSent(offer, customer.id)
    if (offer.values.photo) {
      setHint(
        copied
          ? 'WhatsApp opened with the message. The photo is copied — press Ctrl+V in the chat to add it, then Send.'
          : 'WhatsApp opened with the message. Attach the photo using "Download photo", then Send.'
      )
    }
  }

  function optOut(customer: Entry) {
    saveOffers(
      data.records.offers || [],
      `${customer.values.name} will not receive offers anymore.`,
      customers.map(c => (c.id === customer.id ? { ...c, values: { ...c.values, offers: 'No' } } : c))
    )
  }

  async function copyPhoto(offer: Entry, quiet = false) {
    try {
      const blob = await photoBlob(offer.values.photo, 'image/png')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      if (!quiet) setHint('Photo copied. In the WhatsApp chat press Ctrl+V to paste it.')
      return true
    } catch {
      if (!quiet) setHint('This browser cannot copy photos. Use "Download photo" and attach it in WhatsApp.')
      return false
    }
  }

  async function shareWithPhoto(offer: Entry) {
    try {
      const blob = await photoBlob(offer.values.photo, 'image/jpeg')
      const file = new File([blob], 'offer.jpg', { type: 'image/jpeg' })
      const text = personalizeOffer(offer.values, null, data.settings.name, formatDay(offer.values.validUntil))
      if (!navigator.canShare?.({ files: [file] })) throw new Error('unsupported')
      await navigator.share({ files: [file], text, title: offer.values.name })
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        setHint('Sharing a photo works on phones/tablets. On a computer use "Copy photo" instead.')
      }
    }
  }

  // ---------- Editor ----------
  if (draft) {
    const preview = personalizeOffer(draft, customers[0] || null, data.settings.name, formatDay(draft.validUntil))
    const reach = offerRecipients(customers, draft.audience).length
    return (
      <section className="offers-page">
        <div className="offers-head">
          <div>
            <p className="offers-eyebrow">Offers & WhatsApp</p>
            <h1>{draft.id ? 'Edit offer' : 'Create a new offer'}</h1>
          </div>
          <button type="button" className="offers-btn ghost" onClick={() => setDraft(null)}>
            <X size={15} /> Cancel
          </button>
        </div>
        <div className="offers-editor">
          <form onSubmit={submitDraft} className="offers-form">
            <div className="offers-templates">
              <span>Quick start:</span>
              {OFFER_TEMPLATES.map(t => (
                <button
                  type="button"
                  key={t.label}
                  onClick={() => setDraft(d => (d ? { ...d, name: t.title, message: t.message } : d))}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <label>
              Offer title
              <input
                required
                maxLength={80}
                placeholder="e.g. New Year Special – 20% OFF"
                value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Message for customers
              <textarea
                required
                rows={7}
                maxLength={900}
                placeholder="Write the offer… Use {name} for the customer's name"
                value={draft.message}
                onChange={e => setDraft({ ...draft, message: e.target.value })}
              />
              <small>
                Use <code>{'{name}'}</code>, <code>{'{memberId}'}</code> and <code>{'{restaurant}'}</code> — they are
                filled in for every customer.
              </small>
            </label>
            <div className="offers-row">
              <label>
                Valid till (optional)
                <input
                  type="date"
                  min={today}
                  value={draft.validUntil}
                  onChange={e => setDraft({ ...draft, validUntil: e.target.value })}
                />
              </label>
              <label>
                Send to
                <select value={draft.audience} onChange={e => setDraft({ ...draft, audience: e.target.value })}>
                  {OFFER_AUDIENCES.map(a => (
                    <option key={a} value={a}>
                      {a === 'All members' ? 'All members' : `${a} members only`}
                    </option>
                  ))}
                </select>
                <small>{reach} customer(s) with a WhatsApp number</small>
              </label>
            </div>
            <div className="offers-photo-field">
              <span>Offer photo (optional)</span>
              {draft.photo ? (
                <div className="offers-photo-preview">
                  <img src={draft.photo} alt="Offer" />
                  <button type="button" className="offers-btn ghost" onClick={() => setDraft({ ...draft, photo: '' })}>
                    <Trash2 size={14} /> Remove photo
                  </button>
                </div>
              ) : (
                <label className="offers-photo-drop">
                  <ImagePlus size={22} />
                  <b>Add a photo / poster</b>
                  <small>JPG, PNG or WebP · up to 5 MB</small>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={e => void choosePhoto(e.target.files?.[0])}
                  />
                </label>
              )}
            </div>
            {photoError && (
              <p className="offers-error" role="alert">
                {photoError}
              </p>
            )}
            <button type="submit" className="offers-btn primary">
              <CheckCircle2 size={16} /> {draft.id ? 'Save changes' : 'Save offer'}
            </button>
          </form>

          <aside className="offers-preview">
            <p className="offers-eyebrow">WhatsApp preview</p>
            <div className="wa-phone">
              <div className="wa-bubble">
                {draft.photo && <img src={draft.photo} alt="" />}
                <p>{preview}</p>
                <span>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
            </div>
            <small>Preview uses the first customer's details.</small>
          </aside>
        </div>
      </section>
    )
  }

  // ---------- List + send ----------
  const recipients = selected ? offerRecipients(customers, selected.values.audience) : []
  const sent = sentIdsOf(selected || undefined)
  const remaining = recipients.filter(c => !sent.has(c.id))
  const optedOut = customers.filter(c => !c.archived && c.values.offers === 'No').length
  const noPhone = customers.filter(c => !c.archived && (c.values.phone || '').replace(/\D/g, '').length < 10).length

  return (
    <section className="offers-page">
      <div className="offers-head">
        <div>
          <p className="offers-eyebrow">Offers & WhatsApp</p>
          <h1>Send offers to your customers</h1>
          <p className="offers-sub">
            Write an offer once, add a photo, and send it on WhatsApp to every member who gave their number.
          </p>
        </div>
        <button type="button" className="offers-btn primary" onClick={() => setDraft(emptyDraft())}>
          <Plus size={16} /> New offer
        </button>
      </div>

      {hint && (
        <div className="offers-hint" role="status">
          <span>{hint}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setHint('')}>
            ×
          </button>
        </div>
      )}

      <div className="offers-layout">
        <div className="offers-list">
          {!offers.length && (
            <div className="offers-empty">
              <Megaphone size={30} />
              <h3>No offers yet</h3>
              <p>Create your first offer — e.g. a New Year discount or a weekend deal.</p>
              <button type="button" className="offers-btn primary" onClick={() => setDraft(emptyDraft())}>
                <Plus size={15} /> Create offer
              </button>
            </div>
          )}
          {offers.map(o => {
            const total = offerRecipients(customers, o.values.audience).length
            const done = sentIdsOf(o).size
            const expired = Boolean(o.values.validUntil && o.values.validUntil < today)
            return (
              <button
                type="button"
                key={o.id}
                className={'offer-card' + (o.id === selectedId ? ' active' : '')}
                onClick={() => setSelectedId(o.id)}
              >
                {o.values.photo ? <img src={o.values.photo} alt="" /> : <span className="offer-card-icon"><Megaphone size={18} /></span>}
                <span className="offer-card-body">
                  <b>{o.values.name}</b>
                  <small>
                    {o.values.audience || 'All members'}
                    {o.values.validUntil ? ` · till ${formatDay(o.values.validUntil)}` : ''}
                  </small>
                  <span className={'offer-tag' + (expired ? ' expired' : '')}>
                    {expired ? 'Expired' : `Sent ${Math.min(done, total)}/${total}`}
                  </span>
                </span>
              </button>
            )
          })}
        </div>

        <div className="offers-detail">
          {!selected ? (
            <div className="offers-empty">
              <MessageCircle size={30} />
              <h3>Select an offer to send it</h3>
              <p>
                {customers.filter(c => !c.archived).length} customers in your list · {optedOut} opted out · {noPhone}{' '}
                without a valid WhatsApp number.
              </p>
            </div>
          ) : (
            <>
              <div className="offer-detail-head">
                {selected.values.photo && <img src={selected.values.photo} alt="Offer" />}
                <div>
                  <h2>{selected.values.name}</h2>
                  <p className="offer-message">{selected.values.message}</p>
                  <small>
                    Created by {selected.values.createdBy || '—'}
                    {selected.values.validUntil ? ` · Valid till ${formatDay(selected.values.validUntil)}` : ''}
                  </small>
                </div>
                <div className="offer-detail-actions">
                  <button
                    type="button"
                    className="offers-btn ghost"
                    onClick={() =>
                      setDraft({
                        id: selected.id,
                        name: selected.values.name,
                        message: selected.values.message,
                        photo: selected.values.photo || '',
                        validUntil: selected.values.validUntil || '',
                        audience: selected.values.audience || 'All members',
                      })
                    }
                  >
                    <Pencil size={14} /> Edit
                  </button>
                  <button type="button" className="offers-btn ghost danger" onClick={() => removeOffer(selected)}>
                    <Trash2 size={14} /> Delete
                  </button>
                </div>
              </div>

              {selected.values.photo && (
                <div className="offer-photo-tools">
                  <span>Photo:</span>
                  <button type="button" className="offers-btn ghost" onClick={() => void copyPhoto(selected)}>
                    <Copy size={14} /> Copy photo
                  </button>
                  <a className="offers-btn ghost" href={selected.values.photo} download={`${selected.values.name}.jpg`}>
                    <Download size={14} /> Download photo
                  </a>
                  <button type="button" className="offers-btn ghost" onClick={() => void shareWithPhoto(selected)}>
                    <Share2 size={14} /> Share photo + text (phone)
                  </button>
                </div>
              )}

              <div className={'wa-mode-banner ' + (waStatus?.mode === 'live' ? 'live' : 'demo')}>
                {waStatus?.mode === 'live' ? (
                  <>
                    <b>WhatsApp Business connected{waStatus.displayNumber ? ` · ${waStatus.displayNumber}` : ''}</b>
                    <span>
                      “Send to all” sends real WhatsApp messages{waStatus.photoTemplate ? ' with the photo' : ''}.
                    </span>
                  </>
                ) : (
                  <>
                    <b>
                      {waStatus?.displayNumber
                        ? `Sending by hand from ${waStatus.displayNumber}`
                        : 'Restaurant WhatsApp number not added yet'}
                    </b>
                    <span>
                      {waStatus?.displayNumber
                        ? 'Keep that WhatsApp signed in on this device and use the WhatsApp button next to each customer. '
                        : 'Add it in Admin → Settings & Backup → Restaurant WhatsApp number. '}
                      “Send to all” is only a rehearsal (no real messages) until WhatsApp Business is connected there; then the
                      same button sends real messages with the photo.
                    </span>
                  </>
                )}
              </div>

              <div className="offer-bulk-bar">
                <button
                  type="button"
                  className="offers-btn whatsapp big"
                  disabled={!remaining.length || Boolean(bulk?.running)}
                  onClick={() => void sendToAll(selected, remaining)}
                >
                  <Rocket size={16} />
                  {bulk?.running
                    ? `Sending… ${bulk.done}/${bulk.total}`
                    : remaining.length
                    ? `Send to all ${remaining.length} customers (1 click)`
                    : 'Everyone has received this offer ✓'}
                </button>
                {bulk && (
                  <div className="offer-bulk-status" role="status" aria-live="polite">
                    <div className="offer-progress wide">
                      <i style={{ width: `${bulk.total ? (bulk.done / bulk.total) * 100 : 0}%` }} />
                    </div>
                    <span>
                      {bulk.running ? 'Sending' : 'Finished'}
                      {bulk.mode === 'demo' ? ' (demo, nothing really sent)' : ''}: <b>{bulk.sent} sent</b>
                      {bulk.failures.length ? ` · ${bulk.failures.length} failed` : ''}
                    </span>
                    {bulk.fatal && <p className="offers-error">{bulk.fatal}</p>}
                    {!bulk.running && bulk.failures.length > 0 && (
                      <ul className="offer-bulk-failures">
                        {bulk.failures.slice(0, 8).map((f, i) => (
                          <li key={i}>
                            {f.name}: {f.error}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="offer-send-bar">
                <div>
                  <b>
                    {recipients.length - remaining.length} of {recipients.length} sent
                  </b>
                  <div className="offer-progress">
                    <i style={{ width: `${recipients.length ? ((recipients.length - remaining.length) / recipients.length) * 100 : 0}%` }} />
                  </div>
                </div>
                <button
                  type="button"
                  className="offers-btn whatsapp"
                  disabled={!remaining.length}
                  onClick={() => remaining[0] && void sendTo(selected, remaining[0])}
                >
                  <Send size={15} />
                  {remaining.length ? `Send to next: ${remaining[0].values.name.replace(/\s*\([^)]*\)\s*$/, '')}` : 'All sent ✓'}
                </button>
              </div>

              <ul className="offer-recipients">
                {!recipients.length && (
                  <li className="offers-empty-row">
                    No customers with a WhatsApp number in this group yet. Members added from the Waiter or Cashier
                    “New Member” form appear here.
                  </li>
                )}
                {recipients.map(c => {
                  const isSent = sent.has(c.id)
                  return (
                    <li key={c.id} className={isSent ? 'sent' : ''}>
                      <div>
                        <b>{c.values.name}</b>
                        <small>
                          {c.values.phone} · {c.values.tier || 'Regular'}
                          {c.values.memberId ? ` · ${c.values.memberId}` : ''}
                        </small>
                      </div>
                      <div className="offer-recipient-actions">
                        {isSent && (
                          <span className="offer-sent-tag">
                            <CheckCircle2 size={13} /> Sent
                          </span>
                        )}
                        <button type="button" className="offers-btn whatsapp small" onClick={() => void sendTo(selected, c)}>
                          <MessageCircle size={14} /> {isSent ? 'Send again' : 'WhatsApp'}
                        </button>
                        <button
                          type="button"
                          className="offers-btn ghost small"
                          title="Customer does not want offers (e.g. replied STOP)"
                          onClick={() => optOut(c)}
                        >
                          <UserX size={13} /> Opt out
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
              <p className="offers-footnote">
                “Send to all” uses the WhatsApp Business API (simulation until your number is connected). The single
                “WhatsApp” buttons open one chat with the message ready for manual sending; there the photo is copied
                for you to paste (Ctrl+V).
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
