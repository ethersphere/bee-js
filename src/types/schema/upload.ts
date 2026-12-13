import { Reference } from '@ethersphere/core-sdk'
import { z } from 'zod'
import { ActReference } from '../../utils/act-reference.js'

export const UploadResultBody = z.object({
  reference: z.string().transform(s => new Reference(s)),
})

export const ActUploadResultBody = z.object({
  reference: z.string().transform(s => new ActReference(s)),
})

/**
 * Parses the reference of an upload response. The type follows the request, not the length:
 * an ACT upload always yields an ActReference, also for the legacy 64-byte references of older Bee versions.
 */
export function parseUploadReference(data: unknown, act: boolean | undefined): Reference | ActReference {
  return act ? ActUploadResultBody.parse(data).reference : UploadResultBody.parse(data).reference
}
