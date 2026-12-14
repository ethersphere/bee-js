import { BatchId, Reference } from '@ethersphere/core-sdk'
import type { Chunk as ContentAddressedChunk, SplitChunk } from '@ethersphere/core-sdk'
import type { EnvelopeWithBatchId } from '../types/index.js'
import { BeeArgumentError, BeeError } from '../utils/error.js'
import { isEnvelopeWithBatchId } from '../utils/headers.js'
import { convertEnvelopeToMarshaledStamp } from '../utils/stamps.js'
import { openWebSocket } from '../utils/websocket.js'
import type { SingleOwnerChunk } from './soc.js'
import {
  ChunkStreamCache,
  ChunkStreamRequestType,
  ChunkStreamResponse,
  ChunkStreamStatus,
  decodeResponse,
  encodeRequest,
} from './stream-proto.js'

export { ChunkStreamStatus } from './stream-proto.js'

/**
 * WebSocket subprotocol of the `/chunks/stream` protocol. Bee nodes older than 2.8.4 serve an
 * upload-only stream on the same path and do not select it.
 */
export const CHUNK_STREAM_SUBPROTOCOL = 'bee-chunk-stream-v1'

const CHUNK_STREAM_ENDPOINT = 'chunks/stream'
const ADDRESS_LENGTH = 32
const SPAN_LENGTH = 8
// A Single Owner Chunk: identifier (32) || signature (65) || span (8) || payload (up to 4096)
const MAX_CHUNK_DATA_LENGTH = 32 + 65 + SPAN_LENGTH + 4096
const DEFAULT_MAX_IN_FLIGHT = 64
// Bee answers BUSY once its queue of 1024 requests per type is full.
const MAX_IN_FLIGHT = 1024
const DEFAULT_BUSY_RETRIES = 5
const BUSY_RETRY_BASE_DELAY_MS = 100
const NORMAL_CLOSURE = 1000

export interface ChunkStreamOptions {
  /**
   * Postage batch used by {@link ChunkStream.put} when it is called without a stamp.
   *
   * It is sent with every upload request rather than as a connection header, so it works the
   * same way in browsers, which cannot set WebSocket headers.
   */
  postageBatchId?: BatchId | Uint8Array | string

  /**
   * Whether the node caches the chunks it retrieves from the network for {@link ChunkStream.get}.
   * Defaults to the node's default (`true`). Can be overridden per request.
   */
  cache?: boolean

  /**
   * Maximum number of requests waiting for a reply. Further requests are queued in bee-js and
   * sent as replies arrive. Defaults to 64, at most 1024.
   */
  maxInFlight?: number

  /**
   * How many times a request answered with {@link ChunkStreamStatus.BUSY} is sent again, with an
   * exponential backoff starting at 100 ms. Defaults to 5.
   */
  busyRetries?: number
}

export interface ChunkStreamGetOptions {
  /**
   * Whether the node caches the chunk if it retrieves it from the network. Overrides the
   * stream's `cache` option.
   */
  cache?: boolean
}

export interface ChunkStreamCloseEvent {
  code: number
  reason: string
}

/**
 * A `get` or `put` answered with a status other than {@link ChunkStreamStatus.OK}.
 */
export class ChunkStreamError extends BeeError {
  public constructor(
    public readonly request: 'get' | 'put',
    public readonly address: Reference,
    public readonly status: ChunkStreamStatus,
    public readonly reason: string,
  ) {
    super(
      `chunk stream ${request} of ${address.toHex()} failed: ${ChunkStreamStatus[status] ?? status}` +
        (reason ? `: ${reason}` : ''),
    )
    this.name = 'ChunkStreamError'
  }
}

interface PendingRequest {
  type: ChunkStreamRequestType
  address: Reference
  frame: Uint8Array
  sent: boolean
  attempts: number
  timer?: ReturnType<typeof setTimeout>
  promise: Promise<Uint8Array | void>
  resolve: (value: Uint8Array | void) => void
  reject: (reason: Error) => void
}

/**
 * Opens a chunk stream on a Bee node. Use `bee.chunk.openStream` instead.
 *
 * @internal
 */
export async function openChunkStream(
  url: string,
  headers: Record<string, string> | undefined,
  options: ChunkStreamOptions = {},
): Promise<ChunkStream> {
  validateOptions(options)

  const query = options.cache === undefined ? '' : `?cache=${options.cache}`
  const streamUrl = `${url.replace(/^http/i, 'ws')}/${CHUNK_STREAM_ENDPOINT}${query}`
  const ws = openWebSocket(streamUrl, [CHUNK_STREAM_SUBPROTOCOL], headers)
  ws.binaryType = 'arraybuffer'

  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = event => {
      const message = (event as { message?: string }).message

      reject(new BeeError(`chunk stream: could not connect${message ? `: ${message}` : ''}${hint(message)}`))
    }
    ws.onclose = event => reject(new BeeError(`chunk stream: connection closed during the handshake (${event.code})`))
  })

  // Some WebSocket clients connect even though the node selected no subprotocol. Such a node is
  // older than 2.8.4 and would stamp and push every request as a chunk, so nothing may be sent.
  if (ws.protocol !== CHUNK_STREAM_SUBPROTOCOL) {
    ws.close(NORMAL_CLOSURE)
    throw new BeeError(`chunk stream: the node does not support ${CHUNK_STREAM_SUBPROTOCOL}${hint('subprotocol')}`)
  }

  return new ChunkStream(ws, options)
}

