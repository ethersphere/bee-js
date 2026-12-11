import { Reference } from '@ethersphere/core-sdk'
import { z } from 'zod'
import { ActReference, toReferenceOrActReference } from './act-reference.js'

export class ResourceLocator {
  constructor(private raw: ActReference | Reference | Uint8Array | string) {}

  toString() {
    const asString = z.string().safeParse(this.raw)

    if (asString.success && asString.data.includes('.eth')) {
      return asString.data
    }

    return toReferenceOrActReference(this.raw).toHex()
  }
}
