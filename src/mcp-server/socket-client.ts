// src/mcp-server/socket-client.ts
import net from 'net'
import type { SocketEvent } from '../shared/agent-bridge'

export type {
  SocketEvent,
  ReviewUpdatedEvent,
  PrUpdatedEvent,
  RepoRegisteredEvent,
} from '../shared/agent-bridge'

/**
 * The agent-side process and the desktop app start independently — omp
 * sessions outlive app relaunches, and the app runs while no session is
 * open. A connection held open from process start would therefore go stale
 * whenever the app closes or is rebuilt and relaunched, with no way to tell
 * a healthy socket from a zombie the app left behind (a graceful
 * server-side close leaves the old pipe half-open and writable).
 *
 * So events do not ride a held connection: every emit dials fresh, writes
 * one line, and closes. The app's socket server parses line-delimited JSON
 * per connection, so each event arrives as its own short-lived stream. An
 * emit while the app is down fails to connect and is dropped; the next
 * emit after the app (re)appears connects on its own, with no launch-order
 * coordination.
 *
 * The one held connection is the app-spawned daemon's keep-alive: it has
 * no stdio client, so one open connection is what keeps the process
 * alive for as long as the app listens. That connection holds no events.
 */
export class SocketClient {
  private socketPath: string | null = null
  private connection: net.Socket | null = null
  private keepAlive: net.Socket | null = null

  connect(
    socketPath: string,
    { keepAlive = false }: { keepAlive?: boolean } = {}
  ): void {
    this.socketPath = socketPath
    const client = net.createConnection(socketPath)
    this.connection = client
    if (keepAlive) {
      this.keepAlive = client
    } else {
      // For a server an agent started, the connection is a side channel:
      // the stdio client decides its lifetime, so it exits once that
      // client has gone
      client.unref()
    }
    client.on('error', () => {
      // App not listening (e.g. unit test context, or the app is closed).
      // Nothing to deliver and nothing to hold alive; the next emit dials
      // per-event.
      this.connection = null
      if (keepAlive) this.keepAlive = null
    })
  }

  emit(event: SocketEvent): void {
    if (!this.socketPath) return
    const client = net.createConnection(this.socketPath)
    const line = JSON.stringify(event) + '\n'
    client.on('error', () => {
      // No listener (app closed, or not yet launched). The event is
      // dropped; the next emit dials again on its own.
    })
    client.on('connect', () => {
      client.write(line)
      client.end()
    })
  }

  disconnect(): void {
    this.connection?.destroy()
    this.connection = null
    this.keepAlive?.destroy()
    this.keepAlive = null
  }
}
