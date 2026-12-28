#!/usr/bin/env node
import { startSSEServer } from "./server/sse"
import { startStdioServer } from "./server/stdio"
import logger from "./utils/logger"

const args = process.argv.slice(2)
const sseMode = args.includes("--sse") || args.includes("-s")

async function main() {
  const server = sseMode ? await startSSEServer() : await startStdioServer()

  if (!server) {
    logger.error("Failed to start server")
    process.exit(1)
  }

  const handleShutdown = async () => {
    await server.close()
    process.exit(0)
  }
  // Handle process termination
  process.on("SIGINT", handleShutdown)
  process.on("SIGTERM", handleShutdown)
}

main().catch((error) => {
  logger.error(
    "Failed to start server",
    error instanceof Error ? error.message : String(error)
  )
  process.exit(1)
})
