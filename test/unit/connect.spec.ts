import { createServer, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { Bee, BeeArgumentError, PeerAddress } from '../../src'

const overlay = 'd8'.repeat(32)
const underlay = '/ip4/203.0.113.5/tcp/1634/p2p/QmeypNMzACyMWVk5X5cTNKaKPSyLMxvTd2ofrUH1asACVB'

let server: Server
let bee: Bee
let lastMethod: string | undefined
let lastUrl: string | undefined

beforeAll(async () => {
  server = createServer((req, res) => {
    lastMethod = req.method
    lastUrl = req.url
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ address: overlay }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  bee = new Bee(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
})

beforeEach(() => {
  lastMethod = undefined
  lastUrl = undefined
})

test('connect posts the multiaddress unencoded and returns the overlay', async () => {
  const address = await bee.connectivity.connect(underlay)

  expect(lastMethod).toBe('POST')
  expect(lastUrl).toBe(`/connect${underlay}`)
  expect(address).toBeInstanceOf(PeerAddress)
  expect(address.toHex()).toBe(overlay)
})

test('connect accepts a dns multiaddress', async () => {
  await bee.connectivity.connect('/dns4/bee.example.org/tcp/1634/p2p/QmPeer')

  expect(lastUrl).toBe('/connect/dns4/bee.example.org/tcp/1634/p2p/QmPeer')
})

test.each(['', 'ip4/203.0.113.5/tcp/1634', '/ip4/203.0.113.5/tcp/1634?x=1', '/ip4/203.0.113.5 /tcp/1634', '/a#b'])(
  'connect rejects %p without calling the node',
  async multiaddress => {
    await expect(bee.connectivity.connect(multiaddress)).rejects.toThrow(BeeArgumentError)
    expect(lastMethod).toBeUndefined()
  },
)