// The WebSocket in Node.js 24 and browsers gives no reason for a failed handshake, so an old node
// cannot be told apart from an unreachable one.
function hint(message: string | undefined): string {
  if (!message) {
    return '. Check that the node is reachable; the chunk stream requires Bee 2.8.4 or newer.'
  }

  return message.includes('protocol') ? '. The chunk stream requires Bee 2.8.4 or newer.' : ''
}

function validateOptions(options: ChunkStreamOptions): void {
  const { maxInFlight, busyRetries } = options

  if (maxInFlight !== undefined && (!Number.isInteger(maxInFlight) || maxInFlight < 1 || maxInFlight > MAX_IN_FLIGHT)) {
    throw new BeeArgumentError(`maxInFlight must be an integer from 1 to ${MAX_IN_FLIGHT}`, maxInFlight)
  }

  if (busyRetries !== undefined && (!Number.isInteger(busyRetries) || busyRetries < 0)) {
    throw new BeeArgumentError('busyRetries must be a non-negative integer', busyRetries)
  }
}

/**
 * A WebSocket connection to a Bee node's `/chunks/stream` endpoint, over which chunk downloads and
 * uploads are pipelined. Requires Bee 2.8.4 or newer.
 *
 * Requests are matched to replies by chunk address. A second request of the same type for a chunk
 * that is still waiting for its reply shares the first request's result.
 *
 * Open one with `bee.chunk.openStream`.
 */
export class ChunkStream {
  /**
   * Resolves when the connection is closed, by either side.
   */
  readonly closed: Promise<ChunkStreamCloseEvent>

  private readonly requests = new Map<string, PendingRequest>()
  private readonly queue: PendingRequest[] = []
  private readonly maxInFlight: number
  private readonly busyRetries: number
  private readonly postageBatchId?: BatchId
  private inFlight = 0
  private isClosed = false
  private resolveClosed!: (event: ChunkStreamCloseEvent) => void

  /**
   * @internal
   */
  public constructor(
    private readonly ws: WebSocket,
    options: ChunkStreamOptions,
  ) {
    this.maxInFlight = options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT
    this.busyRetries = options.busyRetries ?? DEFAULT_BUSY_RETRIES
    this.postageBatchId = options.postageBatchId === undefined ? undefined : new BatchId(options.postageBatchId)
    this.closed = new Promise(resolve => (this.resolveClosed = resolve))

    ws.onmessage = event => this.onMessage(event.data)
    ws.onerror = () => {
      // The close event that follows rejects the pending requests.
    }
    ws.onclose = event => this.onClose({ code: event.code, reason: String(event.reason ?? '') })
  }

  /**
   * Number of requests that are queued or waiting for a reply.
   */
  get pending(): number {
    return this.requests.size
  }

  /**
   * Downloads a chunk by its address.
   *
   * Encrypted references (64 bytes) are not supported: get the chunk by its 32-byte address and
   * decrypt it.
   *
   * @param address Address of the chunk.
   * @returns The chunk data: span and payload for a content addressed chunk, or the full data of a
   * single owner chunk.
   * @throws {@link ChunkStreamError} when the node answers with a status other than `OK`, for
   * example `NOT_FOUND`.
   */
  async get(address: Reference | Uint8Array | string, options?: ChunkStreamGetOptions): Promise<Uint8Array> {
    const reference = new Reference(address)

    if (reference.length !== ADDRESS_LENGTH) {
      throw new BeeArgumentError('chunk stream get needs a 32-byte chunk address', address)
    }

    let cache = ChunkStreamCache.DEFAULT

    if (options?.cache !== undefined) {
      cache = options.cache ? ChunkStreamCache.ENABLE : ChunkStreamCache.DISABLE
    }

    return this.request('get', reference, () =>
      encodeRequest({ type: 'get', address: reference.toUint8Array(), cache }),
    ) as Promise<Uint8Array>
  }

