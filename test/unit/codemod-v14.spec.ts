import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as ts from 'typescript'
import { transform } from '../../codemod/transforms/v14'

const CORE_SDK_PATH = path.dirname(require.resolve('@ethersphere/core-sdk/package.json'))

const BEE_JS_V14_DECLARATION = `export { ChunkBuilder, ChunkSplitter, Reference } from '@ethersphere/core-sdk'
export type { ChunkSplitterOptions, SplitChunk } from '@ethersphere/core-sdk'
export declare class MantarayNode {
  readonly core: import('@ethersphere/core-sdk').MantarayNode
  saveRecursively(bee: unknown, postageBatchId: string): Promise<unknown>
}
export interface UploadResult<R = import('@ethersphere/core-sdk').Reference> {
  reference: R
  historyAddress: unknown
}
export declare class Feed {
  createManifest(postageBatchId: string, topic: string, owner: string, options?: { act?: boolean }): Promise<UploadResult>
}
export declare class Bee {
  constructor(url: string)
  readonly feed: Feed
}`

const HELPERS = `declare function upload(data: Uint8Array): Promise<void>
declare function stamp(address: Uint8Array): Uint8Array
declare function uploadStamped(stamp: Uint8Array, data: Uint8Array): Promise<void>
declare const payload: Uint8Array
`

const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
}

