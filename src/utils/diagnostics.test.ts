import { describe, expect, it, spyOn } from "bun:test"
import { inspect } from "node:util"
import { executeTransaction } from "@/gnfd/services/common"
import { gnfdToolResult } from "@/gnfd/tools/result"
import { mcpToolRes, safeParse } from "./helper"
import Logger from "./logger"

describe("Diagnostic redaction", () => {
  it("never inspects nested metadata or logs parser input", () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    const metadata = {
      code: 403,
      cause: new Error("test-secret"),
      headers: { authorization: "Bearer test-secret" },
      args: [{ privateKey: "test-secret" }],
      [inspect.custom]() {
        throw new Error("metadata must not be inspected")
      }
    }
    try {
      Logger.error("Request failed", metadata)
      Logger.error(
        "Request failed",
        new Error("test-secret", { cause: metadata })
      )
      Logger.error("Authorization: Bearer test-secret")
      expect(safeParse("test-secret")).toBeNull()
      const messages = log.mock.calls.flat().join("\n")
      expect(messages).toContain("Request failed code=403")
      expect(messages).toContain("[REDACTED]")
      expect(messages).not.toContain("test-secret")
    } finally {
      log.mockRestore()
    }
  })

  it("redacts configured credentials and a caller key without hiding unrelated hashes", () => {
    const oldKey = process.env.PRIVATE_KEY
    const oldToken = process.env.BNBCHAIN_MCP_SSE_TOKEN
    const hash = `0x${"ab".repeat(32)}`
    try {
      process.env.PRIVATE_KEY = "0xserver-test-key"
      process.env.BNBCHAIN_MCP_SSE_TOKEN = "test-bearer-credential"
      for (const detail of [
        "server-TEST-key",
        "test-bearer-credential",
        "0xcaller-key",
        'config={"private_key":"first line\\nsecond line"}',
        "password=secret",
        "confirmToken: secret"
      ]) {
        const result = mcpToolRes.error(
          new Error(detail),
          "signing",
          "caller-key"
        )
        expect(result.isError).toBe(true)
        expect(result.content[0]?.text).toBe("Error signing: [REDACTED]")
      }
      expect(
        mcpToolRes.error(new Error(hash), "lookup").content[0]?.text
      ).toContain(hash)
    } finally {
      if (oldKey === undefined)
        Reflect.deleteProperty(process.env, "PRIVATE_KEY")
      else process.env.PRIVATE_KEY = oldKey
      if (oldToken === undefined)
        Reflect.deleteProperty(process.env, "BNBCHAIN_MCP_SSE_TOKEN")
      else process.env.BNBCHAIN_MCP_SSE_TOKEN = oldToken
    }
  })

  it("keeps SDK exception text and response bodies out of logs and tool results", async () => {
    const hash = "AB".repeat(32)
    const secret = "opaque-sdk-fixture"
    type Transaction = Parameters<typeof executeTransaction>
    const run = (broadcast: () => Promise<unknown>) =>
      executeTransaction(
        {
          simulate: async () => ({ gasLimit: 1 }),
          broadcast
        } as unknown as Transaction[0],
        { address: "offline" } as Transaction[1],
        "0xdeadbeef",
        "Deposit",
        "offline"
      )
    const log = spyOn(console, "error").mockImplementation(() => {})
    try {
      const thrown = await run(async () => {
        throw new Error(secret)
      })
      const rejected = await run(async () => ({
        code: 5,
        transactionHash: hash,
        rawLog: secret
      }))
      const withMetadata = {
        status: "error" as const,
        message: `Authorization: Bearer ${secret}`,
        data: { config: { password: secret } }
      }
      for (const failure of [thrown, rejected, withMetadata]) {
        const result = gnfdToolResult(failure)
        expect(result.isError).toBe(true)
        expect(result.content[0]?.text).not.toContain(secret)
      }
      expect(rejected.message).toContain(`code=5, hash=${hash}`)
      const messages = log.mock.calls.flat().join("\n")
      expect(messages).toContain("Deposit failed")
      expect(messages).not.toContain(secret)
    } finally {
      log.mockRestore()
    }
  })
})
