import { z } from "zod"

export { greenfieldPrivateKeyParam as privateKeyParam } from "@/utils/privateKey.js"

// Common parameters
export const networkParam = z
  .enum(["testnet", "mainnet"])
  .optional()
  .default("testnet")
  .describe("Network name (e.g. 'testnet', 'mainnet'). Defaults to testnet.")

export const bucketNameParam = z
  .string()
  .optional()
  .default("created-by-bnbchain-mcp")
  .describe(
    "The bucket name to use. If not provided, will use default 'created-by-bnbchain-mcp'"
  )

/** Positive decimal string for BNB/token amounts (e.g. '0.1', '100'). */
export const positiveAmountParam = z
  .string()
  .regex(
    /^\d+(\.\d+)?$/,
    "Amount must be a positive number (e.g. '0.1' or '100')"
  )
  .refine((v) => Number(v) > 0, "Amount must be greater than zero")
