import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js"
import { isJSONRPCRequest } from "@modelcontextprotocol/sdk/types.js"

const minute = 60_000

/** Reserve a call, or return the seconds until the oldest call expires. */
export function createToolRateLimit(
  env: NodeJS.ProcessEnv,
  now = () => performance.now()
) {
  const value = env.BNBCHAIN_MCP_TOOL_CALLS_PER_MINUTE ?? "120"
  const limit = Number(value)
  if (!/^\d+$/.test(value) || limit < 1 || limit > 1_000_000) {
    throw new Error(
      "BNBCHAIN_MCP_TOOL_CALLS_PER_MINUTE must be an integer between 1 and 1000000"
    )
  }

  // A ring of admitted timestamps bounds memory without timers or per-client state.
  const calls: number[] = []
  let next = 0
  return () => {
    const time = now()
    const oldest = calls[next]
    if (oldest !== undefined && time - oldest < minute) {
      return Math.ceil((minute - (time - oldest)) / 1000)
    }
    calls[next] = time
    next = (next + 1) % limit
    return 0
  }
}

// Intercept requests before dispatch so a rejected confirmation keeps its token.
export function limitToolCalls(transport: Transport, reserve: () => number) {
  const limited: Transport = {
    get sessionId() {
      return transport.sessionId
    },
    start: () => transport.start(),
    close: () => transport.close(),
    send: (message, options) => transport.send(message, options)
  }
  transport.onclose = () => limited.onclose?.()
  transport.onerror = (error) => limited.onerror?.(error)
  transport.onmessage = (message, extra) => {
    if (isJSONRPCRequest(message) && message.method === "tools/call") {
      const delay = reserve()
      if (delay > 0) {
        const text = `Tool call rate limit reached. Retry in ${delay} s.`
        transport
          .send({
            jsonrpc: "2.0",
            id: message.id,
            result: { isError: true, content: [{ type: "text", text }] }
          })
          .catch((error) => limited.onerror?.(error))
        return
      }
    }
    limited.onmessage?.(message, extra)
  }
  return limited
}
