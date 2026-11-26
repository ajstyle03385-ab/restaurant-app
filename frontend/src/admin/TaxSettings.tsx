import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import type { TaxPreset } from './model'
import { taxLabel } from './taxes'
import '../Store.css'
import './TaxSettings.css'

type Method = TaxPreset['methods'][number]
const METHODS: Method[] = ['Cash', 'Card', 'Online']
const EXAMPLES: Omit<TaxPreset, 'id'>[] = [
  { name: 'GST', kind: 'percent', value: 16, methods: ['Cash', 'Card', 'Online'], auto: true },
  { name: 'Service charge', kind: 'percent', value: 5, methods: ['Cash', 'Card', 'Online'], auto: false },
  { name: 'Card GST', kind: 'percent', value: 5, methods: ['Card'], auto: true },
]

/**
 * Admin → Settings: the taxes cashiers put on bills (GST, service charge, card fee…).
 * Each one says which payment methods it applies to and whether it is ticked automatically.
 */
export default function TaxSettings({ taxes, onSave }: { taxes: TaxPreset[]; onSave: (taxes: TaxPreset[]) => boolean | void }) {
  const [editing, setEditing] = useState<TaxPreset | 'new' | null>(null)

  const save = (next: TaxPreset[]) => {
    onSave(next)
    setEditing(null)
  }

  return (
    <section className="store-shell embedded store-card tax-settings">
      <div className="store-card-head">
        <div>
          <h2>Taxes on bills</h2>
          <small className="store-muted">GST, service charge or any other tax. The cashier sees these on every bill and can also add a one-off custom tax.</small>
        </div>
        <button type="button" className="store-btn small" onClick={() => setEditing('new')}>
          <Plus size={13} /> Add tax
        </button>
      </div>

      {taxes.length === 0 && !editing && (
        <div className="tax-empty">
          <p className="store-muted">No taxes yet. Start from a common one:</p>
          <div className="tax-examples">
            {EXAMPLES.map(example => (
              <button key={example.name} type="button" className="store-btn ghost small" onClick={() => setEditing({ ...example, id: crypto.randomUUID() })}>
                <Plus size={12} /> {taxLabel(example)}
                {example.methods.length === 1 ? ` · ${example.methods[0]} only` : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      {taxes.length > 0 && (
        <ul className="tax-list">
          {taxes.map(tax => (
            <li key={tax.id}>
              <span>
                <strong>{taxLabel(tax)}</strong>
                <small>
                  {tax.methods.length === 3 ? 'All payments' : tax.methods.join(' + ') + ' only'} · {tax.auto ? 'added automatically' : 'cashier ticks it when needed'}
                </small>
              </span>
              <span className="tax-actions">
                <button type="button" className="icon-btn" aria-label={'Edit ' + tax.name} onClick={() => setEditing(tax)}>
                  <Pencil size={14} />
                </button>
                <button type="button" className="icon-btn" aria-label={'Delete ' + tax.name} onClick={() => save(taxes.filter(t => t.id !== tax.id))}>
                  <Trash2 size={14} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <TaxForm
          tax={editing === 'new' ? undefined : editing}
          onCancel={() => setEditing(null)}
          onSave={tax => save(taxes.some(t => t.id === tax.id) ? taxes.map(t => (t.id === tax.id ? tax : t)) : [...taxes, tax])}
        />
      )}
    </section>
  )
}

function TaxForm({ tax, onCancel, onSave }: { tax?: TaxPreset; onCancel: () => void; onSave: (tax: TaxPreset) => void }) {
  const [name, setName] = useState(tax?.name || '')
  const [kind, setKind] = useState<TaxPreset['kind']>(tax?.kind || 'percent')
  const [value, setValue] = useState(tax ? String(tax.value) : '')
  const [methods, setMethods] = useState<Method[]>(tax?.methods || [...METHODS])
  const [auto, setAuto] = useState(tax?.auto ?? true)
  const [error, setError] = useState('')

  function submit() {
    const amount = Number(value)
    if (!name.trim()) return setError('Give the tax a name, e.g. GST.')
    if (!(amount > 0)) return setError('Enter the rate or amount.')
    if (kind === 'percent' && amount > 100) return setError('A percentage can not be over 100.')
    if (!methods.length) return setError('Choose at least one payment method.')
    onSave({ id: tax?.id || crypto.randomUUID(), name: name.trim(), kind, value: Math.round(amount * 100) / 100, methods, auto })
  }

  return (
    <div className="tax-form">
      <div className="store-fields">
        <label className="store-field">
          <span>Tax name</span>
          <input autoFocus maxLength={40} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. GST, Sales tax, Service charge" />
        </label>
        <label className="store-field">
          <span>Type</span>
          <select value={kind} onChange={e => setKind(e.target.value as TaxPreset['kind'])}>
            <option value="percent">Percentage of the bill (%)</option>
            <option value="fixed">Fixed amount (Rs)</option>
          </select>
        </label>
        <label className="store-field">
          <span>{kind === 'percent' ? 'Rate (%)' : 'Amount (Rs)'}</span>
          <input type="number" min="0.01" step="0.01" inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} placeholder={kind === 'percent' ? 'e.g. 16' : 'e.g. 50'} />
        </label>
      </div>
      <div className="tax-options">
        <span className="store-label">Applies to</span>
        {METHODS.map(method => (
          <label key={method} className="store-check">
            <input
              type="checkbox"
              checked={methods.includes(method)}
              onChange={() => setMethods(prev => (prev.includes(method) ? prev.filter(m => m !== method) : [...prev, method]))}
            />{' '}
            {method}
          </label>
        ))}
      </div>
      <label className="store-check">
        <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Add to every bill automatically (the cashier can still remove it)
      </label>
      {error && <p className="store-error">{error}</p>}
      <div className="store-form-actions">
        <span className="spacer" />
        <button type="button" className="store-btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="store-btn" onClick={submit}>
          Save tax
        </button>
      </div>
    </div>
  )
}
