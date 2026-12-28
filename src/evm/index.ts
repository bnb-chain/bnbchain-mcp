import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

import { registerAgents } from "./modules/agents/index.js"
import { registerAgentsReadTools } from "./modules/agents/tools.js"
import { registerBlocks } from "./modules/blocks/index.js"
import { registerContracts } from "./modules/contracts/index.js"
import { registerContractReadTools } from "./modules/contracts/tools.js"
import { registerNetwork } from "./modules/network/index.js"
import { registerNFT } from "./modules/nft/index.js"
import { registerNftReadTools } from "./modules/nft/tools.js"
import { registerTokens } from "./modules/tokens/index.js"
import { registerTokenReadTools } from "./modules/tokens/tools.js"
import { registerTransactions } from "./modules/transactions/index.js"
import { registerWallet } from "./modules/wallet/index.js"

export function registerEVMReadTools(server: McpServer) {
  registerAgentsReadTools(server)
  registerBlocks(server)
  registerContractReadTools(server)
  registerNetwork(server)
  registerTokenReadTools(server)
  registerTransactions(server)
  registerNftReadTools(server)
}

export function registerEVM(server: McpServer) {
  registerAgents(server)
  registerBlocks(server)
  registerContracts(server)
  registerNetwork(server)
  registerTokens(server)
  registerTransactions(server)
  registerWallet(server)
  registerNFT(server)
}