  /**
   * Uploads a chunk. Resolves once the node has pushed the chunk to the network: uploads on the
   * stream are always direct.
   *
   * @param chunk A content addressed chunk, a single owner chunk, or a chunk from `ChunkSplitter`.
   * @param stamp Postage batch ID to stamp the chunk with, or an envelope created with
   * `bee.createEnvelope` or a `Stamper`. Defaults to the stream's `postageBatchId`.
   * @throws {@link ChunkStreamError} when the node answers with a status other than `OK`.
   */
  async put(
    chunk: ContentAddressedChunk | SingleOwnerChunk | SplitChunk,
    stamp?: EnvelopeWithBatchId | BatchId | Uint8Array | string,
  ): Promise<void> {
    const address = new Reference(chunk.address)
    const data = chunk.data

    if (address.length !== ADDRESS_LENGTH) {
      throw new BeeArgumentError('chunk stream put needs a 32-byte chunk address', chunk.address)
    }

    if (data.length < SPAN_LENGTH || data.length > MAX_CHUNK_DATA_LENGTH) {
      throw new BeeArgumentError(
        `chunk data must be from ${SPAN_LENGTH} to ${MAX_CHUNK_DATA_LENGTH} bytes long`,
        data.length,
      )
    }

    const stampOrBatch = stamp ?? this.postageBatchId

    if (stampOrBatch === undefined) {
      throw new BeeArgumentError('put needs a stamp or a batch, or a stream opened with postageBatchId', stamp)
    }

    const isEnvelope = isEnvelopeWithBatchId(stampOrBatch)
    const encode = () =>
      encodeRequest({
        type: 'put',
        address: address.toUint8Array(),
        data,
        stamp: isEnvelope ? convertEnvelopeToMarshaledStamp(stampOrBatch).toUint8Array() : undefined,
        batchId: isEnvelope ? undefined : new BatchId(stampOrBatch).toUint8Array(),
      })

    await this.request('put', address, encode)
  }

  /**
   * Closes the connection. Requests without a reply are rejected.
   */
  async close(): Promise<ChunkStreamCloseEvent> {
    if (!this.isClosed) {
      this.ws.close(NORMAL_CLOSURE)
    }

    return this.closed
  }

  private async request(
    type: ChunkStreamRequestType,
    address: Reference,
    encode: () => Uint8Array,
  ): Promise<Uint8Array | void> {
    if (this.isClosed || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new BeeError('chunk stream is closed'))
    }

    const key = `${type}:${address.toHex()}`
    const existing = this.requests.get(key)

    if (existing) {
      return existing.promise
    }

    let resolve!: PendingRequest['resolve']
    let reject!: PendingRequest['reject']
    const promise = new Promise<Uint8Array | void>((res, rej) => {
      resolve = res
      reject = rej
    })
    const request: PendingRequest = {
      type,
      address,
      frame: encode(),
      sent: false,
      attempts: 0,
      promise,
      resolve,
      reject,
    }

    this.requests.set(key, request)
    this.queue.push(request)
    this.pump()

    return promise
  }

  private pump(): void {
    while (this.inFlight < this.maxInFlight && this.queue.length > 0 && !this.isClosed) {
      const request = this.queue.shift() as PendingRequest
      request.sent = true
      this.inFlight++
      this.ws.send(request.frame)
    }
  }

  private onMessage(data: unknown): void {
    if (!(data instanceof ArrayBuffer)) {
      return
    }

    let response: ChunkStreamResponse

    try {
      response = decodeResponse(new Uint8Array(data))
    } catch {
      // 1002: protocol error
      this.ws.close(1002, 'malformed reply')

      return
    }

    const key = `${response.type}:${new Reference(response.address).toHex()}`
    const request = this.requests.get(key)

    if (!request || !request.sent || request.timer) {
      return
    }

    if (response.status === ChunkStreamStatus.BUSY && request.attempts < this.busyRetries) {
      const delay = BUSY_RETRY_BASE_DELAY_MS * 2 ** request.attempts
      request.attempts++
      request.timer = setTimeout(() => {
        request.timer = undefined

        if (!this.isClosed) {
          this.ws.send(request.frame)
        }
      }, delay)

      return
    }

    this.requests.delete(key)
    this.inFlight--

    if (response.status === ChunkStreamStatus.OK) {
      request.resolve(request.type === 'get' ? (response.data ?? new Uint8Array()) : undefined)
    } else {
      request.reject(new ChunkStreamError(request.type, request.address, response.status, response.error))
    }

    this.pump()
  }

  private onClose(event: ChunkStreamCloseEvent): void {
    if (this.isClosed) {
      return
    }
    this.isClosed = true

    const reason = `chunk stream closed (${event.code}${event.reason ? ` ${event.reason}` : ''}) before the node replied`

    for (const request of this.requests.values()) {
      clearTimeout(request.timer)
      request.reject(new BeeError(reason))
    }
    this.requests.clear()
    this.queue.length = 0
    this.inFlight = 0
    this.resolveClosed(event)
  }
}
