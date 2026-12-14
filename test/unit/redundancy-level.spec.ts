import { createServer, IncomingHttpHeaders, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { Bee, RedundancyLevel } from '../../src'

const batchId = 'ab'.repeat(32)
const reference = 'cd'.repeat(32)

let server: Server
let bee: Bee
let lastHeaders: IncomingHttpHeaders

beforeAll(async () => {
  server = createServer((req, res) => {
    lastHeaders = req.headers
    req.resume()
    req.on('end', () => {
      res.writeHead(201, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ reference }))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  bee = new Bee(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
})

test('an upload without redundancyLevel sends no redundancy header', async () => {
  await bee.data.upload(batchId, 'payload')

  expect(lastHeaders['swarm-redundancy-level']).toBeUndefined()
})

test('RedundancyLevel.OFF is sent explicitly', async () => {
  await bee.data.upload(batchId, 'payload', { redundancyLevel: RedundancyLevel.OFF })

  expect(lastHeaders['swarm-redundancy-level']).toBe('0')
})

test.each([
  [RedundancyLevel.MEDIUM, '1'],
  [RedundancyLevel.PARANOID, '4'],
])('redundancy level %p is sent as %p', async (redundancyLevel, header) => {
  await bee.data.upload(batchId, 'payload', { redundancyLevel })

  expect(lastHeaders['swarm-redundancy-level']).toBe(header)
})
