import { Bytes, Reference } from '@ethersphere/core-sdk'
import { BeeArgumentError } from './error.js'

const PLAIN_REFERENCE_LENGTH = 32
const ENCRYPTED_REFERENCE_LENGTH = 64
const VERSION_LEGACY = 0
const VERSION_NONCE = 1

/**
 * A reference published under an ACT: legacy (32 or 64 bytes) or version 1 (`Enc(ref) ‖ nonce ‖ version byte`, 81 bytes).
 */
export class ActReference extends Bytes {
  readonly version: number
  readonly body: Uint8Array
  readonly nonce: Uint8Array | null

  constructor(bytes: ActReference | Reference | Uint8Array | string) {
    super(bytes)

    const length = this.bytes.length

    if (length === PLAIN_REFERENCE_LENGTH || length === ENCRYPTED_REFERENCE_LENGTH) {
      this.version = VERSION_LEGACY
      this.body = this.bytes.slice()
      this.nonce = null

      return
    }

    if (length % 2 === 0 || length <= ENCRYPTED_REFERENCE_LENGTH + 1) {
      throw new BeeArgumentError(`Invalid ACT reference: length ${length}`, bytes)
    }

    const nonceLength = length - 1 - ENCRYPTED_REFERENCE_LENGTH
    const versionByte = this.bytes[length - 1]!

    if (versionByte === 0 || versionByte % nonceLength !== 0) {
      throw new BeeArgumentError(
        `Invalid ACT reference: version byte ${versionByte}, nonce length ${nonceLength}`,
        bytes,
      )
    }

    this.version = versionByte / nonceLength

    if (this.version !== VERSION_NONCE) {
      throw new BeeArgumentError(`Unsupported ACT reference version: ${this.version}`, bytes)
    }

    this.body = this.bytes.slice(0, ENCRYPTED_REFERENCE_LENGTH)
    this.nonce = this.bytes.slice(ENCRYPTED_REFERENCE_LENGTH, length - 1)
  }

  /** Whether this is a 32 or 64 byte reference from before version 1. */
  isLegacy(): boolean {
    return this.version === VERSION_LEGACY
  }

  /** Encodes a legacy reference as a CID; version 1 references have no CID form. */
  toCid(type: 'feed' | 'manifest'): string {
    if (!this.isLegacy()) {
      throw new BeeArgumentError('ActReference#toCid: a version 1 ACT reference cannot be encoded as a CID', this)
    }

    return new Reference(this.bytes).toCid(type)
  }

  /** Whether `value` parses as an ACT reference. */
  static isValid(value: Uint8Array | string): boolean {
    try {
      new ActReference(value)

      return true
    } catch {
      return false
    }
  }
}

/** Parses a reference Bee accepts or returns: a plain or encrypted {@link Reference}, or a version 1 {@link ActReference}. */
export function toReferenceOrActReference(
  value: ActReference | Reference | Uint8Array | string,
): Reference | ActReference {
  if (value instanceof Reference || value instanceof ActReference) {
    return value
  }

  try {
    return new Reference(value)
  } catch {
    return new ActReference(value)
  }
}
