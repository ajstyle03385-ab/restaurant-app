import { Server as SocketIOServer } from 'socket.io'
import type { IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http'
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
    | 'order:bill-printed'
    | 'order:items-added'
    | 'order:paid'
    | 'workspace:updated'
    | 'store:submitted'
    | 'store:reviewed'
    | 'store:updated'
    | 'menu:availability'
    | 'cash:updated'
    | 'hr:updated'
  /** The restaurant this happened in. Screens of other branches ignore the event. */
  branch?: string
  /** Roles that should see a toast for this event; everyone when omitted. */
  audience?: string[]
  /** The one waiter this alert is for; other waiters do not get it. */
  forUser?: string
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

/** The signed-in person behind a socket and the branch they work in, or nothing when the session is not good. */
export type SocketGate = {
  session: (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => void
  branchOf: (req: IncomingMessage) => string | undefined
}

const room = (branch: string) => 'branch:' + branch

/**
 * Live events go only to signed-in screens, and only to the screens of the branch they happened in:
 * a socket without a good session is refused, and every socket sits in its branch's room.
 */
export function attachSocketServer(httpServer: HttpServer, gate: SocketGate): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: frontendOrigins,
      credentials: true,
    },
  })
  io.engine.use(gate.session)
  io.use((socket, next) => {
    let branch: string | undefined
    try {
      branch = gate.branchOf(socket.request)
    } catch {
      branch = undefined
    }
    if (!branch) {
      next(new Error('Please sign in.'))
      return
    }
    void socket.join(room(branch))
    next()
  })
  io.on('connection', socket => {
    socket.emit('connected', { status: 'live', timestamp: new Date().toISOString() })
  })
  return io
}

export function broadcastEvent(event: Omit<RealtimePayload, 'timestamp'> & { branch: string }) {
  if (!io) return
  const payload: RealtimePayload = {
    ...event,
    timestamp: new Date().toISOString(),
  }
  io.to(room(event.branch)).emit('restaurant:event', payload)
}

export async function closeSocketServer() {
  if (!io) return
  await new Promise<void>(resolve => io!.close(() => resolve()))
  io = undefined
}
