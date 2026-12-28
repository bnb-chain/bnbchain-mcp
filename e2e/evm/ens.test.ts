import { describe, expect, it, mock, spyOn } from "bun:test"
import { getChain } from "@/evm/chains"
import * as clients from "@/evm/services/clients"
import { resolveAddress } from "@/evm/services/ens"
import {
  type Address,
  createPublicClient,
  custom,
  encodeAbiParameters,
  namehash,
  zeroAddress
} from "viem"

// ENS's public readiness check: https://docs.ens.domains/resolvers/universal/
const name = "ur.integration-tests.eth"
const expected = "0x2222222222222222222222222222222222222222"
const resolver = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee"

function stubEthereum(record: Address | null) {
  // Keep viem's real ENS action, including its choice of resolver contract.
  // Only the eth_call response is simulated.
  const data = record
    ? encodeAbiParameters([{ type: "address" }], [record])
    : "0x"
  const request = mock(
    async (_call: {
      method: string
      params: [{ to: string; data: string }, string]
    }) =>
      encodeAbiParameters(
        [{ type: "bytes" }, { type: "address" }],
        [data, zeroAddress]
      )
  )
  const client = createPublicClient({
    chain: getChain("ethereum"),
    transport: custom({ request })
  })
  const getClient = spyOn(clients, "getPublicClient").mockReturnValue(client)
  return { getClient, request }
}

describe("ENS address resolution", () => {
  it("routes normalized mainnet lookups through the canonical Universal Resolver", async () => {
    const { getClient, request } = stubEthereum(expected)
    try {
      expect(await resolveAddress(name.toUpperCase())).toBe(expected)
      expect(getClient).toHaveBeenCalledWith("ethereum")
      expect(request).toHaveBeenCalledTimes(1)
      const call = request.mock.calls[0]?.[0]
      expect(call?.method).toBe("eth_call")
      expect(call?.params[0].to.toLowerCase()).toBe(resolver)
      expect(call?.params[0].data).toContain(namehash(name).slice(2))
    } finally {
      getClient.mockRestore()
    }
  })

  it("rejects names with no address record", async () => {
    const { getClient } = stubEthereum(null)
    try {
      await expect(resolveAddress("missing.eth")).rejects.toThrow(
        "could not be resolved"
      )
    } finally {
      getClient.mockRestore()
    }
  })

  it("handles a literal address without contacting a resolver", async () => {
    const { getClient } = stubEthereum(null)
    try {
      expect(await resolveAddress(expected)).toBe(expected)
      expect(getClient).not.toHaveBeenCalled()
    } finally {
      getClient.mockRestore()
    }
  })
})
