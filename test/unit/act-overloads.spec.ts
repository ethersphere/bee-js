import { Reference } from '@ethersphere/core-sdk'
import { ActReference, Bee, MantarayNode, UploadOptions, UploadResult } from '../../src'

// Type-level checks: tsc fails if an overload resolves to the wrong reference type.
// The function is never called; the jest test only keeps the file in the suite.
async function typeChecks(bee: Bee, batch: string, data: Uint8Array, opts: UploadOptions, files: File[]) {
  const plain: UploadResult<Reference> = await bee.data.upload(batch, data)
  const plainRef: Reference = plain.reference
  await MantarayNode.unmarshal(bee, plainRef)
  const encrypted: Reference = (await bee.data.upload(batch, data, { encrypt: true })).reference
  const explicitFalse: Reference = (await bee.data.upload(batch, data, { act: false })).reference

  const act: ActReference = (await bee.data.upload(batch, data, { act: true })).reference
  // @ts-expect-error an ACT upload does not return a plain Reference
  const actAsPlain: Reference = (await bee.data.upload(batch, data, { act: true })).reference

  const dynamic: Reference | ActReference = (await bee.data.upload(batch, data, opts)).reference
  // @ts-expect-error a non-literal act option yields the union
  const dynamicAsPlain: Reference = (await bee.data.upload(batch, data, opts)).reference

  const fileAct: ActReference = (await bee.file.upload(batch, data, 'a.txt', { act: true })).reference
  const fileNoName: ActReference = (await bee.file.upload(batch, data, undefined, { act: true })).reference
  const filePlain: Reference = (await bee.file.upload(batch, data, 'a.txt')).reference
  const dirAct: ActReference = (await bee.collection.uploadFromDirectory(batch, './dir', { act: true })).reference
  const streamAct: ActReference = (await bee.collection.stream(batch, files, undefined, { act: true })).reference
  const streamPlain: Reference = (await bee.collection.stream(batch, files)).reference
  const feedActResult = await bee.feed.createManifest(batch, 'ab'.repeat(32), 'cd'.repeat(20), { act: true })
  const feedAct: ActReference = feedActResult.reference
  const feedHistory: Reference = feedActResult.historyAddress.getOrThrow()
  const feedPlain: Reference = (await bee.feed.createManifest(batch, 'ab'.repeat(32), 'cd'.repeat(20))).reference
  // @ts-expect-error createManifest returns an UploadResult, not a bare reference
  const feedBare: Reference = await bee.feed.createManifest(batch, 'ab'.repeat(32), 'cd'.repeat(20))
  const saved: ActReference = (await new MantarayNode().saveRecursively(bee, batch, { act: true })).reference

  // ACT references go straight back into downloads
  await bee.data.download(act)
  await bee.data.downloadReadable(act)
  await bee.data.probe(act)
  await bee.file.download(fileAct)
  await bee.file.probe(fileAct)
  await bee.file.downloadReadable(fileAct)
  await MantarayNode.unmarshal(bee, saved)

  return [
    feedAct,
    feedHistory,
    feedBare,
    feedPlain,
    plainRef,
    encrypted,
    explicitFalse,
    act,
    actAsPlain,
    dynamic,
    dynamicAsPlain,
    fileNoName,
    filePlain,
    dirAct,
    streamAct,
    streamPlain,
  ]
}

test('ACT upload overloads type-check', () => {
  expect(typeof typeChecks).toBe('function')
})
