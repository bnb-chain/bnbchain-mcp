import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { registerContractTools } from "@/evm/modules/contracts/tools"
import { registerNftTools } from "@/evm/modules/nft/tools"
import { registerWalletTools } from "@/evm/modules/wallet/tools"
import { getAndConsumeIntent } from "@/utils/pendingTransferStore"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { ErrorCode } from "@modelcontextprotocol/sdk/types.js"

describe("EVM write inputs", () => {
  const server = new McpServer({ name: "evm-tools", version: "1" })
  const client = new Client({ name: "evm-tests", version: "1" })
  const previousSkip = process.env.BNBCHAIN_MCP_SKIP_TRANSFER_CONFIRMATION
  const address = "0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D"
  const transfer = { toAddress: address, amount: "1" }
  const token = { ...transfer, tokenAddress: address, tokenId: "1" }

  beforeAll(async () => {
    process.env.BNBCHAIN_MCP_SKIP_TRANSFER_CONFIRMATION = "false"
    registerWalletTools(server)
    registerNftTools(server)
    registerContractTools(server)
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)
  })

  afterAll(async () => {
    if (previousSkip === undefined)
      Reflect.deleteProperty(
        process.env,
        "BNBCHAIN_MCP_SKIP_TRANSFER_CONFIRMATION"
      )
    else process.env.BNBCHAIN_MCP_SKIP_TRANSFER_CONFIRMATION = previousSkip
    await client.close()
    await server.close()
  })

  function call(name: string, args: Record<string, unknown>) {
    return client.callTool({
      name,
      arguments: { privateKey: "preview-only", network: "56", ...args }
    })
  }

  it("previews address and ENS inputs without signing or resolving names", async () => {
    for (const [network, toAddress] of [
      ["56", address],
      ["97", address.toLowerCase()],
      ["ethereum", "alice.eth"]
    ]) {
      const result = await call("transfer_native_token", {
        ...transfer,
        network,
        toAddress
      })
      const content = result.content as { text: string }[]
      const { preview, confirmToken } = JSON.parse(content[0]?.text ?? "")
      expect(preview).toEqual({ toAddress, amount: "1", network })
      expect(getAndConsumeIntent(confirmToken)?.params.toAddress).toBe(
        toAddress
      )
    }
  })

  it("rejects an unknown network before returning a preview", async () => {
    await expect(
      call("transfer_native_token", { ...transfer, network: "999999" })
    ).rejects.toMatchObject({ code: ErrorCode.InvalidParams })
  })

  it("rejects malformed addresses, bad checksums and invalid names before execution", async () => {
    for (const toAddress of [
      "0x123",
      address.replace("BC", "bC"),
      "alice..eth",
      "not an address"
    ]) {
      await expect(
        call("transfer_native_token", {
          ...transfer,
          toAddress,
          skipConfirmation: true
        })
      ).rejects.toMatchObject({ code: ErrorCode.InvalidParams })
    }
  })

  it("validates each address field before issuing a token", async () => {
    for (const [name, args, fields] of [
      ["transfer_erc20", token, ["tokenAddress", "toAddress"]],
      [
        "approve_token_spending",
        { ...token, spenderAddress: address },
        ["tokenAddress", "spenderAddress"]
      ],
      ["transfer_nft", token, ["tokenAddress", "toAddress"]],
      ["transfer_erc1155", token, ["tokenAddress", "toAddress"]],
      [
        "write_contract",
        { abi: [], args: [], functionName: "test" },
        ["contractAddress"]
      ]
    ] as const) {
      for (const field of fields) {
        const value = field === "contractAddress" ? "token.eth" : "0x123"
        await expect(
          call(name, { ...args, [field]: value })
        ).rejects.toMatchObject({
          code: ErrorCode.InvalidParams,
          message: expect.stringContaining(field)
        })
      }
    }
  })
})
