import { BatchId, PublicKey, Topic } from '@ethersphere/core-sdk'
import type { BeeRequestOptions } from '../types/index.js'
import { prepareRequestHeaders } from '../utils/headers.js'
import { http } from '../utils/http.js'

const pssEndpoint = 'pss'

/**
 * Sends a message with the Postal Service for Swarm through the `POST /pss/send` endpoint.
 */
export async function send(
  requestOptions: BeeRequestOptions,
  batchId: BatchId,
  topic: Topic,
  target: string,
  data: string | Uint8Array,
  recipient?: PublicKey,
): Promise<void> {
  await http<unknown>(requestOptions, {
    method: 'post',
    url: `${pssEndpoint}/send/${topic}/${target}`,
    data,
    responseType: 'json',
    params: { recipient: recipient?.toCompressedHex() },
    headers: prepareRequestHeaders(batchId),
  })
}
