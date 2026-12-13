// RECONSTRUCTION: this file is missing from feat/act-v1-references (2de2c91). ActReference comes from core-sdk.
import { ActReference, Bytes, Reference } from '@ethersphere/core-sdk'

export { ActReference }

/** Version 1 ACT references (81 bytes) become ActReference, everything else Reference. */
export function toReferenceOrActReference(
  value: ActReference | Reference | Bytes | Uint8Array | string,
): Reference | ActReference {
  if (value instanceof ActReference) {
    return value
  }

  // A Reference parses CIDs and lost-class objects; only an 81-byte value is a version 1 ACT reference.
  if (typeof value === 'string' && value.replace(/^0x/, '').length === ActReference.LENGTH * 2) {
    return new ActReference(value)
  }

  if (value instanceof Uint8Array && value.length === ActReference.LENGTH) {
    return new ActReference(value)
  }

  if (value instanceof Bytes && value.length === ActReference.LENGTH) {
    return new ActReference(value)
  }

  return new Reference(value)
}
