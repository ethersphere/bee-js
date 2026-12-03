import { BatchId, Bytes, calculateChunkAddress, ChunkSplitter, Reference } from '@ethersphere/core-sdk'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Bee } from '../../src'
import { totalChunks } from '../../src/utils/chunk-size'
import { streamDirectory } from '../../src/utils/chunk-stream'

const small = Bytes.fromUtf8('hello swarm').toUint8Array()
const large = new Uint8Array(3 * 4096 + 100).map((_, i) => i % 251)

let dir: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'bee-js-chunk-stream-'))
  writeFileSync(join(dir, 'small.txt'), small)
  writeFileSync(join(dir, 'large.bin'), large)
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

test('streamDirectory uploads every chunk of every file, roots included, and reports progress', async () => {
  const uploaded: string[] = []
  const progress: number[] = []
  const bee = {
    chunk: {
      upload: async (_stamp: unknown, data: Uint8Array) => {
        uploaded.push(calculateChunkAddress(data).toHex())
      },
    },
    data: {
      upload: async () => ({ reference: new Reference(new Uint8Array(32)) }),
    },
  } as unknown as Bee

  await streamDirectory(bee, dir, new BatchId(new Uint8Array(32)), ({ processed }) => progress.push(processed))

  const smallRoot = (await ChunkSplitter.root(small)).hash().toHex()
  const largeRoot = (await ChunkSplitter.root(large)).hash().toHex()
  const expectedCount = totalChunks(small.length) + totalChunks(large.length)

  expect(uploaded).toContain(smallRoot)
  expect(uploaded).toContain(largeRoot)
  expect(uploaded).toHaveLength(expectedCount)
  expect(new Set(uploaded).size).toBe(expectedCount)
  expect(progress[progress.length - 1]).toBe(expectedCount)
})
