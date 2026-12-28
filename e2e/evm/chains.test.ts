import { describe, expect, it } from "bun:test"
import {
  DEFAULT_RPC_URL,
  getChain,
  getRpcUrl,
  networkNameMap,
  resolveChainId,
  rpcUrlMap
} from "@/evm/chains"
import {
  defaultNetworkParam,
  requiredNetworkParam
} from "@/evm/modules/common/types"

describe("EVM network resolution", () => {
  it("uses the same chain and RPC for every configured name and decimal ID", () => {
    for (const [name, id] of Object.entries(networkNameMap)) {
      const rpcUrl = rpcUrlMap[id]
      if (!rpcUrl) throw new Error(`Missing RPC URL for ${name}`)
      for (const input of [name.toUpperCase(), id, String(id)]) {
        expect(resolveChainId(input)).toBe(id)
        expect(getChain(input).id).toBe(id)
        expect(getRpcUrl(input)).toBe(rpcUrl)
      }
    }
  })

  it("preserves defaults only where the network can be omitted", () => {
    expect(getChain().id).toBe(1)
    expect(getRpcUrl()).toBe(DEFAULT_RPC_URL)
    expect(defaultNetworkParam.parse(undefined)).toBe("bsc-testnet")
    expect(requiredNetworkParam.safeParse(undefined).success).toBe(false)
  })

  it("rejects unknown IDs, partial matches and inherited property names", () => {
    for (const input of [
      999999,
      "999999",
      "56foo",
      "56.0",
      "0x38",
      "+56",
      " 56",
      "",
      "constructor",
      "__proto__"
    ]) {
      expect(() => resolveChainId(input)).toThrow("Unsupported")
      expect(() => getChain(input)).toThrow("Unsupported")
      expect(() => getRpcUrl(input)).toThrow("Unsupported")
      expect(defaultNetworkParam.safeParse(input).success).toBe(false)
      expect(requiredNetworkParam.safeParse(input).success).toBe(false)
    }
  })
})
