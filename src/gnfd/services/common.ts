import type { BaseAccount } from "@bnb-chain/greenfield-cosmos-types/cosmos/auth/v1beta1/auth"
import type { TxResponse } from "@bnb-chain/greenfield-js-sdk"
import type { Hex } from "viem"

import { errorCode, redactDiagnostic } from "@/utils/diagnostics"
import Logger from "@/utils/logger"
import { type ApiResponse, response } from "../util"
import { FilePolicyError } from "./local-files"

// FilePolicyError messages are authored locally and exclude filesystem paths.
// SDK exceptions and responses may contain credentials in arbitrary fields.
export function serviceFailure(message: string, error: unknown) {
  const detail =
    error instanceof FilePolicyError ? `: ${error.message}` : errorCode(error)
  Logger.error(message + detail)
  return response.fail<never>(message + detail)
}

/**
 * Execute a transaction with proper error handling
 * @param tx Transaction to execute
 * @param account Account details
 * @param privateKey Private key for signing
 * @param operationName Name of operation for logging
 * @param successDetail Additional details for success message
 */
export const executeTransaction = async <T = void>(
  tx: TxResponse,
  account: BaseAccount,
  privateKey: Hex,
  operationName: string,
  successDetail: string
): Promise<ApiResponse<T> & { txHash?: string }> => {
  const denom = "BNB"

  try {
    // Simulate transaction to get gas estimate
    const simulateTx = await tx.simulate({
      denom
    })

    // Broadcast transaction
    const txRes = await tx.broadcast({
      denom,
      gasLimit: Number(simulateTx?.gasLimit),
      gasPrice: simulateTx?.gasPrice || "5000000000",
      payer: account.address,
      granter: "",
      privateKey: privateKey
    })

    if (txRes.code === 0) {
      Logger.debug(`${operationName} ${successDetail} success`)
      return response.success<T>(`${operationName} successful`, {
        txHash: txRes.transactionHash
      } as T)
    }
    const hash = txRes.transactionHash
    const reference =
      typeof hash === "string" && /^(?:0x)?[a-f0-9]{64}$/i.test(hash)
        ? `, hash=${hash}`
        : ""
    const message = redactDiagnostic(
      `${operationName} failed:${errorCode(txRes)}${reference}`,
      privateKey
    )
    Logger.error(message)
    return response.fail<T>(message)
  } catch (error) {
    return serviceFailure(`${operationName} failed`, error)
  }
}
