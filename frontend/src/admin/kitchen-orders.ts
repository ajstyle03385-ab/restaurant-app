import { type Order } from './model'
export function elapsedMinutes(created: string, now: number) { return Math.max(0, Math.floor((now - new Date(created).getTime()) / 60000)) }
export function moveKitchenOrder(orders: Order[], id: string, expected: Order['status']): Order[] {
  const order = orders.find(item => item.id === id)
  if (!order || order.status !== expected) throw new Error('This order changed in another screen. Review its latest status and try again.')
  const next: Partial<Record<Order['status'], Order['status']>> = { New: 'Preparing', Preparing: 'Ready', Ready: 'Completed' }
  const status = next[expected]
  if (!status) throw new Error('This order is already completed.')
  return orders.map(item => item.id === id ? { ...item, status } : item)
}
