import { createServer, IncomingHttpHeaders, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { Bee, BeeArgumentError } from '../../src'

const originalHash = 'ab'.repeat(32)
const firstResendHash = 'cd'.repeat(32)
const replacementHash = 'ef'.repeat(32)

let server: Server
let bee: Bee
let lastMethod: string | undefined
let lastUrl: string | undefined
let lastHeaders: IncomingHttpHeaders

beforeAll(async () => {
  server = createServer((req, res) => {
    lastMethod = req.method
    lastUrl = req.url
    lastHeaders = req.headers
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        transactionHash: `0x${replacementHash}`,
        nonce: 7,
        previousTransactionHashes: [`0x${originalHash}`, `0x${firstResendHash}`],
      }),
    )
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

test('resend posts to the transaction and returns the replacement with its history', async () => {
  const result = await bee.transaction.resend(originalHash)

  expect(lastMethod).toBe('POST')
  expect(lastUrl).toBe(`/transactions/${originalHash}`)
  expect(result.transactionHash.toHex()).toBe(replacementHash)
  expect(result.nonce).toBe(7)
  expect(result.previousTransactionHashes.map(x => x.toHex())).toEqual([originalHash, firstResendHash])
})

test('resend without options sends no fee headers', async () => {
  await bee.transaction.resend(originalHash)

  expect(lastHeaders['gas-fee-bump-percent']).toBeUndefined()
  expect(lastHeaders['gas-price']).toBeUndefined()
})

test('resend sends the fee bump and gas price headers', async () => {
  await bee.transaction.resend(originalHash, { gasFeeBumpPercent: 30, gasPrice: 3000000000n })

  expect(lastHeaders['gas-fee-bump-percent']).toBe('30')
  expect(lastHeaders['gas-price']).toBe('3000000000')
})

test.each([14, 101, 20.5])('resend rejects fee bump %p without calling the node', async bump => {
  await expect(bee.transaction.resend(originalHash, { gasFeeBumpPercent: bump })).rejects.toThrow(BeeArgumentError)
  expect(lastMethod).toBeUndefined()
})

test('rebroadcast returns the hash of the replacement transaction', async () => {
  const hash = await bee.transaction.rebroadcast(originalHash)

  expect(hash.toHex()).toBe(replacementHash)
})
