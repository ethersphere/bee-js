import { createServer, IncomingHttpHeaders, IncomingMessage, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { Bee, BeeArgumentError, EthAddress, FeedIndex, FeedUploadOptions, PrivateKey, Topic } from '../../src'

const batchId = 'ab'.repeat(32)
const reference = 'cd'.repeat(32)
const signer = new PrivateKey('634fb5a872396d9693e5c9f9d7233cfa93f395c093371017ff44aa9ae6564cdd')
const owner = new EthAddress('8d3766440f0d7b949a5e32995d09619a7f86e632')
const topic = Topic.fromString('feed-lookup-options')

let server: Server
let bee: Bee
let requests: { method: string; url: string; headers: IncomingHttpHeaders; body: Buffer }[]

async function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise(resolve => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks)))
  })
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await readBody(req)
    requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body })

    if (req.method === 'GET' && req.url?.startsWith('/feeds/')) {
      res.writeHead(200, {
        'swarm-feed-index': '0000000000000007',
        'swarm-feed-index-next': '0000000000000008',
        'content-type': 'application/octet-stream',
      })
      res.end(Buffer.from('payload'))

      return
    }

    if (req.method === 'POST') {
      res.writeHead(201, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ reference: 'ef'.repeat(32) }))

      return
    }

    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ code: 404, message: 'not found' }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  bee = new Bee(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
})

beforeEach(() => {
  requests = []
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
})

function query(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url, 'http://localhost').searchParams)
}

test('a feed write stores the at timestamp in the update', async () => {
  const writer = bee.feed.makeWriter(topic, signer)
  await writer.uploadReference(batchId, reference, { index: 0, at: 1700000000 })

  // SOC upload body: span (8 bytes), then the payload: timestamp (8 bytes, big-endian) and reference
  const { body } = requests[requests.length - 1]
  expect(body.readBigUInt64BE(8)).toBe(1700000000n)
  expect(body.subarray(16, 48).toString('hex')).toBe(reference)
})

test('a latest-update read without options sends no lookup parameters', async () => {
  const result = await bee.feed.makeReader(topic, owner).downloadPayload()

  expect(query(requests[0].url)).toEqual({})
  expect(result.payload.toUtf8()).toBe('payload')
  expect(result.feedIndex.toBigInt()).toBe(7n)
})

test.each([
  ['a number', 5, '5'],
  ['a FeedIndex', FeedIndex.fromBigInt(42n), '42'],
  ['0', 0, '0'],
])('downloadPayload sends after given as %s', async (_, after, expected) => {
  await bee.feed.makeReader(topic, owner).downloadPayload({ after })

  expect(query(requests[0].url)).toEqual({ after: expected })
})

test('download sends after, and never the deprecated at', async () => {
  await bee.feed.makeReader(topic, owner).download({ after: 3, at: 1000 })

  expect(query(requests[0].url)).toEqual({ after: '3' })
})

test('downloadReference passes after to the probe request', async () => {
  // the probe succeeds; the following chunk download of update 7 gets a 404 from the stub
  await expect(bee.feed.makeReader(topic, owner).downloadReference({ after: 6 })).rejects.toThrow()

  expect(requests[0].url.startsWith('/feeds/')).toBe(true)
  expect(query(requests[0].url)).toEqual({ after: '6' })
})

test('the probe asks for the root chunk only, as a header', async () => {
  await expect(bee.feed.makeReader(topic, owner).downloadReference()).rejects.toThrow()

  expect(requests[0].url.startsWith('/feeds/')).toBe(true)
  expect(requests[0].headers['swarm-only-root-chunk']).toBe('true')
  expect(query(requests[0].url)).toEqual({})
})

test('a payload read downloads the full content', async () => {
  await bee.feed.makeReader(topic, owner).downloadPayload()

  expect(requests[0].headers['swarm-only-root-chunk']).toBeUndefined()
})

test('rolling feed reads forward at and after, but not client-side options', async () => {
  const reader = bee.rollingFeed.makeReader(topic, owner, 3600)
  await reader.downloadPayload({ after: 2, at: 1000, hasTimestamp: false })

  expect(query(requests[0].url)).toEqual({ after: '2', at: '1000' })
})

test.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])('after %p is rejected without calling the node', async after => {
  await expect(bee.feed.makeReader(topic, owner).downloadPayload({ after })).rejects.toThrow(BeeArgumentError)
  expect(requests).toHaveLength(0)
})

test('feed writes do not accept after', () => {
  const options: FeedUploadOptions = {
    index: 0,
    // @ts-expect-error after only applies to reads
    after: 1,
  }
  expect(options.index).toBe(0)
})
