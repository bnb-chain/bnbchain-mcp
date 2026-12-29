import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { Hex } from "viem"
import { z } from "zod"

import * as services from "@/gnfd/services"
import { mcpToolRes } from "@/utils/helper"
import { networkParam, privateKeyParam } from "./common"
import { gnfdToolError } from "./result"

// Keep the wallet schema out of keyless queries, including its environment fallback.
export function accountParams(useWallet: boolean) {
  const address = z.string().describe("The account address to query")
  const wallet = useWallet
    ? { privateKey: privateKeyParam.transform((key) => key as Hex) }
    : {}
  return {
    address: useWallet ? address.optional() : address.trim().min(1),
    ...wallet
  }
}

export function registerAccountReadTools(server: McpServer, useWallet = false) {
  // Get account balance
  server.tool(
    "gnfd_get_account_balance",
    "Get the balance for an account",
    {
      network: networkParam,
      ...accountParams(useWallet)
    },
    async ({ network, ...owner }) => {
      try {
        const balance = await services.getAccountBalance(network, owner)
        return mcpToolRes.success(balance)
      } catch (error) {
        return gnfdToolError(error, "fetching account balance")
      }
    }
  )

  // Get all storage providers
  server.tool(
    "gnfd_get_all_sps",
    "Get a list of all storage providers in the Greenfield network",
    {
      network: networkParam
    },
    async ({ network }) => {
      try {
        const sps = await services.getAllSps(network)
        return mcpToolRes.success(sps)
      } catch (error) {
        return gnfdToolError(error, "fetching storage providers")
      }
    }
  )
}