function withProject<T>(source: string, run: (entry: string) => T): T {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bee-js-codemod-v14-'))

  try {
    fs.mkdirSync(path.join(root, 'node_modules/@ethersphere/bee-js'), { recursive: true })
    fs.symlinkSync(CORE_SDK_PATH, path.join(root, 'node_modules/@ethersphere/core-sdk'), 'dir')
    fs.writeFileSync(
      path.join(root, 'node_modules/@ethersphere/bee-js/package.json'),
      '{ "name": "@ethersphere/bee-js", "types": "index.d.ts" }',
    )
    fs.writeFileSync(path.join(root, 'node_modules/@ethersphere/bee-js/index.d.ts'), BEE_JS_V14_DECLARATION)
    fs.writeFileSync(path.join(root, 'package.json'), '{ "type": "module" }')
    const entry = path.join(root, 'input.ts')
    fs.writeFileSync(entry, source)

    return run(entry)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

function runTransform(source: string): string | null {
  return withProject(source, entry => {
    const program = ts.createProgram([entry], COMPILER_OPTIONS)
    const sourceFile = program.getSourceFile(entry)

    if (!sourceFile) {
      throw Error('fixture source file missing')
    }

    return transform(sourceFile, program.getTypeChecker())
  })
}

function typeErrors(source: string): string[] {
  return withProject(source, entry => {
    const program = ts.createProgram([entry], COMPILER_OPTIONS)

    return ts
      .getPreEmitDiagnostics(program)
      .filter(diagnostic => diagnostic.file?.fileName === entry)
      .map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
  })
}

function migrate(source: string): string {
  const result = runTransform(source)

  if (result === null) {
    throw Error('expected the transform to change the source')
  }

  return result
}

test('replaces ChunkSplitter.NOOP with the options constructor', () => {
  const result = migrate(`import { ChunkSplitter } from '@ethersphere/bee-js'
${HELPERS}
const tree = new ChunkSplitter(ChunkSplitter.NOOP)
await tree.append(payload)
`)

  expect(result).toContain('const tree = new ChunkSplitter()')
  expect(typeErrors(result)).toEqual([])
})

test('carries the encrypted flag into the options object', () => {
  const result = migrate(`import { ChunkSplitter } from '@ethersphere/bee-js'

const tree = new ChunkSplitter(ChunkSplitter.NOOP, undefined, true)
`)

  expect(result).toContain('new ChunkSplitter({ encrypted: true })')
  expect(typeErrors(result)).toEqual([])
})

test('converts an inline onBatch callback into onChunk', () => {
  const result = migrate(`import { ChunkSplitter } from '@ethersphere/core-sdk'
${HELPERS}
const tree = new ChunkSplitter(async batch => {
  for (const { chunk } of batch) {
    await uploadStamped(stamp(chunk.hash().toUint8Array()), chunk.build())
  }

  return []
})
`)

  expect(result).toContain(`new ChunkSplitter({ onChunk: async ({ address, data }) => {
  await uploadStamped(stamp(address.toUint8Array()), data)
} })`)
  expect(typeErrors(result)).toEqual([])
})

test('converts a named onBatch callback and fixes its types and imports', () => {
  const result = migrate(`import { BatchId, ChunkEntry, ChunkSplitter } from '@ethersphere/core-sdk'
${HELPERS}
async function streamFile(postageBatchId: BatchId) {
  async function onBatch(batch: ChunkEntry[]): Promise<ChunkEntry[]> {
    for (const { chunk } of batch) {
      await upload(chunk.build())
    }

    return []
  }

  const tree = new ChunkSplitter(onBatch)
  await tree.append(payload)
  const rootChunk = await tree.finalize()

  return [postageBatchId, rootChunk.hash()]
}
`)

  expect(result).toContain("import { BatchId, ChunkSplitter, type SplitChunk } from '@ethersphere/core-sdk'")
  expect(result).toContain(`  async function onBatch({ data }: SplitChunk): Promise<void> {
    await upload(data)
  }`)
  expect(result).toContain('new ChunkSplitter({ onChunk: onBatch })')
  expect(result).toContain('return [postageBatchId, rootChunk]')
  expect(typeErrors(result)).toEqual([])
})

test('adds SplitChunk to a bee-js import for an arrow callback', () => {
  const result = migrate(`import { ChunkSplitter } from '@ethersphere/bee-js'
${HELPERS}
const onBatch = async (batch: any[]) => {
  for (const { chunk, address } of batch) {
    await uploadStamped(stamp(address.toUint8Array()), chunk.build())
  }

  return []
}
const tree = new ChunkSplitter(onBatch)
`)

  expect(result).toContain("import { ChunkSplitter, type SplitChunk } from '@ethersphere/bee-js'")
  expect(result).toContain('const onBatch = async ({ address, data }: SplitChunk) => {')
  expect(typeErrors(result)).toEqual([])
})

test('drops .hash() on a finalize() result used inline', () => {
  const result = migrate(`import { ChunkSplitter } from '@ethersphere/bee-js'
${HELPERS}
const tree = new ChunkSplitter(ChunkSplitter.NOOP)
await tree.append(payload)
const reference = (await tree.finalize()).hash()
`)

  expect(result).toContain('const reference = (await tree.finalize())')
  expect(typeErrors(result)).toEqual([])
})

test('converts a core MantarayNode saveRecursively callback', () => {
  const result = migrate(`import { ChunkBuilder, MantarayNode } from '@ethersphere/core-sdk'

const store = new Map<string, Uint8Array>()
const node = new MantarayNode()
await node.saveRecursively(async (chunk: ChunkBuilder) => {
  store.set(chunk.hash().toHex(), chunk.build().slice(8))
})
`)

  expect(result).toContain("import { MantarayNode } from '@ethersphere/core-sdk'")
  expect(result).toContain(`await node.saveRecursively(async ({ address, data }) => {
  store.set(address.toHex(), data.slice(8))
})`)
  expect(typeErrors(result)).toEqual([])
})

test('keeps the address parameter of a saveRecursively callback', () => {
  const result = migrate(`import { MantarayNode } from '@ethersphere/bee-js'
${HELPERS}
declare const node: MantarayNode
await node.core.saveRecursively(async (chunk, _key, address) => {
  await uploadStamped(stamp(address!.toUint8Array()), chunk.build())
})
`)

  expect(result).toContain('await node.core.saveRecursively(async ({ address, data }) => {')
  expect(result).toContain('await uploadStamped(stamp(address!.toUint8Array()), data)')
})

test('leaves the bee-js MantarayNode.saveRecursively upload call alone', () => {
  const source = `import { MantarayNode } from '@ethersphere/bee-js'

declare const bee: unknown
const node = new MantarayNode()
await node.saveRecursively(bee, 'batch')
`

  expect(runTransform(source)).toBeNull()
})

test('leaves a callback that uses ChunkBuilder members without an equivalent', () => {
  const source = `import { ChunkSplitter } from '@ethersphere/bee-js'
${HELPERS}
const tree = new ChunkSplitter(async batch => {
  for (const { chunk } of batch) {
    console.log(chunk.span)
  }

  return []
})
`

  expect(runTransform(source)).toBeNull()
})

test('leaves a callback that returns parity chunks', () => {
  const source = `import { ChunkSplitter } from '@ethersphere/bee-js'
${HELPERS}
const tree = new ChunkSplitter(async batch => {
  for (const { chunk } of batch) {
    await upload(chunk.build())
  }

  return batch
})
`

  expect(runTransform(source)).toBeNull()
})

test('leaves a named callback that is also used elsewhere', () => {
  const source = `import { ChunkEntry, ChunkSplitter } from '@ethersphere/bee-js'
${HELPERS}
async function onBatch(batch: ChunkEntry[]) {
  for (const { chunk } of batch) {
    await upload(chunk.build())
  }

  return []
}
const tree = new ChunkSplitter(onBatch)
await onBatch([])
`

  expect(runTransform(source)).toBeNull()
})

test('leaves a constructor with a custom maxShards', () => {
  const source = `import { ChunkSplitter } from '@ethersphere/bee-js'

const tree = new ChunkSplitter(ChunkSplitter.NOOP, 64)
`

  expect(runTransform(source)).toBeNull()
})

test('leaves a loop body that exits the callback early', () => {
  const source = `import { ChunkSplitter } from '@ethersphere/bee-js'
${HELPERS}
const tree = new ChunkSplitter(async batch => {
  for (const { chunk } of batch) {
    if (chunk.build().length === 0) continue
    await upload(chunk.build())
  }

  return []
})
`

  expect(runTransform(source)).toBeNull()
})

test('ignores a ChunkSplitter that does not come from bee-js or core-sdk', () => {
  const source = `import { ChunkSplitter } from './my-splitter'

const tree = new ChunkSplitter(ChunkSplitter.NOOP)
`

  expect(runTransform(source)).toBeNull()
})

test('leaves a callback that passes the ChunkBuilder on', () => {
  const source = `import { ChunkEntry, ChunkSplitter } from '@ethersphere/core-sdk'
${HELPERS}
declare const queue: { enqueue(task: () => Promise<void>): Promise<void> }

async function uploadAndTrack(chunk: { build: () => Uint8Array }) {
  await upload(chunk.build())
}

async function onBatch(batch: ChunkEntry[]): Promise<ChunkEntry[]> {
  for (const { chunk } of batch) {
    await queue.enqueue(async () => uploadAndTrack(chunk))
  }

  return []
}

const tree = new ChunkSplitter(onBatch)
`

  expect(runTransform(source)).toBeNull()
})

const FEED = `import { Bee } from '@ethersphere/bee-js'
declare const batch: string
declare const topic: string
declare const owner: string
const bee = new Bee('http://localhost:1633')
`

test('narrows an awaited createManifest to its reference', () => {
  const result = migrate(`${FEED}
const manifest = await bee.feed.createManifest(batch, topic, owner)
console.log(manifest.toHex())
`)

  expect(result).toContain('const manifest = (await bee.feed.createManifest(batch, topic, owner)).reference')
  expect(typeErrors(result)).toEqual([])
})

test('narrows a returned createManifest promise with then', () => {
  const result = migrate(`import { Bee, Reference } from '@ethersphere/bee-js'

function makeManifest(bee: Bee, batch: string, topic: string, owner: string): Promise<Reference> {
  return bee.feed.createManifest(batch, topic, owner, { act: false })
}
`)

  expect(result).toContain(
    'return bee.feed.createManifest(batch, topic, owner, { act: false }).then(({ reference }) => reference)',
  )
  expect(typeErrors(result)).toEqual([])
})

test('resolves the Feed namespace through the type checker', () => {
  const result = migrate(`import { Feed } from '@ethersphere/bee-js'

async function makeManifest(feed: Feed) {
  const manifest = await feed.createManifest('batch', 'topic', 'owner')

  return manifest.toHex()
}
`)

  expect(result).toContain(`const manifest = (await feed.createManifest('batch', 'topic', 'owner')).reference`)
  expect(typeErrors(result)).toEqual([])
})

test('leaves createManifest calls already written for v14 alone', () => {
  expect(
    runTransform(`${FEED}
const a = (await bee.feed.createManifest(batch, topic, owner)).reference
const { reference, historyAddress } = await bee.feed.createManifest(batch, topic, owner, { act: true })
const c = bee.feed.createManifest(batch, topic, owner).then(({ reference }) => reference)
console.log(a, reference, historyAddress, c)
`),
  ).toBeNull()
})

test('leaves a createManifest whose result is discarded alone', () => {
  expect(
    runTransform(`${FEED}
await bee.feed.createManifest(batch, topic, owner)
void bee.feed.createManifest(batch, topic, owner)
`),
  ).toBeNull()
})

test('ignores a createManifest that does not belong to bee-js', () => {
  expect(
    runTransform(`declare const other: { feed: { createManifest(a: string): Promise<string> } }
const manifest = await other.feed.createManifest('x')
console.log(manifest)
`),
  ).toBeNull()
})
