import { AddressInfo } from 'node:net'
import { IncomingMessage } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import {
  Bee,
  BeeArgumentError,
  BeeError,
  ChunkStreamError,
  ChunkStreamStatus,
  PrivateKey,
  Reference,
  Stamper,
} from '../../src'
import { ChunkSplitter, SplitChunk, makeContentAddressedChunk } from '@ethersphere/core-sdk'
import {
  ChunkStreamCache,
  ChunkStreamRequest,
  ChunkStreamResponse,
  decodeRequest,
  encodeResponse,
} from '../../src/chunk/stream-proto'

const BATCH = 'cc'.repeat(32)

interface Received {
  request: ChunkStreamRequest
  reply: (status: ChunkStreamStatus, data?: Uint8Array, error?: string) => void
}

let server: WebSocketServer
let bee: Bee
let selectProtocol: boolean
let upgrade: IncomingMessage | undefined
let received: Received[]
let onRequest: ((received: Received) => void) | undefined
let sockets: WebSocket[]

beforeAll(async () => {
  server = new WebSocketServer({
    port: 0,
    host: '127.0.0.1',
    handleProtocols: protocols =>
      selectProtocol && protocols.has('bee-chunk-stream-v1') ? 'bee-chunk-stream-v1' : false,
  })
  server.on('connection', (socket, req) => {
    upgrade = req
    sockets.push(socket)
    socket.on('message', (message: Buffer) => {
      const request = decodeRequest(new Uint8Array(message))
      const item: Received = {
        request,
        reply: (status, data, error = '') => {
          const response: ChunkStreamResponse = { type: request.type, address: request.address, status, data, error }
          socket.send(encodeResponse(response))
        },
      }
      received.push(item)
      onRequest?.(item)
    })
  })
  await new Promise<void>(resolve => server.on('listening', resolve))
  bee = new Bee(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, {
    headers: { authorization: 'Bearer t' },
  })
})

beforeEach(() => {
  selectProtocol = true
  upgrade = undefined
  received = []
  onRequest = undefined
  sockets = []
})

afterAll(async () => {
  // Since undici 7.30.4 (Node.js 24.24), the built-in WebSocket keeps the connection open after it rejects a
  // 101 response, as when the node selects no subprotocol, so the server closes what is left.
  for (const client of server.clients) client.terminate()
  await new Promise(resolve => server.close(resolve))
})

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

