import { useState } from 'react'
import DateRange from './DateRange'
import type { Dates } from './dates'
import { ArrowUpRight, Trophy } from 'lucide-react'
import { localDate, money, type Order } from './model'
import { PERIODS, dishSales, periodStart, rankDishes, type Period } from './top-dishes'

/**
 * Which dishes sell: most ordered or highest sales, for today / 7 days / 30 days / 3 months,
 * and the dishes on the menu that did not sell at all in that period.
 */
export default function TopDishes({
  orders,
  menu,
  onManageMenu,
}: {
  orders: Order[]
  menu: { name: string; category: string }[]
  onManageMenu: () => void
}) {
  const [period, setPeriod] = useState<Period>('7d')
  /** "Pick dates": a From–To range chosen on the calendar, instead of one of the fixed periods. */
  const [dates, setDates] = useState<Dates | null>(null)
  const [by, setBy] = useState<'qty' | 'revenue'>('qty')
  const [showAll, setShowAll] = useState(false)

  const today = localDate(new Date().toISOString())
  // Picked dates: the period starts on the first day and orders after the last day are left out.
  const from = dates ? dates.from || null : periodStart(period, today)
  const sales = dishSales(dates?.to ? orders.filter(order => localDate(order.created) <= dates.to) : orders, menu, from)
  const ranked = rankDishes(sales.rows, by)
  const shown = showAll ? ranked : ranked.slice(0, 5)
  const best = ranked[0]?.[by] || 1
  const unsoldGroups = [...new Set(sales.unsold.map(item => item.category || 'Other'))].map(name => ({
    name,
    items: sales.unsold.filter(item => (item.category || 'Other') === name).map(item => item.name),
  }))

  return (
    <div className="exec-panel top-dishes">
      <div className="exec-panel-header">
        <div>
          <h2>Top selling dishes</h2>
          <p>
            {sales.totalQty} plates in {sales.orderCount} {sales.orderCount === 1 ? 'order' : 'orders'} · {money(sales.totalRevenue)} at menu price
          </p>
        </div>
        <button type="button" className="outline-button" onClick={onManageMenu}>
          Manage Menu <ArrowUpRight size={14} />
        </button>
      </div>

      <div className="top-dishes-filters">
        <div className="top-seg" role="group" aria-label="Period">
          {PERIODS.map(option => (
            <button key={option.id} type="button" className={!dates && period === option.id ? 'on' : ''} aria-pressed={!dates && period === option.id} onClick={() => { setDates(null); setPeriod(option.id) }}>
              {option.label}
            </button>
          ))}
          <button type="button" className={dates ? 'on' : ''} aria-pressed={Boolean(dates)} onClick={() => setDates(current => current || { from: today, to: today })}>
            Pick dates
          </button>
        </div>
        {dates && <DateRange value={dates} onChange={setDates} max={today} />}
        <div className="top-seg" role="group" aria-label="Rank by">
          <button type="button" className={by === 'qty' ? 'on' : ''} aria-pressed={by === 'qty'} onClick={() => setBy('qty')}>
            Most ordered
          </button>
          <button type="button" className={by === 'revenue' ? 'on' : ''} aria-pressed={by === 'revenue'} onClick={() => setBy('revenue')}>
            Highest sales
          </button>
        </div>
      </div>

      <div className="top-dishes-list">
        {shown.map((dish, index) => (
          <div key={dish.name} className={'top-dish-row' + (index === 0 ? ' is-best' : '')}>
            <div className="top-dish-info">
              <strong>
                <span className="dish-rank">{index === 0 ? <Trophy size={13} /> : '#' + (index + 1)}</span> {dish.name}
                {dish.category && <em className="top-dish-cat">{dish.category}</em>}
              </strong>
              <span>
                <b>{dish.qty}</b> {dish.qty === 1 ? 'plate' : 'plates'} · {dish.share}% of plates · <b>{money(dish.revenue)}</b>
              </span>
            </div>
            <div className="top-dish-bar-track">
              <div className="top-dish-bar-fill" style={{ width: `${Math.max(4, Math.round((dish[by] / best) * 100))}%` }} />
            </div>
          </div>
        ))}
        {!ranked.length && <p className="empty-subtext">No dishes sold in this period yet.</p>}
      </div>

      {ranked.length > 5 && (
        <button type="button" className="top-dishes-more" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show top 5 only' : `Show all ${ranked.length} dishes`}
        </button>
      )}

      {/* Closed until asked for: a new menu can have a hundred dishes nobody has ordered yet. Opened, they are
          listed under their category so the owner can see which part of the menu is not moving. */}
      {sales.unsold.length > 0 && ranked.length > 0 && (
        <details className="top-dishes-unsold">
          <summary>
            <span>
              <b>{sales.unsold.length}</b> {sales.unsold.length === 1 ? 'dish' : 'dishes'} not ordered in this period
            </span>
            <em className="when-closed">Show</em>
            <em className="when-open">Hide</em>
          </summary>
          <div className="top-dishes-unsold-list">
            {unsoldGroups.map(group => (
              <div className="top-dishes-unsold-group" key={group.name}>
                <strong>
                  {group.name} <small>{group.items.length}</small>
                </strong>
                <p>{group.items.join(' · ')}</p>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
