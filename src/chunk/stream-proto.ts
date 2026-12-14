/**
 * Protobuf encoding of the `/chunks/stream` messages, as defined by Bee's `pkg/api/pb/chunkstream.proto`.
 *
 * Written by hand because the protocol has only a few small messages. Decoding skips unknown fields,
 * so fields added by newer Bee versions are ignored.
 */

/**
 * Status of a reply on the chunk stream.
 */
export enum ChunkStreamStatus {
  /** Never sent by Bee. */
  UNSPECIFIED = 0,
  OK = 1,
  /** The node does not have the chunk and the peers it asked did not return it. The chunk may still exist. */
  NOT_FOUND = 2,
  ERROR = 3,
  BAD_REQUEST = 4,
  /** The node's request queue is full. Retry with backoff. */
  BUSY = 5,
  /** The node ran out of peers to ask. The chunk may or may not exist. */
  UNAVAILABLE = 6,
}

export enum ChunkStreamCache {
  DEFAULT = 0,
  DISABLE = 1,
  ENABLE = 2,
}

export type ChunkStreamRequestType = 'get' | 'put'

export interface ChunkStreamGetRequest {
  type: 'get'
  address: Uint8Array
  cache: ChunkStreamCache
}

export interface ChunkStreamPutRequest {
  type: 'put'
  address: Uint8Array
  data: Uint8Array
  stamp?: Uint8Array
  batchId?: Uint8Array
}

export type ChunkStreamRequest = ChunkStreamGetRequest | ChunkStreamPutRequest

export interface ChunkStreamResponse {
  type: ChunkStreamRequestType
  address: Uint8Array
  status: ChunkStreamStatus
  /** Chunk data, set on a successful `get` reply. */
  data?: Uint8Array
  error: string
}

const WIRE_VARINT = 0
const WIRE_FIXED64 = 1
const WIRE_BYTES = 2
const WIRE_FIXED32 = 5

// Field numbers of the oneof bodies, shared by Request and Response.
const FIELD_GET = 1
const FIELD_PUT = 2

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function encodeVarint(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`cannot encode ${value} as a varint`)
  }

  const bytes: number[] = []

  while (value >= 0x80) {
    bytes.push((value % 0x80) | 0x80)
    value = Math.floor(value / 0x80)
  }
  bytes.push(value)

  return new Uint8Array(bytes)
}

function concat(parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
  let offset = 0

  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }

  return result
}

function key(field: number, wireType: number): Uint8Array {
  return encodeVarint(field * 8 + wireType)
}

/** A length-delimited field. Empty values are left out, as proto3 does. */
function bytesField(field: number, value: Uint8Array | undefined): Uint8Array[] {
  if (!value || value.length === 0) {
    return []
  }

  return [key(field, WIRE_BYTES), encodeVarint(value.length), value]
}

/** A varint field. Zero is left out, as proto3 does. */
function varintField(field: number, value: number): Uint8Array[] {
  if (value === 0) {
    return []
  }

  return [key(field, WIRE_VARINT), encodeVarint(value)]
}

function stringField(field: number, value: string): Uint8Array[] {
  return bytesField(field, textEncoder.encode(value))
}

function body(field: number, message: Uint8Array[]): Uint8Array {
  // An empty message is still sent, so the oneof is set.
  const encoded = concat(message)

  return concat([key(field, WIRE_BYTES), encodeVarint(encoded.length), encoded])
}

/**
 * Encodes a `Request` message.
 */
export function encodeRequest(request: ChunkStreamRequest): Uint8Array {
  if (request.type === 'get') {
    return body(FIELD_GET, [...bytesField(1, request.address), ...varintField(2, request.cache)])
  }

  return body(FIELD_PUT, [
    ...bytesField(1, request.address),
    ...bytesField(2, request.data),
    ...bytesField(3, request.stamp),
    ...bytesField(4, request.batchId),
  ])
}

/**
 * Encodes a `Response` message. Bee sends these; bee-js only needs it for tests.
 */
export function encodeResponse(response: ChunkStreamResponse): Uint8Array {
  if (response.type === 'get') {
    return body(FIELD_GET, [
      ...bytesField(1, response.address),
      ...varintField(2, response.status),
      ...bytesField(3, response.data),
      ...stringField(4, response.error),
    ])
  }

  return body(FIELD_PUT, [
    ...bytesField(1, response.address),
    ...varintField(2, response.status),
    ...stringField(3, response.error),
  ])
}

class Reader {
  private position = 0