async function until(condition: () => boolean): Promise<void> {
  const start = Date.now()

  while (!condition()) {
    if (Date.now() - start > 2000) {
      throw new Error('timed out')
    }
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

test('openStream offers the subprotocol and sends the cache option and the request headers', async () => {
  const stream = await bee.chunk.openStream({ cache: false })

  expect(upgrade?.headers['sec-websocket-protocol']).toBe('bee-chunk-stream-v1')
  expect(upgrade?.url).toBe('/chunks/stream?cache=false')
  expect(upgrade?.headers.authorization).toBe('Bearer t')
  await stream.close()
})

test('openStream fails when the node selects no subprotocol (Bee before 2.8.4)', async () => {
  selectProtocol = false

  await expect(bee.chunk.openStream()).rejects.toThrow(/requires Bee 2\.8\.4 or newer/)
})

test('get resolves with the chunk data', async () => {
  const chunk = makeContentAddressedChunk('hello')
  onRequest = ({ reply }) => reply(ChunkStreamStatus.OK, chunk.data)
  const stream = await bee.chunk.openStream()

  expect(hex(await stream.get(chunk.address))).toBe(hex(chunk.data))
  expect(received[0].request).toEqual({ type: 'get', address: chunk.address.toUint8Array(), cache: 0 })
  await stream.close()
})

test('the cache option of get overrides the stream default', async () => {
  onRequest = ({ reply }) => reply(ChunkStreamStatus.OK, new Uint8Array(8))
  const stream = await bee.chunk.openStream({ cache: true })

  await stream.get('11'.repeat(32), { cache: false })
  await stream.get('22'.repeat(32), { cache: true })

  expect(received.map(r => (r.request.type === 'get' ? r.request.cache : undefined))).toEqual([
    ChunkStreamCache.DISABLE,
    ChunkStreamCache.ENABLE,
  ])
  await stream.close()
})

test('replies are matched by address, in any order', async () => {
  const chunks = ['a', 'b', 'c'].map(text => makeContentAddressedChunk(text))
  const stream = await bee.chunk.openStream()
  const results = Promise.all(chunks.map(async chunk => stream.get(chunk.address)))

  await until(() => received.length === 3)
  for (const item of [...received].reverse()) {
    const chunk = chunks.find(c => hex(c.address.toUint8Array()) === hex(item.request.address))
    item.reply(ChunkStreamStatus.OK, chunk?.data)
  }

  expect((await results).map(hex)).toEqual(chunks.map(c => hex(c.data)))
  await stream.close()
})

test('a get and a put of the same address are separate requests', async () => {
  const chunk = makeContentAddressedChunk('both')
  onRequest = ({ request, reply }) => reply(ChunkStreamStatus.OK, request.type === 'get' ? chunk.data : undefined)
  const stream = await bee.chunk.openStream({ postageBatchId: BATCH })

  await Promise.all([stream.get(chunk.address), stream.put(chunk)])

  expect(received.map(r => r.request.type).sort()).toEqual(['get', 'put'])
  await stream.close()
})

test('requests for a chunk that is already waiting share one request', async () => {
  const chunk = makeContentAddressedChunk('once')
  const stream = await bee.chunk.openStream()
  const first = stream.get(chunk.address)
  const second = stream.get(chunk.address)

  await until(() => received.length === 1)
  received[0].reply(ChunkStreamStatus.OK, chunk.data)

  expect(hex(await first)).toBe(hex(await second))
  expect(received).toHaveLength(1)
  await stream.close()
})

test('put sends the stream batch, a batch argument, or a pre-signed stamp', async () => {
  onRequest = ({ reply }) => reply(ChunkStreamStatus.OK)
  const stream = await bee.chunk.openStream({ postageBatchId: BATCH })
  const stamped = makeContentAddressedChunk('stamped')
  const stamper = Stamper.fromBlank(new PrivateKey('11'.repeat(32)), 'dd'.repeat(32), 17)
  const envelope = stamper.stamp(stamped.address.toUint8Array())

  await stream.put(makeContentAddressedChunk('default batch'))
  await stream.put(makeContentAddressedChunk('own batch'), 'ee'.repeat(32))
  await stream.put(stamped, envelope)

  const puts = received.map(r => r.request).filter(r => r.type === 'put')
  expect(puts.map(r => (r.batchId ? hex(r.batchId) : undefined))).toEqual([BATCH, 'ee'.repeat(32), undefined])
  // marshaled stamp: batch ID, index, timestamp, signature
  expect(hex(puts[2].stamp ?? new Uint8Array())).toBe(
    'dd'.repeat(32) + hex(envelope.index) + hex(envelope.timestamp) + envelope.signature.toHex(),
  )
  expect(hex(puts[0].data)).toBe(hex(makeContentAddressedChunk('default batch').data))
  await stream.close()
})

test('chunks from ChunkSplitter can be put as they are', async () => {
  onRequest = ({ reply }) => reply(ChunkStreamStatus.OK)
  const stream = await bee.chunk.openStream({ postageBatchId: BATCH })
  const chunks: SplitChunk[] = []
  const puts: Promise<void>[] = []
  const root = await ChunkSplitter.split(new Uint8Array(5000).fill(9), {
    onChunk: async chunk => {
      chunks.push(chunk)
      puts.push(stream.put(chunk))
    },
  })

  await Promise.all(puts)

  expect(chunks).toHaveLength(3)
  expect(received.map(r => hex(r.request.address)).sort()).toEqual(chunks.map(c => c.address.toHex()).sort())
  expect(received.map(r => hex(r.request.address))).toContain(root.toHex())
  await stream.close()
})

test('no more than maxInFlight requests wait for a reply', async () => {
  const stream = await bee.chunk.openStream({ maxInFlight: 2 })
  const results = Promise.all(['1', '2', '3', '4'].map(async n => stream.get(n.repeat(64))))

  await until(() => received.length === 2)
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(received).toHaveLength(2)
  expect(stream.pending).toBe(4)

  received[0].reply(ChunkStreamStatus.OK, new Uint8Array(8))
  await until(() => received.length === 3)
  received[1].reply(ChunkStreamStatus.OK, new Uint8Array(8))
  await until(() => received.length === 4)
  received[2].reply(ChunkStreamStatus.OK, new Uint8Array(8))
  received[3].reply(ChunkStreamStatus.OK, new Uint8Array(8))

  await expect(results).resolves.toHaveLength(4)
  expect(stream.pending).toBe(0)
  await stream.close()
})

test('a BUSY reply is retried', async () => {
  let attempts = 0
  onRequest = ({ reply }) =>
    ++attempts < 3 ? reply(ChunkStreamStatus.BUSY) : reply(ChunkStreamStatus.OK, new Uint8Array(8))
  const stream = await bee.chunk.openStream()

  await expect(stream.get('ab'.repeat(32))).resolves.toHaveLength(8)
  expect(attempts).toBe(3)
  await stream.close()
})

test('a BUSY reply fails once the retries are used up', async () => {
  onRequest = ({ reply }) => reply(ChunkStreamStatus.BUSY, undefined, 'request queue full')
  const stream = await bee.chunk.openStream({ busyRetries: 1 })

  const error = await stream.get('ab'.repeat(32)).catch(e => e)

  expect(error).toBeInstanceOf(ChunkStreamError)
  expect(error.status).toBe(ChunkStreamStatus.BUSY)
  expect(received).toHaveLength(2)
  await stream.close()
})

test('a failed request rejects with its status and reason, and the stream stays usable', async () => {
  onRequest = ({ request, reply }) =>
    request.address[0] === 0xab
      ? reply(ChunkStreamStatus.NOT_FOUND, undefined, 'chunk not found')
      : reply(ChunkStreamStatus.OK, new Uint8Array(8))
  const stream = await bee.chunk.openStream()

  const error = await stream.get('ab'.repeat(32)).catch(e => e)

  expect(error).toBeInstanceOf(ChunkStreamError)
  expect(error).toMatchObject({
    request: 'get',
    status: ChunkStreamStatus.NOT_FOUND,
    reason: 'chunk not found',
    address: new Reference('ab'.repeat(32)),
  })
  expect(error.message).toBe(`chunk stream get of ${'ab'.repeat(32)} failed: NOT_FOUND: chunk not found`)
  await expect(stream.get('cd'.repeat(32))).resolves.toHaveLength(8)
  await stream.close()
})

test('when the node closes the stream, waiting requests are rejected and closed resolves', async () => {
  const stream = await bee.chunk.openStream()
  const waiting = stream.get('ab'.repeat(32))

  await until(() => received.length === 1)
  sockets[0].close(1001, 'node shutting down')

  await expect(waiting).rejects.toThrow('chunk stream closed (1001 node shutting down) before the node replied')
  await expect(stream.closed).resolves.toEqual({ code: 1001, reason: 'node shutting down' })
  await expect(stream.get('cd'.repeat(32))).rejects.toThrow(BeeError)
})

test('close rejects waiting requests', async () => {
  const stream = await bee.chunk.openStream()
  const waiting = stream.get('ab'.repeat(32))

  await until(() => received.length === 1)
  await expect(stream.close()).resolves.toMatchObject({ code: 1000 })
  await expect(waiting).rejects.toThrow(BeeError)
})

test('invalid arguments are rejected without a request', async () => {
  const stream = await bee.chunk.openStream()

  await expect(stream.get('ab'.repeat(64))).rejects.toThrow(BeeArgumentError)
  await expect(stream.put(makeContentAddressedChunk('no batch'))).rejects.toThrow(BeeArgumentError)
  await expect(stream.put({ ...makeContentAddressedChunk('x'), data: new Uint8Array(4) })).rejects.toThrow(
    BeeArgumentError,
  )
  await expect(bee.chunk.openStream({ maxInFlight: 0 })).rejects.toThrow(BeeArgumentError)
  await expect(bee.chunk.openStream({ busyRetries: -1 })).rejects.toThrow(BeeArgumentError)

  await new Promise(resolve => setTimeout(resolve, 50))
  expect(received).toHaveLength(0)
  await stream.close()
})
