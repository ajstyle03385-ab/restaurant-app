import { useEffect, useState } from 'react'
import { ArrowRightLeft, Building2, MapPin, Pencil, Plus, RefreshCw } from 'lucide-react'
import { money } from './model'
import {
  activeBranch,
  createBranch,
  getBranchSummary,
  getBranches,
  switchBranch,
  updateBranch,
  type Branch,
  type BranchFigures,
  type BranchSummary,
} from './service'
import './Branches.css'

type Period = BranchSummary['period']
const PERIODS: { id: Period; label: string; words: string }[] = [
  { id: 'today', label: 'Today', words: 'today' },
  { id: '7d', label: '7 days', words: 'in the last 7 days' },
  { id: '30d', label: '30 days', words: 'in the last 30 days' },
]
const REFRESH_MS = 20_000
/** The server's id of the first branch: it can be renamed but never closed. */
const FIRST_BRANCH = 'main'

const rs = (cents: number) => money(cents / 100)
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0].toUpperCase())
    .join('') || '?'
const clock = (time: number) => new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const message = (problem: unknown, fallback: string) => (problem instanceof Error && problem.message ? problem.message : fallback)

/**
 * Admin → Branches (owner only): every restaurant of the company side by side with the company total,
 * and the place to add a restaurant, rename it, close it or go and work in it.
 */
export default function Branches() {
  // Changing this number makes both parts load again (after a retry, or after a branch was changed).
  const [version, setVersion] = useState(0)
  const reload = () => setVersion(current => current + 1)
  return (
    <section className="branches">
      <div className="module-header-bar">
        <div className="module-caption">
          <h1>Branches</h1>
          <p>
            Every restaurant of the company on one link. Each branch has its own menu, tables, settings, logo, orders, payments, stock and
            staff. Only the owner sees them together.
          </p>
        </div>
      </div>
      <BranchesAtAGlance version={version} onRetry={reload} />
      <ManageBranches version={version} onChanged={reload} />
    </section>
  )
}

