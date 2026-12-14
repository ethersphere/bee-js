import {
  ChunkStreamCache,
  ChunkStreamStatus,
  decodeRequest,
  decodeResponse,
  encodeRequest,
  encodeResponse,
} from '../../src/chunk/stream-proto'

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
const bytes = (value: string) => new Uint8Array(Buffer.from(value, 'hex'))

const ADDRESS = 'aa'.repeat(32)
const BATCH = 'cc'.repeat(32)

test('a get request encodes as Request{Get{Address, Cache}}', () => {
  const encoded = encodeRequest({ type: 'get', address: bytes(ADDRESS), cache: ChunkStreamCache.DISABLE })

  // field 1 (Get), 36 bytes: field 1 (Address), 32 bytes; field 2 (Cache) = 1
  expect(hex(encoded)).toBe(`0a24` + `0a20${ADDRESS}` + `1001`)
})

test('the default cache option is left out', () => {
  const encoded = encodeRequest({ type: 'get', address: bytes(ADDRESS), cache: ChunkStreamCache.DEFAULT })

  expect(hex(encoded)).toBe(`0a22` + `0a20${ADDRESS}`)
})

test('a put request encodes as Request{Put{Address, Data, BatchId}}, without an empty stamp', () => {
  const data = bytes('0300000000000000' + '616263')
  const encoded = encodeRequest({ type: 'put', address: bytes(ADDRESS), data, batchId: bytes(BATCH) })

  // field 2 (Put), 81 bytes: Address (1), Data (2, 11 bytes), BatchId (4)
  expect(hex(encoded)).toBe(`1251` + `0a20${ADDRESS}` + `120b0300000000000000616263` + `2220${BATCH}`)
  expect(decodeRequest(encoded)).toEqual({ type: 'put', address: bytes(ADDRESS), data, batchId: bytes(BATCH) })
})

test('a put request with a 113-byte stamp uses a two-byte length', () => {
  const stamp = new Uint8Array(113).fill(7)
  const encoded = encodeRequest({ type: 'put', address: bytes(ADDRESS), data: new Uint8Array(4104), stamp })
  const decoded = decodeRequest(encoded)

  expect(decoded).toEqual({ type: 'put', address: bytes(ADDRESS), data: new Uint8Array(4104), stamp })
  // the Put body is 34 + (3 + 4104) + (2 + 113) = 4256 bytes: varint 0xa0 0x21
  expect(hex(encoded.subarray(0, 3))).toBe('12a021')
})

test('responses round-trip', () => {
  const get = {
    type: 'get' as const,
    address: bytes(ADDRESS),
    status: ChunkStreamStatus.OK,
    data: bytes('0100000000000000ff'),
    error: '',
  }
  const put = { type: 'put' as const, address: bytes(ADDRESS), status: ChunkStreamStatus.BAD_REQUEST, error: 'nope ✗' }

  expect(decodeResponse(encodeResponse(get))).toEqual(get)
  expect(decodeResponse(encodeResponse(put))).toEqual(put)
})

test('unknown fields are skipped, in the body and around it', () => {
  const body =
    `0a20${ADDRESS}` + // Address
    `1002` + // Status NOT_FOUND
    `4807` + // field 9, varint
    `52020102` + // field 10, bytes
    `5d01020304` + // field 11, fixed32
    `610102030405060708` + // field 12, fixed64
    `2209${Buffer.from('not found').toString('hex')}` // Error
  const message = bytes(`3801` + `0a${(body.length / 2).toString(16)}${body}` + `3802`)

  expect(decodeResponse(message)).toEqual({
    type: 'get',
    address: bytes(ADDRESS),
    status: ChunkStreamStatus.NOT_FOUND,
    error: 'not found',
  })
})

test.each([
  ['an empty message', ''],
  ['a message without a body', '3801'],
  ['a truncated body', '0a24' + '0a20' + 'aa'],
  ['a truncated varint', '0a8080'],
  ['an unsupported wire type', '0b'],
])('%s is rejected', (_, message) => {
  expect(() => decodeResponse(bytes(message))).toThrow()
})
