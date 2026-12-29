import "dotenv/config"

import { once } from "node:events"
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js"
import express from "express"

import Logger from "@/utils/logger"
import { startServer } from "./base"
import { sseAccess, sseConfig } from "./sse-access"
import { createToolRateLimit, limitToolCalls } from "./tool-rate-limit"

export const startSSEServer = async (env: NodeJS.ProcessEnv = process.env) => {
  const config = sseConfig(env)
  // All sessions on this listener share the same budget, including reconnects.
  const reserve = createToolRateLimit(env)
  const app = express()
  const transports = new Map<string, SSEServerTransport>()
  app.use(sseAccess(config))

  app.get("/sse", async (_, res) => {
    // Each MCP server instance owns a single transport and its callbacks.
    const server = startServer(config.signing ? "full" : "read-only")
    const transport = new SSEServerTransport("/messages", res)
    transports.set(transport.sessionId, transport)
    res.once("close", () => transports.delete(transport.sessionId))

    try {
      await server.connect(limitToolCalls(transport, reserve))
    } catch {
      Logger.error("Error opening SSE connection")
      transports.delete(transport.sessionId)
      if (!res.headersSent) res.status(500)
      res.end()
    }
  })

  app.post("/messages", async (req, res) => {
    const { sessionId } = req.query
    const transport = typeof sessionId === "string" && transports.get(sessionId)
    if (!transport) {
      res.status(400).send("No transport found for sessionId")
      return
    }
    try {
      await transport.handlePostMessage(req, res)
    } catch {
      Logger.error("Error handling SSE message")
      if (!res.headersSent) res.sendStatus(500)
      else res.end()
    }
  })

  const listener = app.listen(config.port, config.host)
  await once(listener, "listening")
  const address = listener.address()
  if (!address || typeof address === "string")
    throw new Error("Missing SSE address")
  Logger.info(
    `BNBChain MCP SSE server listening on ${address.address} port ${address.port}`
  )
  return {
    address,
    async close() {
      const closed = once(listener, "close")
      listener.close()
      await Promise.all(
        Array.from(transports.values(), (transport) => transport.close())
      )
      await closed
    }
  }
}
