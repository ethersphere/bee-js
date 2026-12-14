import { createServer, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { Bee, BeeResponseError, FeedIndex, NULL_TOPIC } from '../../src'

const owner = '8d3766440f0d7b949a5e32995d09619a7f86e632'

let server: Server
let bee: Bee
let status: number
let requestedPaths: string[]

beforeAll(async () => {
  server = createServer((req, res) => {
    requestedPaths.push(new URL(req.url ?? '/', 'http://localhost').pathname)
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ code: status, message: 'no usable peer was available' }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  bee = new Bee(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
})

beforeEach(() => {
  requestedPaths = []
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
})

describe.each([404, 500, 503])('bee-js/1306 - feed.isRetrievable returns false when Bee answers %i', code => {
  beforeEach(() => {
    status = code
  })

  test('for the latest update', async () => {
    await expect(bee.feed.isRetrievable(owner, NULL_TOPIC)).resolves.toBe(false)
    expect(requestedPaths[0]).toMatch(/^\/feeds\//)
  })

  test('for the updates up to an index', async () => {
    await expect(bee.feed.isRetrievable(owner, NULL_TOPIC, FeedIndex.fromBigInt(2n))).resolves.toBe(false)
    expect(requestedPaths).toHaveLength(3)
    expect(requestedPaths.every(path => path.startsWith('/chunks/'))).toBe(true)
  })
})

describe.each([400, 401, 502])('bee-js/1306 - feed.isRetrievable rethrows when Bee answers %i', code => {
  beforeEach(() => {
    status = code
  })

  test('for the latest update', async () => {
    await expect(bee.feed.isRetrievable(owner, NULL_TOPIC)).rejects.toBeInstanceOf(BeeResponseError)
  })

  test('for the updates up to an index', async () => {
    await expect(bee.feed.isRetrievable(owner, NULL_TOPIC, FeedIndex.fromBigInt(0n))).rejects.toBeInstanceOf(
      BeeResponseError,
    )
  })
})
