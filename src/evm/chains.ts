import type { Chain } from "viem"
import {
  arbitrum,
  arbitrumSepolia,
  base,
  baseSepolia,
  // Mainnets
  bsc,
  bscTestnet,
  iotex,
  iotexTestnet,
  mainnet,
  opBNB,
  opBNBTestnet,
  optimism,
  optimismSepolia,
  polygon,
  polygonAmoy,
  // Testnets
  sepolia
} from "viem/chains"

// Default configuration values
export const DEFAULT_RPC_URL = "https://eth.llamarpc.com"
export const DEFAULT_CHAIN_ID = 1

// Map chain IDs to chains
export const chainMap: Record<number, Chain> = {
  // Mainnets
  1: mainnet,
  10: optimism,
  42161: arbitrum,
  8453: base,
  137: polygon,
  56: bsc,
  204: opBNB,
  4689: iotex,
  // Testnets
  11155111: sepolia,
  11155420: optimismSepolia,
  421614: arbitrumSepolia,
  84532: baseSepolia,
  80002: polygonAmoy,
  97: bscTestnet,
  5611: opBNBTestnet,
  4690: iotexTestnet
}

// Map network names to chain IDs for easier reference
export const networkNameMap: Record<string, number> = {
  // Mainnets
  ethereum: 1,
  mainnet: 1,
  eth: 1,
  optimism: 10,
  op: 10,
  arbitrum: 42161,
  arb: 42161,
  base: 8453,
  polygon: 137,
  matic: 137,
  binance: 56,
  bsc: 56,
  opbnb: 204,
  iotex: 4689,

  // Testnets
  sepolia: 11155111,
  "optimism-sepolia": 11155420,
  optimismsepolia: 11155420,
  "arbitrum-sepolia": 421614,
  arbitrumsepolia: 421614,
  "base-sepolia": 84532,
  basesepolia: 84532,
  "polygon-amoy": 80002,
  polygonamoy: 80002,
  "bsc-testnet": 97,
  bsctestnet: 97,
  "opbnb-testnet": 5611,
  opbnbtestnet: 5611,
  "iotex-testnet": 4690,
  iotextestnet: 4690
}

// Map chain IDs to RPC URLs
export const rpcUrlMap: Record<number, string> = {
  // Mainnets
  1: DEFAULT_RPC_URL,
  10: "https://mainnet.optimism.io",
  42161: "https://arb1.arbitrum.io/rpc",
  8453: "https://mainnet.base.org",
  137: "https://polygon-rpc.com",
  56: "https://bsc-dataseed.binance.org",
  204: "https://opbnb-mainnet-rpc.bnbchain.org",
  4689: "https://babel-api.mainnet.iotex.io",
  // Testnets
  11155111: "https://rpc.sepolia.org",
  11155420: "https://sepolia.optimism.io",
  421614: "https://sepolia-rollup.arbitrum.io/rpc",
  84532: "https://sepolia.base.org",
  80002: "https://rpc-amoy.polygon.technology",
  97: "https://data-seed-prebsc-1-s1.binance.org:8545",
  5611: "https://opbnb-testnet-rpc.bnbchain.org",
  4690: "https://babel-api.testnet.iotex.io"
}

// Match the whole decimal ID or a registered alias. Only offer chains
// with both a chain definition and an RPC endpoint.
function lookupNetwork(identifier: number | string) {
  const key = String(identifier).toLowerCase()
  let id: number | undefined
  if (Object.hasOwn(chainMap, key)) id = Number(key)
  else if (Object.hasOwn(networkNameMap, key)) id = networkNameMap[key]
  if (id === undefined) return

  const chain = chainMap[id]
  const rpcUrl = rpcUrlMap[id]
  if (chain && rpcUrl) return { chain, rpcUrl }
}

export function isSupportedNetwork(identifier: string): boolean {
  return lookupNetwork(identifier) !== undefined
}

function resolveNetwork(identifier: number | string) {
  const network = lookupNetwork(identifier)
  if (!network) {
    const kind =
      typeof identifier === "number" || /^\d+$/.test(identifier)
        ? "chain ID"
        : "network"
    throw new Error(
      `Unsupported ${kind}: ${identifier}. Use get_supported_networks() to list supported networks.`
    )
  }
  return network
}

export function resolveChainId(chainIdentifier: number | string): number {
  return resolveNetwork(chainIdentifier).chain.id
}

export function getChain(
  chainIdentifier: number | string = DEFAULT_CHAIN_ID
): Chain {
  return resolveNetwork(chainIdentifier).chain
}

export function getRpcUrl(
  chainIdentifier: number | string = DEFAULT_CHAIN_ID
): string {
  return resolveNetwork(chainIdentifier).rpcUrl
}

/**
 * Get a list of supported networks
 * @returns Array of supported network names (excluding short aliases)
 */
export function getSupportedNetworks(): string[] {
  return Object.keys(networkNameMap)
    .filter((name) => name.length > 2) // Filter out short aliases
    .sort()
}
