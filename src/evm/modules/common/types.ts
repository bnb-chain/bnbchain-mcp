import { isAddress } from "viem"
import { normalize } from "viem/ens"
import { z } from "zod"

import { isSupportedNetwork } from "@/evm/chains.js"

const supportedNetworkParam = z
  .string()
  .refine(
    isSupportedNetwork,
    "Unsupported network or chain ID. Use get_supported_networks() to list supported networks."
  )

export const defaultNetworkParam = supportedNetworkParam
  .describe(
    "Network name or decimal chain ID (e.g. 'bsc' or '56'). Defaults to BSC testnet."
  )
  .default("bsc-testnet")

export const requiredNetworkParam = supportedNetworkParam.describe(
  "Network name or decimal chain ID (e.g. 'bsc' or '56'). Required for write operations."
)

export const addressParam = z
  .string()
  .refine(
    (value) => isAddress(value),
    "Expected a lowercase or EIP-55 checksummed EVM address."
  )

// Match the transfer services' ENS support without issuing an RPC during preview.
export function isAddressOrEns(value: string): boolean {
  if (!value.includes(".")) return isAddress(value)
  try {
    normalize(value)
    return true
  } catch {
    return false
  }
}

export const addressOrEnsParam = z
  .string()
  .refine(
    isAddressOrEns,
    "Expected a lowercase or EIP-55 checksummed EVM address or a valid ENS name."
  )

export const networkSchema = z
  .string()
  .describe(
    "Network name (e.g. 'bsc', 'bsc-testnet', 'opbnb', 'opbnb-testnet', 'ethereum', 'base', etc.) or chain ID. Supports others main popular networks. Defaults to BSC testnet."
  )
  .optional()

export const privateKeyParam = z
  .string()
  .describe(
    "Private key in hex format (with or without 0x prefix). Prefer setting PRIVATE_KEY in the MCP server environment; do not pass the private key in tool parameters when avoidable, as it may be stored in conversation or request logs. This value is used only for signing and is not stored by the server."
  )
  .default(process.env.PRIVATE_KEY as string)

/** Positive decimal string for amounts (e.g. '0.1', '100'). Rejects empty, negative, zero, and non-numeric. */
export const positiveAmountParam = z
  .string()
  .regex(
    /^\d+(\.\d+)?$/,
    "Amount must be a positive number (e.g. '0.1' or '100')"
  )
  .refine((v) => Number(v) > 0, "Amount must be greater than zero")
