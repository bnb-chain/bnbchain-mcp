import "dotenv/config"

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"

import Logger from "@/utils/logger"
import { startServer } from "./base"
import { createToolRateLimit, limitToolCalls } from "./tool-rate-limit"

// Start the server
export const startStdioServer = async () => {
  const reserve = createToolRateLimit(process.env)
  try {
    const server = startServer("full")
    const transport = new StdioServerTransport()
    // using error level to show the message for stdio mode
    Logger.error("BNBChain MCP Server running on stdio mode")

    transport.onclose = () => {
      Logger.error("Stdio server closed")
    }
    transport.onerror = (error) => {
      Logger.error("Stdio server error:", error)
    }

    await server.connect(limitToolCalls(transport, reserve))
    return server
  } catch (error) {
    Logger.error("Error starting BNBChain MCP Stdio server:", error)
  }
}
