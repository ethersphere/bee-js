import { BatchId, Chunk as ContentAddressedChunk, Identifier, Reference, Signature, Span } from '@ethersphere/core-sdk'
import { SingleOwnerChunk } from '../chunk/soc.js'
import { ChunkStream, ChunkStreamOptions, openChunkStream } from '../chunk/stream.js'
import type { BeeRequestOptions, ChunkUploadOptions, DownloadOptions, EnvelopeWithBatchId } from '../types/index.js'
import { CHUNK_SIZE, UploadResult } from '../types/index.js'
import { BeeArgumentError } from '../utils/error.js'
import { DownloadOptionsSchema, UploadOptionsSchema } from '../utils/schema.js'
import * as api from '../api/chunk.js'
import type { BeeContext } from './context.js'

/**
 * Chunk operations backed by the `/chunks` endpoint.
 *
 * Accessed as `bee.chunk`.
 */
export class Chunk {
  constructor(private readonly context: BeeContext) {}

  /**
   * Uploads a chunk to the network.
   *
   * Chunks uploaded with this method should be retrieved with {@link download}.
   *
   * @param stamp Postage Batch ID or an Envelope created with the `bee.createEnvelope` method.
   * @param data    Raw chunk to be uploaded (Content Addressed Chunk or Single Owner Chunk)
   * @param options Additional options like tag, encryption, pinning, content-type and request options
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async upload(
    stamp: EnvelopeWithBatchId | BatchId | Uint8Array | string,
    data: Uint8Array | ContentAddressedChunk | SingleOwnerChunk,
    options?: ChunkUploadOptions,
    requestOptions?: BeeRequestOptions,
  ): Promise<UploadResult> {
    const isSOC = 'identifier' in data && 'signature' in data && 'owner' in data

    data = data instanceof Uint8Array ? data : data.data

    if (options) {
      options = UploadOptionsSchema.parse(options)
    }

    if (data.length < Span.LENGTH) {
      throw new BeeArgumentError(`Chunk has to have size of at least ${Span.LENGTH}.`, data)
    }

    if (!isSOC && data.length > CHUNK_SIZE + Span.LENGTH) {
      throw new BeeArgumentError(`Content Addressed Chunk must not exceed ${CHUNK_SIZE + Span.LENGTH} bytes.`, data)
    }

    if (isSOC && data.length > CHUNK_SIZE + Span.LENGTH + Signature.LENGTH + Identifier.LENGTH) {
      throw new BeeArgumentError(
        `Single Owner Chunk must not exceed ${CHUNK_SIZE + Span.LENGTH + Signature.LENGTH + Identifier.LENGTH} bytes.`,
        data,
      )
    }

    return api.upload(this.context.getRequestOptionsForCall(requestOptions), data, stamp, options)
  }

  /**
   * Downloads a chunk as a `Uint8Array`.
   *
   * @param reference Bee chunk reference in hex string (either 64 or 128 chars long) or ENS domain.
   * @param options Options that affects the request behavior
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async download(
    reference: Reference | Uint8Array | string,
    options?: DownloadOptions,
    requestOptions?: BeeRequestOptions,
  ): Promise<Uint8Array> {
    const ref = new Reference(reference)

    if (options) {
      options = DownloadOptionsSchema.parse(options)
    }

    return api.download(this.context.getRequestOptionsForCall(requestOptions), ref, options)
  }

  /**
   * Opens a WebSocket stream to the node's `/chunks/stream` endpoint, over which chunk downloads
   * and uploads are pipelined on one connection. Requires Bee 2.8.4 or newer.
   *
   * Uploads on the stream are always direct: {@link ChunkStream.put} resolves once the node has
   * pushed the chunk to the network.
   *
   * In browsers, the `headers` of the request options are not sent, because browsers cannot set
   * WebSocket headers.
   *
   * @example
   * ```ts
   * const stream = await bee.chunk.openStream({ postageBatchId })
   *
   * await stream.put(chunk)
   * const data = await stream.get(chunk.address)
   *
   * await stream.close()
   * ```
   *
   * @param options Default batch for uploads, caching, and how many requests may wait for a reply.
   * @param requestOptions Options for the connection request, such as headers (Node.js only).
   * @throws BeeError when the node does not support the stream protocol.
   */
  async openStream(options?: ChunkStreamOptions, requestOptions?: BeeRequestOptions): Promise<ChunkStream> {
    return openChunkStream(this.context.url, this.context.getRequestOptionsForCall(requestOptions).headers, options)
  }
}
