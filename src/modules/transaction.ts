import { TransactionId } from '@ethersphere/core-sdk'
import type {
  BeeRequestOptions,
  NumberString,
  TransactionInfo,
  TransactionResendOptions,
  TransactionResendResult,
} from '../types/index.js'
import { BeeArgumentError } from '../utils/error.js'
import { asNumberString } from '../utils/type.js'
import * as api from '../api/transaction.js'
import type { BeeContext } from './context.js'

/**
 * Pending transaction operations for the Bee node's `/transactions` queue.
 *
 * Accessed as `bee.transaction`.
 */
export class Transaction {
  constructor(private readonly context: BeeContext) {}

  /**
   * Fetches the list of all current pending transactions for the Bee node.
   *
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async getAll(requestOptions?: BeeRequestOptions): Promise<TransactionInfo[]> {
    return api.getAllTransactions(this.context.getRequestOptionsForCall(requestOptions))
  }

  /**
   * Fetches the transaction information for a specific pending transaction.
   *
   * @param transactionHash Hash of the transaction
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async get(
    transactionHash: TransactionId | Uint8Array | string,
    requestOptions?: BeeRequestOptions,
  ): Promise<TransactionInfo> {
    const hash = new TransactionId(transactionHash)

    return api.getTransaction(this.context.getRequestOptionsForCall(requestOptions), hash)
  }

  /** @deprecated Use {@link resend}; this returns only the hash of the replacement transaction. */
  async rebroadcast(
    transactionHash: TransactionId | Uint8Array | string,
    requestOptions?: BeeRequestOptions,
  ): Promise<TransactionId> {
    return (await this.resend(transactionHash, undefined, requestOptions)).transactionHash
  }

  /** Replaces a pending transaction with one paying higher fees; Bee raises them by at least 15%. */
  async resend(
    transactionHash: TransactionId | Uint8Array | string,
    options?: TransactionResendOptions,
    requestOptions?: BeeRequestOptions,
  ): Promise<TransactionResendResult> {
    const hash = new TransactionId(transactionHash)
    const bump = options?.gasFeeBumpPercent

    if (bump !== undefined && (!Number.isInteger(bump) || bump < 15 || bump > 100)) {
      throw new BeeArgumentError('gasFeeBumpPercent must be an integer between 15 and 100', bump)
    }
    const gasPrice = options?.gasPrice ? asNumberString(options.gasPrice, { min: 0n, name: 'gasPrice' }) : undefined

    return api.resendTransaction(this.context.getRequestOptionsForCall(requestOptions), hash, bump, gasPrice)
  }

  /**
   * Cancels a currently pending transaction.
   *
   * @param transactionHash Hash of the transaction
   * @param gasPrice Optional gas price
   * @param requestOptions Options for making requests, such as timeouts, custom HTTP agents, headers, etc.
   */
  async cancel(
    transactionHash: TransactionId | Uint8Array | string,
    gasPrice?: NumberString | string | bigint,
    requestOptions?: BeeRequestOptions,
  ): Promise<TransactionId> {
    const hash = new TransactionId(transactionHash)
    const gasPriceString = gasPrice ? asNumberString(gasPrice, { min: 0n, name: 'gasPrice' }) : undefined

    return api.cancelTransaction(this.context.getRequestOptionsForCall(requestOptions), hash, gasPriceString)
  }
}
