import { createServer, IncomingHttpHeaders, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { Bee, Duration, FeePriority, Size } from '../../src'

const transactionHash = 'ab'.repeat(32)
const batchID = 'cd'.repeat(32)
const peer = 'ef'.repeat(32)

let server: Server
let bee: Bee
let lastHeaders: IncomingHttpHeaders
let transactionFeePriority: string | undefined

function json(res: import('node:http').ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? ''

    if (url.startsWith('/chainstate')) {
      return json(res, 200, { block: 1, chainTip: 1, totalAmount: '0', currentPrice: '1' })
    }

    if (url === `/transactions/${transactionHash}`) {
      return json(res, 200, {
        transactionHash: `0x${transactionHash}`,
        to: '0x0000000000000000000000000000000000000000',
        nonce: 1,
        gasPrice: '1',
        gasLimit: 21000,
        data: '',
        created: '2026-12-03T00:00:00Z',
        description: 'test',
        value: '0',
        ...(transactionFeePriority ? { feePriority: transactionFeePriority } : {}),
      })
    }

    lastHeaders = req.headers

    if (url.startsWith('/stamps')) {
      return json(res, 201, { batchID, txHash: transactionHash })
    }

    return json(res, 200, { transactionHash: `0x${transactionHash}`, txHash: `0x${transactionHash}` })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  bee = new Bee(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
})

test('stamp.create sends the fee priority', async () => {
  await bee.stamp.create('1000000000', 17, { feePriority: 'aggressive', waitForUsable: false })

  expect(lastHeaders['fee-priority']).toBe('aggressive')
})

test('stamp.create without a fee priority sends no fee priority header', async () => {
  await bee.stamp.create('1000000000', 17, { waitForUsable: false })

  expect(lastHeaders['fee-priority']).toBeUndefined()
})

test('storage.buy passes the fee priority through', async () => {
  await bee.storage.buy(Size.fromGigabytes(1), Duration.fromDays(30), { feePriority: 'low', waitForUsable: false })

  expect(lastHeaders['fee-priority']).toBe('low')
})

test('cheque.cashoutLast sends the fee priority', async () => {
  await bee.cheque.cashoutLast(peer, { feePriority: 'market' })

  expect(lastHeaders['fee-priority']).toBe('market')
})

test('stake.deposit sends the fee priority', async () => {
  await bee.stake.deposit('100000000000000000', { feePriority: 'low' })

  expect(lastHeaders['fee-priority']).toBe('low')
})

test('an unknown fee priority is rejected before calling the node', async () => {
  lastHeaders = {}

  await expect(bee.stake.deposit('1', { feePriority: 'urgent' as FeePriority })).rejects.toThrow()
  expect(lastHeaders['fee-priority']).toBeUndefined()
})

test('transaction.get exposes the fee priority that priced the transaction', async () => {
  transactionFeePriority = 'market'

  expect((await bee.transaction.get(transactionHash)).feePriority).toBe('market')
})

test('transaction.get leaves the fee priority unset when the node omits it', async () => {
  transactionFeePriority = undefined

  expect((await bee.transaction.get(transactionHash)).feePriority).toBeUndefined()
})
