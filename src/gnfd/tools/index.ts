import "reflect-metadata"

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

import { registerAccountReadTools } from "./account"
import { registerPaymentReadTools, registerPaymentTools } from "./payment"
import { registerStorageReadTools, registerStorageTools } from "./storage"

export * from "./common"

export function registerGnfdReadTools(server: McpServer) {
  registerAccountReadTools(server)
  registerStorageReadTools(server)
  registerPaymentReadTools(server)
}

/**
 * Register all Greenfield-related tools
 */
export function registerGnfdTools(server: McpServer) {
  registerAccountReadTools(server, true)
  registerStorageTools(server)
  registerPaymentTools(server)
}
