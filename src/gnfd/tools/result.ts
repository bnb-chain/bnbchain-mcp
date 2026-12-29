import { errorCode, redactDiagnostic } from "@/utils/diagnostics"
import { mcpToolRes } from "@/utils/helper"
import type { ApiResponse } from "../util"

// SDK exceptions may carry request details even in their message.
export function gnfdToolError(error: unknown, operation: string) {
  return mcpToolRes.error(
    `Greenfield request failed${errorCode(error)}`,
    operation
  )
}

// Preserve the status/message envelope without forwarding arbitrary failure data.
export function gnfdToolResult(response: ApiResponse) {
  if (response.status !== "error") return mcpToolRes.success(response)
  const result = mcpToolRes.success({
    status: response.status,
    message: response.message && redactDiagnostic(response.message)
  })
  return { ...result, isError: true }
}
