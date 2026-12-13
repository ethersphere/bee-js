import type { ActReference } from '../utils/act-reference.js'
import { BatchId, Bytes, Reference } from '@ethersphere/core-sdk'
import { Optional } from '../utils/optional.js'
import { Readable } from 'stream'
import {
  BeeRequestOptions,
  Collection,
  CollectionUploadOptions,
  DownloadOptions,
  FileData,
  FileInformation,
  FileUploadOptions,
  UploadResult,
} from '../types/index.js'
import { parseUploadReference } from '../types/schema/upload.js'
import { assertCollection } from '../utils/collection.js'
import { prepareRequestHeaders, readFileHeaders, readFileInformation } from '../utils/headers.js'
import { http } from '../utils/http.js'
import { ResourceLocator } from '../utils/resource-locator.js'
import { uploadTar } from '../utils/tar-uploader.js'
import { isReadable, makeTagUid } from '../utils/type.js'

const bzzEndpoint = 'bzz'

/**
 * Raw HTTP calls for the `/bzz` endpoint.
 */

export async function uploadFile(
  requestOptions: BeeRequestOptions,
  data: string | Uint8Array | Readable | ArrayBuffer,
  postageBatchId: BatchId,
  name?: string,
  options?: FileUploadOptions,
): Promise<UploadResult<Reference | ActReference>> {
  if (isReadable(data) && !options?.contentType) {
    if (!options) {
      options = {}
    }
    options.contentType = 'application/octet-stream'
  }

  const response = await http<unknown>(requestOptions, {
    method: 'post',
    url: bzzEndpoint,
    data,
    headers: prepareRequestHeaders(postageBatchId, options),
    params: { name },
    responseType: 'json',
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

export async function downloadFile(
  requestOptions: BeeRequestOptions,
  resource: ResourceLocator,
  path = '',
  options?: DownloadOptions,
): Promise<FileData<Bytes>> {
  const response = await http<ArrayBuffer>(requestOptions, {
    method: 'GET',
    responseType: 'arraybuffer',
    url: `${bzzEndpoint}/${resource}/${path}`,
    headers: prepareRequestHeaders(null, options),
  })
  const file = {
    ...readFileHeaders(response.headers as Record<string, string>),
    data: new Bytes(response.data),
  }

  return file
}

export async function probeFile(
  requestOptions: BeeRequestOptions,
  resource: ResourceLocator,
  path = '',
  options?: DownloadOptions,
): Promise<FileInformation> {
  const response = await http<void>(requestOptions, {
    method: 'head',
    responseType: 'json',
    url: `${bzzEndpoint}/${resource}/${path}`,
    headers: prepareRequestHeaders(null, options),
  })

  return readFileInformation(response.headers as Record<string, string>)
}

export async function downloadFileReadable(
  requestOptions: BeeRequestOptions,
  reference: Reference | ActReference,
  path = '',
  options?: DownloadOptions,
): Promise<FileData<ReadableStream<Uint8Array>>> {
  reference = new Reference(reference)

  const response = await http<ReadableStream<Uint8Array>>(requestOptions, {
    method: 'GET',
    responseType: 'stream',
    url: `${bzzEndpoint}/${reference}/${path}`,
    headers: prepareRequestHeaders(null, options),
  })
  const file = {
    ...readFileHeaders(response.headers as Record<string, string>),
    data: response.data,
  }

  return file
}

/*******************************************************************************************************************/

// Collections

export async function uploadCollection(
  requestOptions: BeeRequestOptions,
  collection: Collection,
  postageBatchId: BatchId,
  options?: CollectionUploadOptions,
): Promise<UploadResult<Reference | ActReference>> {
  assertCollection(collection)
  const response = await uploadTar(requestOptions, collection, postageBatchId, options)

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
