import { useState } from 'react'
import { ArrowLeft, ArrowRight, UserCheck } from 'lucide-react'
import { tierDiscountPercent } from './model'
import { MEMBER_TIERS, type MemberTier, type NewMemberValues } from './members'

const TIER_LABEL: Record<MemberTier, string> = {
  Regular: 'Regular Guest',
  Silver: 'Silver Member',
  Gold: 'Gold Member',
  'VIP Platinum': 'VIP Platinum',
}

/**
 * New member registration in two steps:
 * 1. the customer types their own details on the tablet,
 * 2. staff take the tablet back, pick the membership the customer wants and save.
 * The membership and the Member ID are never shown on the customer's step.
 */
export default function MemberForm({
  nextId,
  staff,
  compact = false,
  saveNote = '',
  onSave,
}: {
  /** Member ID the new customer will get, e.g. MEM-1004. */
  nextId: string
  /** Who finishes step 2: "Waiter" or "Cashier". */
  staff: string
  compact?: boolean
  /** Added to the save button, e.g. " & Attach to This Order". */
  saveNote?: string
  /** Returns true when the member was saved (the parent then closes the form). */
  onSave: (values: NewMemberValues) => boolean
}) {
  const [step, setStep] = useState<1 | 2>(1)
  const [details, setDetails] = useState({
    name: '',
    phone: '',
    birthday: '',
    favoriteDish: '',
    notes: '',
    offersOptIn: true,
  })
  const [tier, setTier] = useState<MemberTier | ''>('')
  const change = (patch: Partial<typeof details>) => setDetails(current => ({ ...current, ...patch }))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!details.name.trim() || !details.phone.trim()) {
      setStep(1)
      return
    }
    if (step === 1) {
      setStep(2)
      return
    }
    if (tier) onSave({ ...details, tier })
  }

  return (
    <form className={'waiter-member-form' + (compact ? ' compact' : '')} onSubmit={submit}>
      <ol className="member-steps">
        <li className={step === 1 ? 'active' : 'done'}>
          <b>1</b> Customer fills the form
        </li>
        <li className={step === 2 ? 'active' : ''}>
          <b>2</b> {staff} adds the membership
        </li>
      </ol>

      {step === 1 ? (
        <>
          <div className="member-form-head">
            <div>
              <h3>Welcome! Please fill in your details</h3>
              <p>Your details are saved so we remember your orders and wish you on your birthday.</p>
            </div>
          </div>
          <div className="member-form-grid">
            <label>
              Your Full Name *
              <input
                required
                autoFocus
                placeholder="e.g. Ali Raza / Ayesha Khan"
                value={details.name}
                onChange={e => change({ name: e.target.value })}
              />
            </label>
            <label>
              Phone / WhatsApp Number *
              <input
                required
                type="tel"
                placeholder="e.g. 03001234567"
                value={details.phone}
                onChange={e => change({ phone: e.target.value })}
              />
            </label>
            <label>
              Date of Birth (for Birthday Wish)
              <input type="date" value={details.birthday} onChange={e => change({ birthday: e.target.value })} />
            </label>
            <label>
              Favorite Dish / Seating Preference
              <input
                placeholder="e.g. Grilled Salmon, Window Table"
                value={details.favoriteDish}
                onChange={e => change({ favoriteDish: e.target.value })}
              />
            </label>
            <label>
              Dietary / Spice Notes
              <input
                placeholder="e.g. Less spicy, no onions"
                value={details.notes}
                onChange={e => change({ notes: e.target.value })}
              />
            </label>
          </div>
          <label className="offers-optin">
            <input
              type="checkbox"
              checked={details.offersOptIn}
              onChange={e => change({ offersOptIn: e.target.checked })}
            />
            I agree to receive offers on WhatsApp
          </label>
          <div className="member-form-actions">
            <button type="submit" className="member-step-btn">
              Done — give the tablet back to the {staff} <ArrowRight size={16} />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="member-form-head">
            <div>
              <h3>
                {staff}: which membership does {details.name.trim().split(' ')[0]} want?
              </h3>
              <p>Check the details the customer typed, choose the membership, then save.</p>
            </div>
            <span className="next-id-preview">Next ID: {nextId}</span>
          </div>
          <div className="member-summary">
            <span>
              <b>Name</b> {details.name.trim()}
            </span>
            <span>
              <b>Phone</b> {details.phone.trim()}
            </span>
            {details.birthday && (
              <span>
                <b>Birthday</b> {details.birthday}
              </span>
            )}
            {details.favoriteDish.trim() && (
              <span>
                <b>Favorite</b> {details.favoriteDish.trim()}
              </span>
            )}
            {details.notes.trim() && (
              <span>
                <b>Notes</b> {details.notes.trim()}
              </span>
            )}
            <span>
              <b>WhatsApp offers</b> {details.offersOptIn ? 'Yes' : 'No'}
            </span>
          </div>
          <div className="member-tier-grid" role="radiogroup" aria-label="Membership tier">
            {MEMBER_TIERS.map(option => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={tier === option}
                className={'member-tier-card' + (tier === option ? ' selected' : '')}
                onClick={() => setTier(option)}
              >
                <strong>{TIER_LABEL[option]}</strong>
                <span>{tierDiscountPercent(option)}% discount (asks Allow)</span>
              </button>
            ))}
          </div>
          <div className="member-form-actions">
            <button type="button" className="member-step-btn ghost" onClick={() => setStep(1)}>
              <ArrowLeft size={16} /> Edit details
            </button>
            <button type="submit" className="member-step-btn" disabled={!tier}>
              <UserCheck size={16} />
              {tier ? `Save ${tier} Member${saveNote} (${nextId})` : 'Choose a membership first'}
            </button>
          </div>
        </>
      )}
    </form>
  )
}
