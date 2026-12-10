import { Strings, Types } from '../../vendor/cafe-utility'
import { Bytes, ChunkSplitter, Stamper } from '@ethersphere/core-sdk'
import { makeBee } from '../utils'

test('Stamper utilization state', async () => {
  const bee = makeBee()

  const stamper = Stamper.fromBlank(
    Types.asString(process.env.JEST_BEE_SIGNER),
    Types.asString(process.env.JEST_EXTERNAL_BATCH_ID),
    17,
  )

  const payload = Bytes.fromUtf8(
    `Hello, client side stamper! This is a unique test payload: ${Strings.randomAlphanumeric(32)}`,
  )

  const tree = new ChunkSplitter({
    onChunk: async ({ address, data }) => {
      await bee.chunk.upload(stamper.stamp(address.toUint8Array()), data)
    },
  })
  await tree.append(payload.toUint8Array())
  const address = await tree.finalize()

  const state = stamper.getState()
  expect(state).toHaveLength(65536)
  expect(state.reduce((a, b) => a + b)).toBe(1)

  const nextStamper = Stamper.fromState(
    Types.asString(process.env.JEST_BEE_SIGNER),
    Types.asString(process.env.JEST_EXTERNAL_BATCH_ID),
    state,
    17,
  )

  nextStamper.stamp(address.toUint8Array())
  expect(() => nextStamper.stamp(address.toUint8Array())).toThrow('Stamper#stamp bucket is full')

  const data = await bee.data.download(address)
  expect(data.toUtf8()).toEqual(payload.toUtf8())
})
