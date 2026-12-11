import { z } from 'zod'
import { toReferenceOrActReference } from '../../utils/act-reference.js'

export const UploadResultBody = z.object({
  reference: z.string().transform(s => toReferenceOrActReference(s)),
})
