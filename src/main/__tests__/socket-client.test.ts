// src/main/__tests__/socket-client.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import { SocketClient } from '../../mcp-server/socket-client'

// Counts the socket handles that keep the event loop alive, which is what
// decides whether the MCP server process stays running.
function liveSocketHandles(): number {
  return process.getActiveResourcesInfo().filter((r) => r === 'PipeWrap').length
}
let dir: string
let socketPath: string
let server: net.Server
let client: SocketClient
/** The app side of each open connection, so tests can close them like a quit app. */
const serverSockets: net.Socket[] = []

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'socket-client-'))
  socketPath =
    process.platform === 'win32' ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, 'app.sock')
  // The app's side of each connection is unref'd, so the count reflects the
  // client socket alone; tracked for cleanup so a mid-test close cannot hang
  // on a socket another step still holds
  serverSockets.length = 0
  server = net.createServer((socket) => {
    socket.unref()
    // The app's server answers a client half-close; mirror that so per-emit
    // connections are reaped in-test as they are in production
    socket.on('end', () => socket.end())
    serverSockets.push(socket)
  })
  await new Promise<void>((resolve) => server.listen(socketPath, resolve))
  client = new SocketClient()
})

afterEach(async () => {
  client.disconnect()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  fs.rmSync(dir, { recursive: true, force: true })
})

async function connected(): Promise<void> {
  await new Promise<void>((resolve) => server.once('connection', () => resolve()))
}

/** Resolves with the first line of data the server receives on its next connection. */
async function serverReceived(): Promise<string> {
  // Executor form: the repo targets ES2020, so Promise.withResolvers is
  // unavailable here
  return new Promise<string>((resolve) => {
    server.on('connection', (socket) => {
      socket.once('data', (data) => resolve(data.toString()))
    })
  })
}

/**
 * Closes the listener and takes the socket file with it, destroying the
 * server side of every connection — what a quit or killed app leaves
 * behind. Without the destroy, server.close() would wait on each open
 * connection forever instead of modeling the app going away.
 */
async function appStopped(): Promise<void> {
  serverSockets.splice(0).forEach((socket) => socket.destroy())
  await new Promise<void>((resolve) => server.close(() => resolve()))
  fs.rmSync(socketPath, { force: true })
}

describe('SocketClient', () => {
  it('lets a stdio server exit once its MCP client has gone', async () => {
    const before = liveSocketHandles()
    const connection = connected()
    client.connect(socketPath)
    await connection

    // A stdio server holds no keep-alive connection, so nothing keeps the
    // process alive once its stdio client has gone
    expect(liveSocketHandles()).toBe(before)
  })

  it('keeps the app-spawned daemon running while the app is listening', async () => {
    const before = liveSocketHandles()
    const connection = connected()
    client.connect(socketPath, { keepAlive: true })
    await connection

    expect(liveSocketHandles()).toBe(before + 1)
  })

  it('delivers an event over its own connection, then closes it', async () => {
    const connection = connected()
    client.connect(socketPath)
    await connection

    const received = serverReceived()
    client.emit({ event: 'pr:updated', repoPath: '/repo', prId: 'pr1' })
    expect(await received).toContain('"prId":"pr1"')
  })

  it('keeps delivering after the app was closed and came back', async () => {
    // App down before the agent-side server starts
    await appStopped()
    client.connect(socketPath)
    client.emit({ event: 'pr:updated', repoPath: '/repo', prId: 'pr1' })

    // The app relaunches; a later event goes through with no reconnect call
    await new Promise<void>((resolve) => server.listen(socketPath, resolve))
    const received = serverReceived()
    client.emit({ event: 'pr:updated', repoPath: '/repo', prId: 'pr2' })
    expect(await received).toContain('"prId":"pr2"')
  })

  it('keeps delivering after the app restarts a live connection', async () => {
    const connection = connected()
    client.connect(socketPath)
    await connection

    // App relaunched under the client: old connection dies, socket file
    // replaced. The next event dials its own fresh connection.
    await appStopped()
    await new Promise<void>((resolve) => server.listen(socketPath, resolve))
    const received = serverReceived()

    client.emit({ event: 'pr:updated', repoPath: '/repo', prId: 'pr1' })
    expect(await received).toContain('"prId":"pr1"')
  })

  it('closes each event connection after delivery', async () => {
    // Per-emit connections are the reconnect design: no held socket to go
    // stale across app relaunches. Assert the real guarantee at the
    // kernel level — open connection count — rather than Node's handle
    // listing, which retains closed sockets.
    client.connect(socketPath)
    await connected()

    for (let i = 0; i < 3; i++) {
      const received = serverReceived()
      client.emit({ event: 'pr:updated', repoPath: '/repo', prId: `pr${i}` })
      expect(await received).toContain(`"prId":"pr${i}"`)
    }

    // The last half-close completes asynchronously; await the server-side
    // socket's close rather than guessing a duration
    await new Promise<void>((resolve) => {
      serverSockets[serverSockets.length - 1]?.once('close', () => resolve())
      setTimeout(resolve, 2000)
    })
    const remaining = await new Promise<number>((resolve, reject) => {
      server.getConnections((err, count) => (err ? reject(err) : resolve(count)))
    })
    // The connect()-time side channel holds one connection by design; the
    // per-emit sockets are gone.
    expect(remaining).toBe(1)
  })
})
