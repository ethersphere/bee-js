import type { ActReference } from '../utils/act-reference.js'
import { BatchId, Bytes, Reference } from '@ethersphere/core-sdk'
import { Optional } from '../utils/optional.js'
import { Readable } from 'stream'
import type {
  BeeRequestOptions,
  DownloadOptions,
  RedundantUploadOptions,
  ReferenceInformation,
} from '../types/index.js'
import { UploadResult } from '../types/index.js'
import { parseUploadReference } from '../types/schema/upload.js'
import { prepareRequestHeaders } from '../utils/headers.js'
import { http } from '../utils/http.js'
import { ResourceLocator } from '../utils/resource-locator.js'
import { DownloadOptionsSchema } from '../utils/schema.js'
import { makeTagUid } from '../utils/type.js'

const endpoint = 'bytes'

/**
 * Raw HTTP calls for the `/bytes` endpoint.
 */

export async function upload(
  requestOptions: BeeRequestOptions,
  data: string | Uint8Array | Blob | Readable,
  postageBatchId: BatchId,
  options?: RedundantUploadOptions,
): Promise<UploadResult<Reference | ActReference>> {
  const response = await http<unknown>(requestOptions, {
    url: endpoint,
    method: 'post',
    responseType: 'json',
    data,
    headers: {
      'content-type': 'application/octet-stream',
      ...prepareRequestHeaders(postageBatchId, options),
    },
  })

  const reference = parseUploadReference(response.data, options?.act)

  return {
    reference,
    tagUid: response.headers['swarm-tag'] ? makeTagUid(response.headers['swarm-tag']) : undefined,
    historyAddress: response.headers['swarm-act-history-address']
      ? Optional.of(new Reference(response.headers['swarm-act-history-address']))
      : Optional.empty(),
    encryptionForced: response.headers['swarm-encryption-forced'] === 'true',
  }
}

export async function head(
  requestOptions: BeeRequestOptions,
  reference: Reference | ActReference,
): Promise<ReferenceInformation> {
  const response = await http<void>(requestOptions, {
    url: `${endpoint}/${reference}`,
    method: 'head',
    responseType: 'json',
  })

  return {
    contentLength: parseInt(response.headers['content-length'] as string),
  }
}

export async function download(
  requestOptions: BeeRequestOptions,
  resource: ResourceLocator,
  options?: DownloadOptions,
): Promise<Bytes> {
  if (options) {
    options = DownloadOptionsSchema.parse(options)
  }

  const response = await http<unknown>(requestOptions, {
    responseType: 'arraybuffer',
    url: `${endpoint}/${resource}`,
    headers: prepareRequestHeaders(null, options),
  })

  return new Bytes(response.data as ArrayBuffer)
}

export async function downloadReadable(
  requestOptions: BeeRequestOptions,
  resource: ResourceLocator,
  options?: DownloadOptions,
): Promise<ReadableStream<Uint8Array>> {
  if (options) {
    options = DownloadOptionsSchema.parse(options)
  }

  const response = await http<ReadableStream<Uint8Array>>(requestOptions, {
    responseType: 'stream',
    url: `${endpoint}/${resource}`,
    headers: prepareRequestHeaders(null, options),
  })

  return response.data
}
