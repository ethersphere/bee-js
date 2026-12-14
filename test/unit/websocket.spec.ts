import { IncomingMessage } from 'node:http'
import { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { BeeError } from '../../src/utils/error'
import { openWebSocket } from '../../src/utils/websocket'

let server: WebSocketServer
let url: string
let handshakes: IncomingMessage[]

beforeAll(async () => {
  server = new WebSocketServer({ port: 0, host: '127.0.0.1', handleProtocols: protocols => [...protocols][0] ?? false })
  server.on('connection', (socket, request) => {
    handshakes.push(request)
    socket.close(1000)
  })
  await new Promise(resolve => server.once('listening', resolve))
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
})

beforeEach(() => {
  handshakes = []
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
})

async function connect(ws: WebSocket): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = () => reject(new Error('could not connect'))
  })
  await new Promise(resolve => (ws.onclose = resolve))
}

test('uses the WebSocket built into Node.js', async () => {
  const ws = openWebSocket(url)

  expect(ws).toBeInstanceOf(globalThis.WebSocket)
  await connect(ws)
})

test('sends the request headers and subprotocols in the handshake', async () => {
  await connect(openWebSocket(url, ['bee-chunk-stream-v1'], { authorization: 'Bearer token', 'x-custom': 'yes' }))

  expect(handshakes).toHaveLength(1)
  expect(handshakes[0].headers.authorization).toBe('Bearer token')
  expect(handshakes[0].headers['x-custom']).toBe('yes')
  expect(handshakes[0].headers['sec-websocket-protocol']).toBe('bee-chunk-stream-v1')
})

test('connects without headers', async () => {
  await connect(openWebSocket(url, [], {}))

  expect(handshakes).toHaveLength(1)
})

test('fires close once after a failed handshake', async () => {
  const ws = openWebSocket('ws://127.0.0.1:1')
  const closes: CloseEvent[] = []
  ws.onerror = () => undefined
  ws.onclose = event => closes.push(event)

  await new Promise(resolve => setTimeout(resolve, 1000))

  expect(closes).toHaveLength(1)
  expect(closes[0].code).toBe(1006)
  expect(closes[0].wasClean).toBe(false)
})

test('throws a BeeError when the runtime has no WebSocket', () => {
  const original = globalThis.WebSocket

  try {
    ;(globalThis as { WebSocket?: unknown }).WebSocket = undefined
    expect(() => openWebSocket(url)).toThrow(BeeError)
    expect(() => openWebSocket(url)).toThrow('bee-js requires Node.js 22 or newer')
  } finally {
    globalThis.WebSocket = original
  }
})
