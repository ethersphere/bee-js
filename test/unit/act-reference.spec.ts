import { Bytes, Reference } from '@ethersphere/core-sdk'
import { ActReference, BeeError, MantarayNode } from '../../src'
import { toReferenceOrActReference } from '../../src/utils/act-reference'
import { Strings } from '../../vendor/cafe-utility'
import { mocked } from '../mocks'

const BATCH_ID = 'b'.repeat(64)
const BODY = new Uint8Array(64).fill(0xab)
const NONCE = new Uint8Array(16).fill(0xcd)
const V1 = Bytes.concat(BODY, NONCE, new Uint8Array([0x10]))
const V1_HEX = new Bytes(V1).toHex()

function withVersionByte(nonceLength: number, versionByte: number): Uint8Array {
  return Bytes.concat(BODY, new Uint8Array(nonceLength).fill(0xcd), new Uint8Array([versionByte]))
}

describe('ActReference', () => {
  test('parses a version 1 reference into body and nonce', () => {
    const reference = new ActReference(V1_HEX)

    expect(reference.length).toBe(81)
    expect(reference.version).toBe(1)
    expect(reference.body).toEqual(BODY)
    expect(reference.nonce).toEqual(NONCE)
    expect(reference.isLegacy()).toBe(false)
    expect(reference.toHex()).toBe(V1_HEX)
  })

  test('encodes a legacy reference as the same CID as a Reference', () => {
    const hex = Strings.randomHex(64)

    expect(new ActReference(hex).toCid('manifest')).toBe(new Reference(hex).toCid('manifest'))
  })

  test('reads 32 and 64 byte references as legacy', () => {
    for (const length of [32, 64]) {
      const reference = new ActReference(new Uint8Array(length).fill(1))

      expect(reference.isLegacy()).toBe(true)
      expect(reference.version).toBe(0)
      expect(reference.nonce).toBeNull()
    }
  })

  test('accepts a version 1 reference with another nonce length, like Bee', () => {
    expect(new ActReference(withVersionByte(2, 2)).nonce).toEqual(new Uint8Array(2).fill(0xcd))
  })

  test('rejects lengths that are neither legacy nor odd', () => {
    for (const length of [31, 33, 63, 65, 66, 80, 82]) {
      expect(() => new ActReference(new Uint8Array(length))).toThrow(`Invalid ACT reference: length ${length}`)
    }
  })

  test('rejects a zero version byte', () => {
    expect(() => new ActReference(withVersionByte(16, 0))).toThrow(
      'Invalid ACT reference: version byte 0, nonce length 16',
    )
  })

  test('rejects a version byte that is not a multiple of the nonce length', () => {
    expect(() => new ActReference(withVersionByte(16, 17))).toThrow(
      'Invalid ACT reference: version byte 17, nonce length 16',
    )
  })

  test('rejects unknown versions', () => {
    expect(() => new ActReference(withVersionByte(16, 32))).toThrow('Unsupported ACT reference version: 2')
  })

  test('isValid', () => {
    expect(ActReference.isValid(V1_HEX)).toBe(true)
    expect(ActReference.isValid(Strings.randomHex(64))).toBe(true)
    expect(ActReference.isValid(Strings.randomHex(80))).toBe(false)
  })

  test('cannot encode a version 1 reference as a CID', () => {
    expect(() => new ActReference(V1_HEX).toCid('manifest')).toThrow(
      'ActReference#toCid: a version 1 ACT reference cannot be encoded as a CID',
    )
  })

  test('leaves Reference limited to 32 and 64 bytes', () => {
    expect(Reference.isValid(V1_HEX)).toBe(false)
  })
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
    expect(() => toReferenceOrActReference(Strings.randomHex(66))).toThrow('Invalid ACT reference: length 33')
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
