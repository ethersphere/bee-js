import {
  Bytes,
  FeedIndex,
  FeedPayloadResult,
  FeedReferenceResult,
  FeedUpdateHeaders,
  FeedUpdateOptions,
  FeedUploadOptions,
  Optional,
  RawPostageBatch,
  Reference,
  UploadResult,
  Utils,
} from '../../src'

test('bee-js/1313 - Optional can be created from the package index', () => {
  const reference = new Reference(new Uint8Array(32))

  expect(Optional.of(reference).getOrThrow()).toBe(reference)
  expect(Optional.empty<Reference>().getOrFallback(() => reference)).toBe(reference)
})

test('bee-js/1313 - an UploadResult can be faked with an exported Optional', () => {
  const result: UploadResult = {
    reference: new Reference(new Uint8Array(32)),
    historyAddress: Optional.empty(),
    encryptionForced: false,
  }

  expect(() => result.historyAddress.getOrThrow()).toThrow('Optional.value is empty')
})

test('bee-js/1313 - feed and postage types used in public signatures can be imported', () => {
  const headers: FeedUpdateHeaders = { feedIndex: FeedIndex.fromBigInt(0n) }
  const payload: FeedPayloadResult = { ...headers, payload: Bytes.fromUtf8('hello') }
  const reference: FeedReferenceResult = { ...headers, reference: new Reference(new Uint8Array(32)) }
  const readOptions: FeedUpdateOptions = { index: 0 }
  const writeOptions: FeedUploadOptions = { ...readOptions, deferred: false }
  const raw: RawPostageBatch = {
    batchID: '00'.repeat(32),
    utilization: 0,
    usable: true,
    label: '',
    depth: 20,
    amount: '1000',
    bucketDepth: 16,
    blockNumber: 1,
    immutableFlag: true,
    batchTTL: 100,
  }

  expect(payload.payload.toUtf8()).toBe('hello')
  expect(reference.feedIndex.toBigInt()).toBe(0n)
  expect(writeOptions.index).toBe(0)
  expect(Utils.unmapPostageBatch(Utils.mapPostageBatch(raw)).batchID).toBe(raw.batchID)
})
