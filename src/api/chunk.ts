import { BatchId, Reference } from '@ethersphere/core-sdk'
import { Optional } from '../utils/optional.js'
import type {
  BeeRequestOptions,
  ChunkUploadOptions,
  DownloadOptions,
  EnvelopeWithBatchId,
  UploadResult,
} from '../types/index.js'
import { UploadResultBody } from '../types/schema/upload.js'
import { prepareRequestHeaders } from '../utils/headers.js'
import { http } from '../utils/http.js'
import { makeTagUid } from '../utils/type.js'

const endpoint = 'chunks'

/**
 * Raw HTTP calls for the `/chunks` endpoint.
 */

export async function upload(
  requestOptions: BeeRequestOptions,
  data: Uint8Array,
  stamp: EnvelopeWithBatchId | BatchId | Uint8Array | string,
  options?: ChunkUploadOptions,
): Promise<UploadResult> {
  const response = await http<unknown>(requestOptions, {
    method: 'post',
    url: `${endpoint}`,
    data,
    headers: {
      'content-type': 'application/octet-stream',
      ...prepareRequestHeaders(stamp, options),
    },
    responseType: 'json',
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

export async function download(
  requestOptions: BeeRequestOptions,
  reference: Reference | string | Uint8Array,
  options?: DownloadOptions,
): Promise<Uint8Array> {
  reference = new Reference(reference)

  const response = await http<ArrayBuffer>(requestOptions, {
    responseType: 'arraybuffer',
    url: `${endpoint}/${reference}`,
    headers: prepareRequestHeaders(null, options),
  })

  return new Uint8Array(response.data)
}
