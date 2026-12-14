import { EthAddress, FeedIndex, Reference, Topic } from '@ethersphere/core-sdk'
import { getDeep } from '../utils/object.js'
import { Bee } from '../bee.js'
import { BeeRequestOptions, DownloadOptions } from '../types/index.js'
import { getFeedUpdateChunkReference } from './index.js'

// Bee before 2.8.4 answers 500 when no peer can serve the content, 2.8.4 and later answer 503
const NOT_RETRIEVABLE_STATUSES: unknown[] = [404, 500, 503]

export function isNotRetrievableError(error: unknown): boolean {
  return NOT_RETRIEVABLE_STATUSES.includes(getDeep(error, 'status'))
}

// Downloads the chunk because /stewardship only verifies manifest references
async function isChunkRetrievable(
  bee: Bee,
  reference: Reference,
  options: DownloadOptions | undefined,
  requestOptions: BeeRequestOptions,
): Promise<boolean> {
  try {
    await bee.chunk.download(reference, options, requestOptions)

    return true
  } catch (e: unknown) {
    if (isNotRetrievableError(e)) {
      return false
    }

    throw e
  }
}

function getAllSequenceUpdateReferences(owner: EthAddress, topic: Topic, index: FeedIndex): Reference[] {
  const count = index.toBigInt()
  const updateReferences: Reference[] = []

  for (let i = 0n; i <= count; i++) {
    updateReferences.push(getFeedUpdateChunkReference(owner, topic, FeedIndex.fromBigInt(i)))
  }

  return updateReferences
}

export async function areAllSequentialFeedsUpdateRetrievable(
  bee: Bee,
  owner: EthAddress,
  topic: Topic,
  index: FeedIndex,
  options: DownloadOptions | undefined,
  requestOptions: BeeRequestOptions,
): Promise<boolean> {
  const chunkRetrievablePromises = getAllSequenceUpdateReferences(owner, topic, index).map(async reference =>
    isChunkRetrievable(bee, reference, options, requestOptions),
  )

  return (await Promise.all(chunkRetrievablePromises)).every(result => result)
}