  constructor(private readonly buffer: Uint8Array) {}

  get done(): boolean {
    return this.position >= this.buffer.length
  }

  varint(): number {
    let result = 0
    let multiplier = 1

    for (let i = 0; i < 10; i++) {
      const byte = this.buffer[this.position++]

      if (byte === undefined) {
        throw new Error('truncated varint')
      }
      result += (byte & 0x7f) * multiplier

      if ((byte & 0x80) === 0) {
        return result
      }
      multiplier *= 0x80
    }

    throw new Error('varint is too long')
  }

  bytes(): Uint8Array {
    const length = this.varint()

    return this.take(length)
  }

  skip(wireType: number): void {
    switch (wireType) {
      case WIRE_VARINT:
        this.varint()
        break
      case WIRE_FIXED64:
        this.take(8)
        break
      case WIRE_BYTES:
        this.bytes()
        break
      case WIRE_FIXED32:
        this.take(4)
        break
      default:
        throw new Error(`unsupported wire type ${wireType}`)
    }
  }

  /** Reads a field key, returning its field number and wire type. */
  key(): [number, number] {
    const value = this.varint()

    return [Math.floor(value / 8), value % 8]
  }

  private take(length: number): Uint8Array {
    if (this.position + length > this.buffer.length) {
      throw new Error('truncated field')
    }
    const value = this.buffer.slice(this.position, this.position + length)
    this.position += length

    return value
  }
}

/**
 * Reads the body of a oneof message. Returns the field number and the encoded body.
 * As in protobuf, the last body wins when several are present.
 */
function readBody(message: Uint8Array): [number, Uint8Array] {
  const reader = new Reader(message)
  let result: [number, Uint8Array] | undefined

  while (!reader.done) {
    const [field, wireType] = reader.key()

    if ((field === FIELD_GET || field === FIELD_PUT) && wireType === WIRE_BYTES) {
      result = [field, reader.bytes()]
    } else {
      reader.skip(wireType)
    }
  }

  if (!result) {
    throw new Error('message has no body')
  }

  return result
}

/**
 * Decodes a `Request` message. Bee receives these; bee-js only needs it for tests.
 */
export function decodeRequest(message: Uint8Array): ChunkStreamRequest {
  const [field, encoded] = readBody(message)
  const reader = new Reader(encoded)

  if (field === FIELD_GET) {
    const request: ChunkStreamGetRequest = { type: 'get', address: new Uint8Array(), cache: ChunkStreamCache.DEFAULT }

    while (!reader.done) {
      const [number, wireType] = reader.key()

      if (number === 1 && wireType === WIRE_BYTES) request.address = reader.bytes()
      else if (number === 2 && wireType === WIRE_VARINT) request.cache = reader.varint()
      else reader.skip(wireType)
    }

    return request
  }

  const request: ChunkStreamPutRequest = { type: 'put', address: new Uint8Array(), data: new Uint8Array() }

  while (!reader.done) {
    const [number, wireType] = reader.key()

    if (number === 1 && wireType === WIRE_BYTES) request.address = reader.bytes()
    else if (number === 2 && wireType === WIRE_BYTES) request.data = reader.bytes()
    else if (number === 3 && wireType === WIRE_BYTES) request.stamp = reader.bytes()
    else if (number === 4 && wireType === WIRE_BYTES) request.batchId = reader.bytes()
    else reader.skip(wireType)
  }

  return request
}

/**
 * Decodes a `Response` message. Throws on malformed input.
 */
export function decodeResponse(message: Uint8Array): ChunkStreamResponse {
  const [field, encoded] = readBody(message)
  const reader = new Reader(encoded)
  const response: ChunkStreamResponse = {
    type: field === FIELD_GET ? 'get' : 'put',
    address: new Uint8Array(),
    status: ChunkStreamStatus.UNSPECIFIED,
    error: '',
  }
  // GetResponse carries Data in field 3 and Error in field 4; PutResponse has Error in field 3.
  const errorField = response.type === 'get' ? 4 : 3

  while (!reader.done) {
    const [number, wireType] = reader.key()

    if (number === 1 && wireType === WIRE_BYTES) response.address = reader.bytes()
    else if (number === 2 && wireType === WIRE_VARINT) response.status = reader.varint()
    else if (number === 3 && wireType === WIRE_BYTES && response.type === 'get') response.data = reader.bytes()
    else if (number === errorField && wireType === WIRE_BYTES) response.error = textDecoder.decode(reader.bytes())
    else reader.skip(wireType)
  }

  return response
}
