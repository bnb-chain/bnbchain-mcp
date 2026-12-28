import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

import { registerConfirm } from "@/confirm/index.js"
import { registerDappbay } from "@/dappbay/index.js"
import { registerEVM, registerEVMReadTools } from "@/evm/index.js"
import { registerGnfd } from "@/gnfd/index.js"
import { registerGnfdReadTools } from "@/gnfd/tools/index.js"
import Logger from "@/utils/logger.js"

// Create and start the MCP server
export const startServer = (mode: "read-only" | "full") => {
  try {
    // Create a new MCP server instance
    const server = new McpServer({
      name: "BNBChain MCP Server",
      version: "1.0.0"
    })

    // Only register privileged tools on trusted transports. The SDK uses
    // this registry for both discovery and direct calls by tool name.
    if (mode === "full") {
      registerEVM(server)
      registerGnfd(server)
      registerConfirm(server)
    } else {
      registerEVMReadTools(server)
      registerGnfdReadTools(server)
    }
    registerDappbay(server)
    return server
  } catch (error) {
    Logger.error("Failed to initialize server:", error)
    process.exit(1)
  }
}