function BranchesAtAGlance({ version, onRetry }: { version: number; onRetry: () => void }) {
  const [period, setPeriod] = useState<Period>('today')
  const [result, setResult] = useState<{ summary: BranchSummary; at: number } | null>(null)
  // The problem is remembered with the request it belongs to, so a retry or a new period starts clean.
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null)
  const key = period + ':' + version
  const here = activeBranch()

  useEffect(() => {
    let alive = true
    const load = () =>
      getBranchSummary(period)
        .then(summary => {
          if (!alive) return
          setResult({ summary, at: Date.now() })
          setFailed(null)
        })
        .catch(problem => {
          if (alive) setFailed({ key, text: message(problem, 'The branch figures could not be loaded.') })
        })
    void load()
    const timer = window.setInterval(load, REFRESH_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [period, key])

  // Figures of another period are never shown under the period that is selected now.
  const summary = result?.summary.period === period ? result.summary : null
  const error = failed?.key === key ? failed.text : ''
  const words = PERIODS.find(option => option.id === period)?.words || ''
  const byMethod = (method: 'Cash' | 'Card' | 'Online') => (summary ? summary.branches.reduce((sum, branch) => sum + branch.salesCents[method], 0) : 0)

  return (
    <div className="exec-panel branches-glance">
      <div className="exec-panel-header">
        <div>
          <h2>All branches at a glance</h2>
          <p>
            {summary && result
              ? `Sales ${words}. Open orders and drawer cash are as of now · updated ${clock(result.at)}`
              : 'Sales, refunds and cancelled orders of every open branch.'}
          </p>
        </div>
        <div className="top-seg" role="group" aria-label="Period">
          {PERIODS.map(option => (
            <button key={option.id} type="button" className={period === option.id ? 'on' : ''} aria-pressed={period === option.id} onClick={() => setPeriod(option.id)}>
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="branches-error" role="alert">
          <span>{error}</span>
          <button type="button" className="outline-button" onClick={onRetry}>
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      )}

      {!summary ? (
        !error && (
          <p className="branches-loading" role="status">
            Loading the branch figures…
          </p>
        )
      ) : !summary.branches.length ? (
        <p className="empty-subtext">No branch is open.</p>
      ) : (
        <>
          <div className="branch-cards">
            {summary.branches.map(branch => (
              <BranchCard key={branch.id} branch={branch} here={branch.id === here} />
            ))}
          </div>

          {summary.branches.length > 1 && (
            <div className="branch-total" aria-label="Company total">
              <div className="branch-total-main">
                <span className="branch-total-label">
                  <Building2 size={16} /> Company total
                </span>
                <strong>{rs(summary.total.netSalesCents)}</strong>
                <small>
                  Net sales of {summary.branches.length} branches · {count(summary.total.orders, 'bill', 'bills')}
                </small>
              </div>
              <dl className="branch-total-figures">
                <Figure label="Cash" value={rs(byMethod('Cash'))} />
                <Figure label="Card" value={rs(byMethod('Card'))} />
                <Figure label="Online" value={rs(byMethod('Online'))} />
                <Figure label="Refunds" value={rs(summary.total.totalRefundsCents)} />
                <Figure
                  label="Cancelled"
                  value={summary.total.cancelledOrders ? `${summary.total.cancelledOrders} · ${rs(summary.total.cancelledValueCents)}` : 'None'}
                />
                <Figure label="Open orders now" value={String(summary.total.openOrders)} />
                <Figure label="Cash in drawers" value={rs(summary.total.cashInHandCents)} />
              </dl>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function BranchCard({ branch, here }: { branch: BranchFigures; here: boolean }) {
  return (
    <article className={'branch-card' + (here ? ' is-here' : '')}>
      <header>
        <span className={'branch-logo' + (branch.logo ? ' has-logo' : '')} aria-hidden="true">
          {branch.logo ? <img src={branch.logo} alt="" /> : initials(branch.name)}
        </span>
        <div className="branch-card-title">
          <h3>{branch.name}</h3>
          {here && (
            <span className="branch-here">
              <MapPin size={12} /> You are here
            </span>
          )}
        </div>
      </header>

      <div className="branch-net">
        <span>Net sales</span>
        <strong>{rs(branch.netSalesCents)}</strong>
        <small>
          {count(branch.orders, 'bill', 'bills')}
          {branch.totalRefundsCents > 0 && ` · ${rs(branch.totalSalesCents)} sold less ${rs(branch.totalRefundsCents)} refunded`}
        </small>
      </div>

      <dl className="branch-split">
        <Figure label="Cash" value={rs(branch.salesCents.Cash)} />
        <Figure label="Card" value={rs(branch.salesCents.Card)} />
        <Figure label="Online" value={rs(branch.salesCents.Online)} />
      </dl>

      <dl className="branch-facts">
        <Figure label="Refunds" value={rs(branch.totalRefundsCents)} />
        <Figure
          label="Cancelled"
          value={branch.cancelledOrders ? `${count(branch.cancelledOrders, 'order', 'orders')} · ${rs(branch.cancelledValueCents)}` : 'None'}
        />
        <Figure label="Open orders now" value={String(branch.openOrders)} />
        <Figure label="Cash in drawer" value={rs(branch.cashInHandCents)} />
      </dl>
    </article>
  )
}

/** What is open in one row of the list: nothing, the rename field, or the close / reopen question. */
type RowMode = { id: string; kind: 'rename' | 'confirm' } | null

function ManageBranches({ version, onChanged }: { version: number; onChanged: () => void }) {
  const [branches, setBranches] = useState<Branch[] | null>(null)
  const [failed, setFailed] = useState<{ version: number; text: string } | null>(null)
  const [mode, setMode] = useState<RowMode>(null)
  const [renameTo, setRenameTo] = useState('')
  const [busy, setBusy] = useState('')
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null)
  const [notice, setNotice] = useState('')
  const [newName, setNewName] = useState('')
  const [addError, setAddError] = useState('')
  const here = activeBranch()

  useEffect(() => {
    let alive = true
    getBranches()
      .then(data => {
        if (!alive) return
        setBranches(data.branches)
        setFailed(null)
      })
      .catch(problem => {
        if (alive) setFailed({ version, text: message(problem, 'The branches could not be loaded.') })
      })
    return () => {
      alive = false
    }
  }, [version])

  const loadError = failed?.version === version ? failed.text : ''

  /** Runs one change on a branch and, when it worked, closes the row and loads everything again. */
  async function change(branch: Branch, run: () => Promise<unknown>, done: string) {
    if (busy) return
    setBusy(branch.id)
    setRowError(null)
    setNotice('')
    try {
      await run()
      setMode(null)
      setNotice(done)
      onChanged()
    } catch (problem) {
      setRowError({ id: branch.id, text: message(problem, 'That did not work. Try again.') })
    } finally {
      setBusy('')
    }
  }

  function rename(event: React.FormEvent, branch: Branch) {
    event.preventDefault()
    const name = renameTo.trim()
    if (name === branch.name) return setMode(null)
    if (name.length < 2) return setRowError({ id: branch.id, text: 'Give the branch a name.' })
    void change(branch, () => updateBranch(branch.id, { name }), `${branch.name} is now called ${name}.`)
  }

  async function add(event: React.FormEvent) {
    event.preventDefault()
    const name = newName.trim()
    if (busy) return
    if (name.length < 2) return setAddError('Give the branch a name.')
    setBusy('new')
    setAddError('')
    setNotice('')
    try {
      const { branch } = await createBranch(name)
      setNewName('')
      setNotice(`${branch.name} is added. It starts with an empty menu: choose "Work in this branch" to set it up.`)
      onChanged()
    } catch (problem) {
      setAddError(message(problem, 'The branch could not be added.'))
    } finally {
      setBusy('')
    }
  }

  async function workIn(branch: Branch) {
    if (busy) return
    setBusy('switch:' + branch.id)
    setRowError(null)
    try {
      // The page reloads in the other branch when this works.
      await switchBranch(branch.id)
    } catch (problem) {
      setRowError({ id: branch.id, text: message(problem, 'Could not switch branch.') })
      setBusy('')
    }
  }

  function open(branch: Branch, kind: 'rename' | 'confirm') {
    setRowError(null)
    setRenameTo(branch.name)
    setMode({ id: branch.id, kind })
  }

  return (
    <div className="exec-panel branches-manage">
      <div className="exec-panel-header">
        <div>
          <h2>Manage branches</h2>
          <p>Rename a branch, close one that has stopped trading, or go and work in another one.</p>
        </div>
      </div>

      {notice && (
        <p className="branches-notice" role="status">
          {notice}
        </p>
      )}
      {loadError && (
        <div className="branches-error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="outline-button" onClick={onChanged}>
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      )}

      {!branches ? (
        !loadError && (
          <p className="branches-loading" role="status">
            Loading the branches…
          </p>
        )
      ) : (
        <ul className="branch-list">
          {branches.map(branch => {
            const current = branch.id === here
            const renaming = mode?.id === branch.id && mode.kind === 'rename'
            const confirming = mode?.id === branch.id && mode.kind === 'confirm'
            const working = busy === branch.id
            const switching = busy === 'switch:' + branch.id
            return (
              <li key={branch.id} className={branch.active ? '' : 'is-closed'}>
                <div className="branch-row">
                  {renaming ? (
                    <form className="branch-rename" onSubmit={event => rename(event, branch)}>
                      <input aria-label={'New name for ' + branch.name} autoFocus required minLength={2} maxLength={60} value={renameTo} onChange={event => setRenameTo(event.target.value)} />
                      <button type="submit" className="primary" disabled={working}>
                        {working ? 'Saving…' : 'Save name'}
                      </button>
                      <button type="button" className="outline-button" onClick={() => setMode(null)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <div className="branch-row-main">
                        <strong>{branch.name}</strong>
                        <div className="branch-row-tags">
                          <code>{branch.id}</code>
                          <span className={'branch-chip' + (branch.active ? ' open' : '')}>{branch.active ? 'Open' : 'Closed'}</span>
                          {current && (
                            <span className="branch-here">
                              <MapPin size={12} /> You are here
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="branch-row-actions">
                        <button type="button" className="outline-button" onClick={() => open(branch, 'rename')}>
                          <Pencil size={15} /> Rename
                        </button>
                        {branch.active && !current && branch.id !== FIRST_BRANCH && (
                          <button type="button" className="outline-button" onClick={() => open(branch, 'confirm')}>
                            Close
                          </button>
                        )}
                        {!branch.active && (
                          <button type="button" className="outline-button" onClick={() => open(branch, 'confirm')}>
                            Reopen
                          </button>
                        )}
                        {branch.active && !current && (
                          <button type="button" className="outline-button branch-work" disabled={switching} onClick={() => void workIn(branch)}>
                            <ArrowRightLeft size={15} /> {switching ? 'Switching…' : 'Work in this branch'}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {!renaming && branch.active && (current || branch.id === FIRST_BRANCH) && (
                  <p className="branch-row-hint">
                    {branch.id === FIRST_BRANCH
                      ? 'The first branch always stays open.'
                      : 'To close this branch, first go and work in another one.'}
                  </p>
                )}

                {confirming && (
                  <div className={'branch-confirm' + (branch.active ? ' closing' : '')} role="group" aria-label={(branch.active ? 'Close ' : 'Reopen ') + branch.name}>
                    <p>
                      {branch.active ? (
                        <>
                          <strong>Close {branch.name}?</strong> A closed branch keeps all its records, but nobody can work in it until you
                          reopen it.
                        </>
                      ) : (
                        <>
                          <strong>Reopen {branch.name}?</strong> All its records are still there, and people can work in it again.
                        </>
                      )}
                    </p>
                    <div className="branch-confirm-actions">
                      <button type="button" className="outline-button" onClick={() => setMode(null)}>
                        {branch.active ? 'Keep it open' : 'Leave it closed'}
                      </button>
                      <button
                        type="button"
                        className={branch.active ? 'outline-button danger-outline' : 'primary'}
                        disabled={working}
                        onClick={() =>
                          void change(
                            branch,
                            () => updateBranch(branch.id, { active: !branch.active }),
                            branch.active ? `${branch.name} is closed. Its records are kept.` : `${branch.name} is open again.`
                          )
                        }
                      >
                        {working ? 'Saving…' : branch.active ? 'Close branch' : 'Reopen branch'}
                      </button>
                    </div>
                  </div>
                )}

                {rowError?.id === branch.id && (
                  <p className="branches-error" role="alert">
                    {rowError.text}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <form className="branch-add" onSubmit={add}>
        <label htmlFor="branch-add-name">Add a branch</label>
        <div className="branch-add-row">
          <input
            id="branch-add-name"
            required
            minLength={2}
            maxLength={60}
            placeholder="Name of the restaurant, e.g. Pave Cafe"
            value={newName}
            onChange={event => setNewName(event.target.value)}
          />
          <button type="submit" className="primary" disabled={busy === 'new'}>
            <Plus size={16} /> {busy === 'new' ? 'Adding…' : 'Add branch'}
          </button>
        </div>
        <small>A new branch starts with an empty menu. Set up its menu, tables, logo and logins after switching to it.</small>
        {addError && (
          <p className="branches-error" role="alert">
            {addError}
          </p>
        )}
      </form>
    </div>
  )
}
