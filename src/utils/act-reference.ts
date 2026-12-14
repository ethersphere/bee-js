import { ActReference, Bytes, Reference } from '@ethersphere/core-sdk'

/** Version 1 ACT references (81 bytes) become ActReference, everything else Reference. */
export function toReferenceOrActReference(
  value: ActReference | Reference | Bytes | Uint8Array | string,
): Reference | ActReference {
  if (value instanceof ActReference) {
    return value
  }

  if (isActReferenceLength(value)) {
    return new ActReference(value)
  }

  return new Reference(value)
}

function isActReferenceLength(value: Bytes | Uint8Array | string): boolean {
  if (typeof value === 'string') {
    return value.replace(/^0x/, '').length === ActReference.LENGTH * 2
  }

  return (value instanceof Uint8Array || value instanceof Bytes) && value.length === ActReference.LENGTH
}
