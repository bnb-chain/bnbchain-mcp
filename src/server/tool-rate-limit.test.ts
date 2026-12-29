import "reflect-metadata"

import { describe, expect, it, spyOn } from "bun:test"
import { registerConfirmTools } from "@/confirm/tools"
import * as transfers from "@/evm/services/transfer"
import { createPendingIntent } from "@/utils/pendingTransferStore"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { createToolRateLimit, limitToolCalls } from "./tool-rate-limit"

describe("Tool call rate limit", () => {
  it("allows a burst of 120 calls by default and rejects invalid limits", () => {
    const reserve = createToolRateLimit({}, () => 0)
    for (let i = 0; i < 120; i++) expect(reserve()).toBe(0)
    expect(reserve()).toBe(60)
    for (const value of ["", " ", "0", "-1", "1.5", "1e2", "1000001"]) {
      expect(() =>
        createToolRateLimit({ BNBCHAIN_MCP_TOOL_CALLS_PER_MINUTE: value })
      ).toThrow("BNBCHAIN_MCP_TOOL_CALLS_PER_MINUTE")
    }
  })

  it("expires each call separately and never charges a rejection", () => {
    let now = 0
    const reserve = createToolRateLimit(
      { BNBCHAIN_MCP_TOOL_CALLS_PER_MINUTE: "2" },
      () => now
    )
    expect(reserve()).toBe(0)
    now = 10_000
    expect(reserve()).toBe(0)
    expect(reserve()).toBe(50)
    now = 59_999
    expect(reserve()).toBe(1)
    now = 60_000
    expect(reserve()).toBe(0)
    expect(reserve()).toBe(10)
    now = 70_000
    expect(reserve()).toBe(0)
    expect(reserve()).toBe(50)
  })

  it("rejects a confirmation before consuming the token or sending funds", async () => {
    let now = 0
    const reserve = createToolRateLimit(
      { BNBCHAIN_MCP_TOOL_CALLS_PER_MINUTE: "1" },
      () => now
    )
    const server = new McpServer({ name: "test-server", version: "1" })
    const client = new Client({ name: "test-client", version: "1" })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    const send = spyOn(transfers, "transferETH").mockResolvedValue("0x1234")
    const confirm = (confirmToken: string) =>
      client.callTool({
        name: "confirm_transfer",
        arguments: { confirmToken, privateKey: "dummy" }
      })
    try {
      registerConfirmTools(server)
      await server.connect(limitToolCalls(remote, reserve))
      await client.connect(local)
      const { token } = createPendingIntent({
        type: "transfer_native_token",
        network: "bsc-testnet",
        params: {
          toAddress: "0x0000000000000000000000000000000000000001",
          amount: "1"
        }
      })
      expect((await confirm("invalid")).content).toMatchObject([
        { text: expect.stringContaining("Invalid or expired") }
      ])
      expect(await confirm(token)).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining("Retry in 60 s") }]
      })
      expect(send).not.toHaveBeenCalled()
      now = 60_000
      expect((await confirm(token)).isError).not.toBe(true)
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      send.mockRestore()
      await client.close()
      await server.close()
    }
  })
})
