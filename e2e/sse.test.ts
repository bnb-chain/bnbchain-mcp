import { afterEach, describe, expect, it, spyOn } from "bun:test"
import * as transfers from "@/evm/services/transfer"
import { startSSEServer } from "@/server/sse"
import { sseConfig } from "@/server/sse-access"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js"
import { ErrorCode } from "@modelcontextprotocol/sdk/types.js"

const token = "sse-test-credential-for-loopback-only"
const auth = { Authorization: `Bearer ${token}` }
const withToken = { BNBCHAIN_MCP_SSE_TOKEN: token }
const signing = { BNBCHAIN_MCP_SSE_ALLOW_SIGNING: "true" }

describe("SSE access", () => {
  let server: Awaited<ReturnType<typeof startSSEServer>> | undefined
  const clients: Client[] = []

  async function listen(env: Record<string, string> = {}) {
    server = await startSSEServer({ PORT: "0", ...env })
    expect(server.address.address).toBe("127.0.0.1")
    return `http://127.0.0.1:${server.address.port}`
  }

  async function connect(url: string, headers: Record<string, string> = {}) {
    const client = new Client({ name: "sse-test", version: "1" })
    clients.push(client)
    await client.connect(
      new SSEClientTransport(new URL("/sse", url), {
        eventSourceInit: {
          fetch: (input, init) => fetch(input, { ...init, headers })
        },
        requestInit: { headers }
      })
    )
    return client
  }

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close()))
    await server?.close()
    server = undefined
  })

  it("requires a token for remote listeners and for signing, even on loopback", () => {
    for (const env of [
      { HOST: "0.0.0.0" },
      { HOST: "::" },
      signing,
      { BNBCHAIN_MCP_SSE_TOKEN: " " }
    ]) {
      expect(() => sseConfig(env)).toThrow("BNBCHAIN_MCP_SSE_TOKEN")
    }
    expect(sseConfig({ HOST: "0.0.0.0", ...withToken }).signing).toBe(false)
    expect(sseConfig({ HOST: "localhost" }).host).toBe("127.0.0.1")
  })

  it("rejects foreign origins and authenticates both routes before looking up a session", async () => {
    const url = await listen(withToken)
    for (const [path, method] of [
      ["/sse", "GET"],
      ["/messages?sessionId=unknown", "POST"]
    ] as const) {
      for (const headers of [
        undefined,
        { Authorization: `Bearer ${"x".repeat(token.length)}` }
      ]) {
        const result = await fetch(url + path, { method, headers })
        expect(result.status).toBe(401)
        expect(result.headers.get("WWW-Authenticate")).toBe("Bearer")
      }
      const denied = await fetch(url + path, {
        method,
        headers: { ...auth, Origin: "https://untrusted.invalid" }
      })
      expect(denied.status).toBe(403)
      expect(denied.headers.has("Access-Control-Allow-Origin")).toBe(false)
    }
    const badSession = await fetch(`${url}/messages?sessionId=unknown`, {
      method: "POST",
      headers: auth
    })
    expect(badSession.status).toBe(400)
  })

  it("keeps read-only clients independent and rejects direct calls to privileged tools", async () => {
    const url = await listen()
    const first = await connect(url)
    const second = await connect(url)
    const [{ tools }, other] = await Promise.all([
      first.listTools(),
      second.listTools()
    ])
    expect(other.tools).toEqual(tools)
    expect(JSON.stringify(tools)).not.toContain("privateKey")
    const names = tools.map((tool) => tool.name)
    for (const name of [
      "get_supported_networks",
      "read_contract",
      "get_native_balance",
      "gnfd_list_objects",
      "resolve_dapp"
    ]) {
      expect(names).toContain(name)
    }
    for (const name of [
      "transfer_native_token",
      "write_contract",
      "transfer_nft",
      "create_erc20_token",
      "register_erc8004_agent",
      "gnfd_create_file",
      "gnfd_download_object",
      "gnfd_get_bucket_full_info",
      "gnfd_deposit_to_payment",
      "confirm_transfer"
    ]) {
      expect(names).not.toContain(name)
      await expect(
        first.callTool({ name, arguments: { skipConfirmation: true } })
      ).rejects.toMatchObject({
        code: ErrorCode.InvalidParams,
        message: expect.stringContaining("not found")
      })
    }
    for (const name of [
      "get_native_balance",
      "gnfd_get_account_balance",
      "gnfd_get_payment_accounts",
      "gnfd_list_buckets"
    ]) {
      await expect(
        first.callTool({ name, arguments: {} })
      ).rejects.toMatchObject({
        code: ErrorCode.InvalidParams,
        message: expect.stringContaining("address")
      })
    }
    await first.close()
    expect(
      await second.callTool({ name: "get_supported_networks", arguments: {} })
    ).toHaveProperty("content")
  })

  it("shares the tool limit across concurrent sessions and reconnects", async () => {
    const url = await listen({ BNBCHAIN_MCP_TOOL_CALLS_PER_MINUTE: "1" })
    const first = await connect(url)
    const second = await connect(url)
    const call = (client: Client) =>
      client.callTool({ name: "get_supported_networks", arguments: {} })
    const results = await Promise.all([call(first), call(second)])
    expect(results.filter((result) => result.isError)).toHaveLength(1)
    await first.close()
    const third = await connect(url)
    expect((await third.listTools()).tools.length).toBeGreaterThan(0)
    expect(await call(third)).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("Tool call rate limit") }]
    })
  })

  it("does not enable signing just because the client authenticated", async () => {
    const client = await connect(await listen(withToken), auth)
    const { tools } = await client.listTools()
    expect(tools.some((tool) => tool.name === "write_contract")).toBe(false)
  })

  it("keeps the server key private and consumes a confirmation exactly once", async () => {
    const oldKey = process.env.PRIVATE_KEY
    const oldSkip = process.env.BNBCHAIN_MCP_SKIP_TRANSFER_CONFIRMATION
    const dummyKey = "dummy-key-for-preview-only"
    const send = spyOn(transfers, "transferETH").mockResolvedValue("0x1234")
    try {
      process.env.PRIVATE_KEY = dummyKey
      process.env.BNBCHAIN_MCP_SKIP_TRANSFER_CONFIRMATION = "false"
      const client = await connect(
        await listen({ ...withToken, ...signing }),
        auth
      )
      const { tools } = await client.listTools()
      expect(tools.map((tool) => tool.name)).toContain("write_contract")
      expect(JSON.stringify(tools)).not.toContain(dummyKey)
      for (const tool of tools) {
        const key = tool.inputSchema.properties?.privateKey
        if (key) expect(key).not.toHaveProperty("default")
      }
      const result = await client.callTool({
        name: "transfer_native_token",
        arguments: {
          toAddress: "0x0000000000000000000000000000000000000001",
          network: "bsc-testnet",
          amount: "1"
        }
      })
      expect(JSON.stringify(result)).not.toContain(dummyKey)
      const content = result.content as { text: string }[]
      const { confirmToken } = JSON.parse(content[0]?.text ?? "")
      expect(confirmToken).toBeString()
      expect(send).not.toHaveBeenCalled()
      const confirm = () =>
        client.callTool({
          name: "confirm_transfer",
          arguments: { confirmToken }
        })
      expect(JSON.stringify(await confirm())).toContain("0x1234")
      expect(JSON.stringify(await confirm())).toContain("Invalid or expired")
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0]?.[0]).toBe(`0x${dummyKey}`)
    } finally {
      send.mockRestore()
      if (oldKey === undefined)
        Reflect.deleteProperty(process.env, "PRIVATE_KEY")
      else process.env.PRIVATE_KEY = oldKey
      if (oldSkip === undefined)
        Reflect.deleteProperty(
          process.env,
          "BNBCHAIN_MCP_SKIP_TRANSFER_CONFIRMATION"
        )
      else process.env.BNBCHAIN_MCP_SKIP_TRANSFER_CONFIRMATION = oldSkip
    }
  })
})
