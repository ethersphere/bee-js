import { PrivateKey, Topic } from '@ethersphere/core-sdk'
import { mocked } from '../mocks'

const BATCH_ID = 'b'.repeat(64)
const REFERENCE = 'a'.repeat(64)

test('pssSend sends the recipient as a compressed hex public key', async () => {
  const recipient = new PrivateKey('11'.repeat(32)).publicKey()
  const topic = Topic.fromString('pss-test')

  const calls = await mocked(
    async bee => {
      await bee.messaging.pssSend(BATCH_ID, topic, 'ab', 'hello', recipient)
    },
    { [`POST /pss/send/${topic.toHex()}/ab?recipient=${recipient.toCompressedHex()}`]: { body: '' } },
  )

  expect(calls[0].url).toBe(`/pss/send/${topic.toHex()}/ab?recipient=${recipient.toCompressedHex()}`)
})

test('pssSend accepts the recipient as a hex string', async () => {
  const recipient = new PrivateKey('11'.repeat(32)).publicKey()
  const topic = Topic.fromString('pss-test')

  const calls = await mocked(
    async bee => {
      await bee.messaging.pssSend(BATCH_ID, topic, 'ab', 'hello', recipient.toCompressedHex())
    },
    { [`POST /pss/send/${topic.toHex()}/ab?recipient=${recipient.toCompressedHex()}`]: { body: '' } },
  )

  expect(calls[0].url).toContain(`recipient=${recipient.toCompressedHex()}`)
})

test('pssSend without a recipient sends no recipient parameter', async () => {
  const topic = Topic.fromString('pss-test')

  const calls = await mocked(
    async bee => {
      await bee.messaging.pssSend(BATCH_ID, topic, 'ab', 'hello')
    },
    { [`POST /pss/send/${topic.toHex()}/ab`]: { body: '' } },
  )

  expect(calls[0].url).toBe(`/pss/send/${topic.toHex()}/ab`)
})

test('timeoutMs is sent as a duration in milliseconds', async () => {
  const calls = await mocked(
    async bee => {
      await bee.data.download(REFERENCE, { timeoutMs: 1000 })
    },
    { [`GET /bytes/${REFERENCE}`]: { body: 'hello' } },
  )

  expect(calls[0].headers['swarm-chunk-retrieval-timeout']).toBe('1000ms')
})
