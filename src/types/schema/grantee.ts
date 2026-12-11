import { PublicKey, Reference } from '@ethersphere/core-sdk'
import { z } from 'zod'
import { ActReference } from '../../utils/act-reference.js'

export const GetGranteesBodyResponse = z.array(z.string().transform(s => new PublicKey(s)))

export const GranteesResultBodyResponse = z.object({
  ref: z.string().transform(s => new ActReference(s)),
  historyref: z.string().transform(s => new Reference(s)),
})
