import { ActReference as CoreActReference, Bytes } from '@ethersphere/core-sdk'
import { ActReference, BeeError, MantarayNode } from '../../src'
import { toReferenceOrActReference } from '../../src/utils/act-reference'
import { Strings } from '../../vendor/cafe-utility'
import { mocked } from '../mocks'

const BATCH_ID = 'b'.repeat(64)
const BODY = new Uint8Array(64).fill(0xab)
const NONCE = new Uint8Array(16).fill(0xcd)
const V1 = Bytes.concat(BODY, NONCE, new Uint8Array([0x10]))
const V1_HEX = new Bytes(V1).toHex()

test('exports the core-sdk ActReference', () => {
  expect(ActReference).toBe(CoreActReference)
})

describe('toReferenceOrActReference', () => {
  test('parses 32 and 64 byte references as Reference', () => {
    for (const hex of [Strings.randomHex(64), Strings.randomHex(128)]) {
      const reference = toReferenceOrActReference(hex)

      expect(reference).not.toBeInstanceOf(ActReference)
      expect(reference.toHex()).toBe(hex)
    }
  })

  test('parses 81 byte references as ActReference', () => {
    expect(toReferenceOrActReference(V1_HEX)).toBeInstanceOf(ActReference)
  })

  test('rejects anything else', () => {
    expect(() => toReferenceOrActReference(Strings.randomHex(66))).toThrow()
  })
})

describe('ACT references through the API', () => {
  test('returns an ActReference and the forced encryption flag from an ACT upload', async () => {
    let result
    await mocked(
      async bee => {
        result = await bee.data.upload(BATCH_ID, 'hello', { act: true })
      },
      {
        'POST /bytes': {
          body: JSON.stringify({ reference: V1_HEX }),
          headers: { 'swarm-encryption-forced': 'true', 'swarm-act-history-address': Strings.randomHex(64) },
        },
      },
    )

    expect(result!.reference).toBeInstanceOf(ActReference)
    expect(result!.reference.toHex()).toBe(V1_HEX)
    expect(result!.encryptionForced).toBe(true)
  })

  test('reports no forced encryption when Bee does not send the header', async () => {
    let result
    await mocked(
      async bee => {
        result = await bee.data.upload(BATCH_ID, 'hello')
      },
      { 'POST /bytes': { body: JSON.stringify({ reference: Strings.randomHex(64) }) } },
    )

    expect(result!.reference).not.toBeInstanceOf(ActReference)
    expect(result!.encryptionForced).toBe(false)
  })

  test('downloads with an 81 byte reference', async () => {
    const calls = await mocked(async bee => {
      await bee.data.download(V1_HEX).catch(() => undefined)
      await bee.file.download(V1_HEX).catch(() => undefined)
    }, {})

    expect(calls.map(call => call.url)).toEqual([`/bytes/${V1_HEX}`, `/bzz/${V1_HEX}/`])
  })

  test('returns the grantee list reference as an ActReference and accepts it back', async () => {
    let created
    const calls = await mocked(
      async bee => {
        created = await bee.grantee.create(BATCH_ID, [])
        await bee.grantee.get(V1_HEX)
        await bee.grantee.patch(BATCH_ID, V1_HEX, Strings.randomHex(64), {}).catch(() => undefined)
      },
      {
        'POST /grantee': { body: JSON.stringify({ ref: V1_HEX, historyref: Strings.randomHex(64) }) },
        [`GET /grantee/${V1_HEX}`]: { body: '[]' },
      },
    )

    expect(created!.ref).toBeInstanceOf(ActReference)
    expect(created!.ref.toHex()).toBe(V1_HEX)
    expect(calls.map(call => `${call.method} ${call.url}`)).toEqual([
      'POST /grantee',
      `GET /grantee/${V1_HEX}`,
      `PATCH /grantee/${V1_HEX}`,
    ])
  })

  test('refuses to store a version 1 ACT reference in a manifest node', async () => {
    const node = new MantarayNode()
    node.addFork('file.txt', Strings.randomHex(64))
    let error: unknown

    await mocked(
      async bee => {
        error = await node.saveRecursively(bee, BATCH_ID, { act: true }).catch(e => e)
      },
      { 'POST /bytes': { body: JSON.stringify({ reference: V1_HEX }) } },
    )

    expect(error).toBeInstanceOf(BeeError)
    expect((error as BeeError).message).toBe(
      'MantarayNode#saveRecursively: Bee returned a version 1 ACT reference, which does not fit in a manifest node',
    )
  })
})
