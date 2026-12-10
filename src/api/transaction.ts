import { TransactionId } from '@ethersphere/core-sdk'
import type { BeeRequestOptions, NumberString, TransactionInfo, TransactionResendResult } from '../types/index.js'
import {
  GetAllTransactionsResponse,
  GetTransactionResponse,
  TransactionHashResponse,
  TransactionResendResponse,
} from '../types/schema/transactions.js'
import { http } from '../utils/http.js'

const transactionsEndpoint = 'transactions'

/**
 * Raw HTTP calls for the `/transactions` endpoint.
 */

export async function getAllTransactions(requestOptions: BeeRequestOptions): Promise<TransactionInfo[]> {
  const response = await http<unknown>(requestOptions, {
    url: transactionsEndpoint,
    responseType: 'json',
  })

  return GetAllTransactionsResponse.parse(response.data).pendingTransactions
}

export async function getTransaction(requestOptions: BeeRequestOptions, hash: TransactionId): Promise<TransactionInfo> {
  const response = await http<unknown>(requestOptions, {
    url: `${transactionsEndpoint}/${hash}`,
    responseType: 'json',
  })

  return GetTransactionResponse.parse(response.data)
}

export async function resendTransaction(
  requestOptions: BeeRequestOptions,
  hash: TransactionId,
  gasFeeBumpPercent?: number,
  gasPrice?: NumberString,
): Promise<TransactionResendResult> {
  const headers: Record<string, string> = {}

  if (gasFeeBumpPercent !== undefined) {
    headers['gas-fee-bump-percent'] = String(gasFeeBumpPercent)
  }

  if (gasPrice) {
    headers['gas-price'] = gasPrice
  }

  const response = await http<unknown>(requestOptions, {
    method: 'post',
    headers,
    url: `${transactionsEndpoint}/${hash}`,
    responseType: 'json',
  })

  return TransactionResendResponse.parse(response.data)
}

export async function cancelTransaction(
  requestOptions: BeeRequestOptions,
  hash: TransactionId,
  gasPrice?: NumberString,
): Promise<TransactionId> {
  const headers: Record<string, string> = {}

  if (gasPrice) {
    headers['gas-price'] = gasPrice
  }

  const response = await http<unknown>(requestOptions, {
    method: 'delete',
    headers,
    url: `${transactionsEndpoint}/${hash}`,
    responseType: 'json',
  })

  return TransactionHashResponse.parse(response.data).transactionHash
}
