import { mcpToolRes } from "@/utils/helper"
import type { ApiResponse } from "../util"

// Greenfield services also report failures as data. Keep the original JSON
// for existing clients and expose the failure to MCP clients at the top level.
export function gnfdToolResult(response: ApiResponse) {
  const result = mcpToolRes.success(response)
  return response.status === "error" ? { ...result, isError: true } : result
}
