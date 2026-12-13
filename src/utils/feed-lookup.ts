import { FeedIndex } from '@ethersphere/core-sdk'
import { BeeArgumentError } from './error.js'

export interface FeedLookupOptions {
  at?: number
  after?: FeedIndex | number
}

/**
 * Query parameters for a lookup of a feed's latest update. Only options Bee understands are sent.
 */
export function makeFeedLookupParams(options?: FeedLookupOptions): Record<string, string | number> {
  const params: Record<string, string | number> = {}

  if (options?.at !== undefined) {
    params.at = options.at
  }

  if (options?.after !== undefined) {
    params.after = toIndexParam(options.after)
  }

  return params
}

function toIndexParam(value: FeedIndex | number): string {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new BeeArgumentError('after must be a non-negative integer', value)
    }

    return String(value)
  }

  return new FeedIndex(value).toBigInt().toString()
}
