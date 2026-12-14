import { BatchId, EthAddress, Identifier, Reference, Signature } from '@ethersphere/core-sdk'
import { Optional } from '../utils/optional.js'
import type { BeeRequestOptions, ChunkUploadOptions, UploadResult } from '../types/index.js'
import { UploadResultBody } from '../types/schema/upload.js'
import { prepareRequestHeaders } from '../utils/headers.js'
import { http } from '../utils/http.js'
import { makeTagUid } from '../utils/type.js'

const socEndpoint = 'soc'

/**
 * Raw HTTP calls for the `/soc` endpoint.
 */

export async function upload(
  requestOptions: BeeRequestOptions,
  owner: EthAddress,
  identifier: Identifier,
  signature: Signature,
  data: Uint8Array,
  stamp: BatchId | Uint8Array | string,
  options?: ChunkUploadOptions,
): Promise<UploadResult> {
  const response = await http<unknown>(requestOptions, {
    method: 'post',
    url: `${socEndpoint}/${owner}/${identifier}`,
    data,
    headers: {
      'content-type': 'application/octet-stream',
      ...prepareRequestHeaders(stamp, options),
    },
    responseType: 'json',
    params: { sig: signature.toHex() },
  })

  const body = UploadResultBody.parse(response.data)

  return {
    reference: body.reference,
    tagUid: response.headers['swarm-tag'] ? makeTagUid(response.headers['swarm-tag']) : undefined,
    historyAddress: response.headers['swarm-act-history-address']
      ? Optional.of(new Reference(response.headers['swarm-act-history-address']))
      : Optional.empty(),
    encryptionForced: response.headers['swarm-encryption-forced'] === 'true',
  }
}
