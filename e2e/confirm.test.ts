import "reflect-metadata"

import { beforeAll, describe, expect, it, spyOn } from "bun:test"
import { registerConfirmTools } from "@/confirm/tools"
import * as services from "@/evm/services/index"
import { createPendingIntent } from "@/utils/pendingTransferStore"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

import { getClientWithConfirmFlow, parseText } from "./util"

const responseText = (
  result: Awaited<ReturnType<Client["callTool"]>>
): string => {
  const first = Array.isArray(result.content) ? result.content[0] : undefined
  if (first?.type !== "text") throw new Error("Expected a text response")
  return first.text
}

describe("Confirm transfer flow (preview then confirm)", () => {
  let client: Client
  beforeAll(async () => {
    client = await getClientWithConfirmFlow()
  })
  const privateKey = process.env.PRIVATE_KEY as string
  const network = "bsc-testnet"
  const toAddress = "0x0000000000000000000000000000000000000001"
  const amount = "0.0001"

  it("transfer_native_token returns preview and confirmToken when skipConfirmation is false", async () => {
    const res = await client.callTool({
      name: "transfer_native_token",
      arguments: {
        toAddress,
        amount,
        network,
        privateKey,
        skipConfirmation: false
      }
    })
    const text = responseText(res)
    const obj = parseText<{
      preview?: { toAddress: string; amount: string; network: string }
      confirmToken?: string
      message?: string
    }>(text)
    expect(obj.preview).toBeDefined()
    expect(obj.preview?.toAddress).toBe(toAddress)
    expect(obj.preview?.amount).toBe(amount)
    expect(obj.confirmToken).toBeDefined()
    expect(typeof obj.confirmToken).toBe("string")
    expect((obj.confirmToken as string).length).toBeGreaterThan(0)
  })

  it("confirm_transfer executes with valid token and returns txHash", async () => {
    const previewRes = await client.callTool({
      name: "transfer_native_token",
      arguments: {
        toAddress,
        amount,
        network,
        privateKey,
        skipConfirmation: false
      }
    })
    const previewText = responseText(previewRes)
    const previewObj = parseText<{ confirmToken?: string }>(previewText)
    const token = previewObj.confirmToken
    expect(token).toBeDefined()

    const confirmRes = await client.callTool({
      name: "confirm_transfer",
      arguments: {
        confirmToken: token,
        privateKey
      }
    })
    const confirmText = responseText(confirmRes)
    const confirmObj = parseText<{
      success?: boolean
      txHash?: string
      toAddress?: string
    }>(confirmText)
    expect(confirmObj.success).toBe(true)
    expect(confirmObj.txHash).toStartWith("0x")
    expect(confirmObj.toAddress).toBe(toAddress)
  })

  it("confirm_transfer with invalid token returns error", async () => {
    const res = await client.callTool({
      name: "confirm_transfer",
      arguments: {
        confirmToken: "invalid-token-12345",
        privateKey
      }
    })
    const text = responseText(res)
    expect(text.toLowerCase()).toContain("error")
    expect(text.toLowerCase()).toContain("invalid")
  })
})

it("confirm_transfer rejects a consumed token after a lost response", async () => {
  const server = new McpServer({ name: "confirm-test", version: "1" })
  const client = new Client({ name: "confirm-client", version: "1" })
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair()
  const send = spyOn(services, "transferETH").mockResolvedValue("0x1234")
  const preview = () =>
    createPendingIntent({
      type: "transfer_native_token",
      params: {
        toAddress: "0x0000000000000000000000000000000000000001",
        amount: "0.0001"
      },
      network: "bsc-testnet"
    }).token
  const confirm = (confirmToken: string) =>
    client.callTool({
      name: "confirm_transfer",
      arguments: { confirmToken, privateKey: "mock" }
    })

  try {
    registerConfirmTools(server)
    await server.connect(serverTransport)
    await client.connect(clientTransport)

    const token = preview()
    // Drop the successful reply before the caller can record the hash.
    const lostReply = confirm(token).then((result) => {
      expect(JSON.parse(responseText(result))).toMatchObject({
        success: true,
        txHash: "0x1234"
      })
      throw new Error("Response lost")
    })
    await expect(lostReply).rejects.toThrow("Response lost")
    expect(send).toHaveBeenCalledTimes(1)

    const replay = await confirm(token)
    expect(replay.isError).toBe(true)
    expect(responseText(replay)).toContain(
      "Invalid or expired confirmation token"
    )
    expect(send).toHaveBeenCalledTimes(1)

    const freshToken = preview()
    expect(freshToken).not.toBe(token)
    const fresh = await confirm(freshToken)
    expect(JSON.parse(responseText(fresh)).success).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    send.mockRestore()
    await client.close()
    await server.close()
  }
})
