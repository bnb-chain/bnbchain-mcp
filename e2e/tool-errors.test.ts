import "reflect-metadata"

import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { registerConfirmTools } from "@/confirm/tools"
import { registerWalletTools } from "@/evm/modules/wallet/tools"
import * as evm from "@/evm/services/clients"
import * as accounts from "@/gnfd/services/account"
import * as buckets from "@/gnfd/services/bucket"
import * as objects from "@/gnfd/services/object"
import * as payments from "@/gnfd/services/payment"
import { registerPaymentTools } from "@/gnfd/tools/payment"
import { registerStorageTools } from "@/gnfd/tools/storage"
import { response } from "@/gnfd/util"
import { mcpToolRes, safeStringify } from "@/utils/helper"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

describe("MCP tool execution errors", () => {
  const client = new Client({ name: "test-client", version: "1" })
  const server = new McpServer({ name: "test-server", version: "1" })

  beforeAll(async () => {
    registerStorageTools(server)
    registerPaymentTools(server)
    registerWalletTools(server)
    registerConfirmTools(server)
    const [local, remote] = InMemoryTransport.createLinkedPair()
    await server.connect(remote)
    await client.connect(local)
  })

  afterAll(async () => {
    await client.close()
    await server.close()
  })

  function call(name: string, args: Record<string, unknown> = {}) {
    return client.callTool({
      name,
      arguments: { privateKey: "not-a-key", ...args }
    })
  }

  it("flags upload and download failures and preserves their JSON", async () => {
    const failure = { status: "error", message: "File unavailable" } as const
    const upload = spyOn(objects, "createFile").mockResolvedValue(failure)
    const download = spyOn(objects, "downloadObject").mockResolvedValue(failure)
    try {
      const results = [
        await call("gnfd_create_file", { filePath: "sample.txt" }),
        await call("gnfd_download_object", { objectName: "sample.txt" })
      ]
      for (const result of results) {
        expect(result.isError).toBe(true)
        expect(result.content).toEqual([
          { type: "text", text: JSON.stringify(failure, null, 2) }
        ])
      }
    } finally {
      upload.mockRestore()
      download.mockRestore()
    }
  })

  it("keeps caller keys and SDK details out of tool errors", async () => {
    const key = "caller-key-fixture"
    const derive = spyOn(evm, "getAddressFromPrivateKey").mockImplementation(
      () => {
        throw new Error(`Invalid input 0x${key}`)
      }
    )
    const query = spyOn(accounts, "getPaymentAccounts").mockRejectedValue(
      new Error("opaque-sdk-fixture")
    )
    try {
      const wallet = await call("get_address_from_private_key", {
        privateKey: key
      })
      expect(wallet.isError).toBe(true)
      expect(JSON.stringify(wallet)).not.toContain(key)
      expect(JSON.stringify(wallet)).toContain("[REDACTED]")
      const payment = await call("gnfd_get_payment_accounts")
      expect(payment.isError).toBe(true)
      expect(JSON.stringify(payment)).not.toContain("opaque-sdk-fixture")
    } finally {
      derive.mockRestore()
      query.mockRestore()
    }
  })

  it("flags failures from Greenfield read tools", async () => {
    const failure = { status: "error", message: "Query failed" } as const
    const list = spyOn(buckets, "listBuckets").mockResolvedValue(failure)
    const info = spyOn(payments, "getPaymentAccountInfo").mockResolvedValue(
      failure
    )
    try {
      const address = "0x0000000000000000000000000000000000000001"
      const results = [
        await call("gnfd_list_buckets", { address }),
        await call("gnfd_get_payment_account_info", { paymentAddress: address })
      ]
      for (const result of results) {
        expect(result.isError).toBe(true)
        expect(result.content).toEqual([
          { type: "text", text: JSON.stringify(failure, null, 2) }
        ])
      }
    } finally {
      list.mockRestore()
      info.mockRestore()
    }
  })

  it("flags a circular tool result and preserves the fallback JSON", async () => {
    const data: Record<string, unknown> = {}
    data.self = data
    const info = spyOn(objects, "getObjectInfo").mockResolvedValue(
      response.success(data)
    )
    try {
      const result = await call("gnfd_get_object_info", {
        objectName: "sample.txt"
      })
      const fallback = '{"error":"Unable to stringify value"}'
      expect(result.isError).toBe(true)
      expect(result.content).toEqual([{ type: "text", text: fallback }])
      expect(safeStringify(data)).toBe(fallback)
    } finally {
      info.mockRestore()
    }
  })

  it("flags results that produce no JSON text", () => {
    expect(mcpToolRes.success(undefined)).toEqual({
      isError: true,
      content: [{ type: "text", text: '{"error":"Unable to stringify value"}' }]
    })
  })

  it("preserves BigInt and error-like data in successful results", () => {
    const data = {
      amount: 9007199254740993n,
      error: "Unable to stringify value"
    }
    const expected = { ...data, amount: "9007199254740993" }
    expect(mcpToolRes.success(data)).toEqual({
      content: [{ type: "text", text: JSON.stringify(expected, null, 2) }]
    })
    expect(safeStringify(data)).toBe(JSON.stringify(expected))
  })

  it("does not mistake object metadata for a tool failure", async () => {
    const success = response.success({ status: "error" })
    const info = spyOn(objects, "getObjectInfo").mockResolvedValue(success)
    try {
      const result = await call("gnfd_get_object_info", {
        objectName: "sample.txt"
      })
      expect(result.isError).not.toBe(true)
      expect(result.content).toEqual([
        { type: "text", text: JSON.stringify(success, null, 2) }
      ])
    } finally {
      info.mockRestore()
    }
  })

  it("flags payment failures without changing successful results", async () => {
    const success = response.success({ txHash: "offline" })
    const payment = spyOn(payments, "createPaymentAccount")
      .mockResolvedValueOnce(response.fail("Payment rejected"))
      .mockResolvedValueOnce(success)
    try {
      const create = () =>
        call("gnfd_create_payment_account", { skipConfirmation: true })
      expect((await create()).isError).toBe(true)
      const result = await create()
      expect(result.isError).not.toBe(true)
      expect(result.content).toEqual([
        { type: "text", text: JSON.stringify(success, null, 2) }
      ])
    } finally {
      payment.mockRestore()
    }
  })

  it("flags caught EVM errors and invalid confirmations", async () => {
    const address = await call("get_address_from_private_key")
    expect(address.isError).toBe(true)
    expect(address.content).toMatchObject([
      {
        text: expect.stringContaining(
          "Error deriving address from private key:"
        )
      }
    ])
    const confirm = await call("confirm_transfer", { confirmToken: "invalid" })
    expect(confirm.isError).toBe(true)
    expect(confirm.content).toMatchObject([
      { text: expect.stringContaining("Invalid or expired confirmation token") }
    ])
  })
})
