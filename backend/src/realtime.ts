import { Server as SocketIOServer } from 'socket.io'
import type { Server as HttpServer } from 'node:http'
import { frontendOrigins } from './origins.js'

let io: SocketIOServer | undefined

export type RealtimePayload = {
  type:
    | 'order:created'
    | 'order:advanced'
    | 'order:item-toggled'
    | 'order:waiter-called'
    | 'order:cancelled'
    | 'order:refunded'
    | 'order:bill-requested'
    | 'order:items-added'
    | 'order:paid'
    | 'workspace:updated'
    | 'store:submitted'
    | 'store:reviewed'
    | 'store:updated'
    | 'menu:availability'
    | 'cash:updated'
  /** The restaurant this happened in. Screens of other branches ignore the event. */
  branch?: string
  /** Roles that should see a toast for this event; everyone when omitted. */
  audience?: string[]
  orderId?: string
  /** Kitchen stations this event is about (new work for them, or the station that changed). */
  stations?: string[]
  /** What happened at that station: Preparing, Ready or PickedUp. */
  stationStatus?: string
  /** The station's dishes should be served now, without waiting for the rest of the order. */
  serveNow?: boolean
  itemId?: number
  table?: string
  status?: string
  actorName?: string
  actorRole?: string
  message?: string
  timestamp: string
}

export function attachSocketServer(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: frontendOrigins,
      credentials: true,
    },
  })
  io.on('connection', socket => {
    socket.emit('connected', { status: 'live', timestamp: new Date().toISOString() })
  })
  return io
}

export function broadcastEvent(event: Omit<RealtimePayload, 'timestamp'>) {
  if (!io) return
  const payload: RealtimePayload = {
    ...event,
    timestamp: new Date().toISOString(),
  }
  io.emit('restaurant:event', payload)
}

export async function closeSocketServer() {
  if (!io) return
  await new Promise<void>(resolve => io!.close(() => resolve()))
  io = undefined
}
