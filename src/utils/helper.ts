import { redactDiagnostic } from "./diagnostics"

/**
 * Custom replacer function for JSON.stringify that handles BigInt
 * @param _key The current key being processed
 * @param value The value to process
 * @returns The processed value
 */
const bigIntReplacer = (_key: string, value: unknown) => {
  // Handle BigInt specifically
  if (typeof value === "bigint") {
    return value.toString()
  }
  // Return other values as-is
  return value
}

const serializationErrorText = JSON.stringify({
  error: "Unable to stringify value"
})

// Keep failure distinct from valid JSON that happens to contain the same message.
function tryStringify(value: unknown, space?: number): string | undefined {
  try {
    return JSON.stringify(value, bigIntReplacer, space)
  } catch {
    return undefined
  }
}

export const safeStringify = (value: unknown, space?: number): string =>
  tryStringify(value, space) ?? serializationErrorText

/**
 * Safely parse a JSON string
 * @param text The JSON string to parse
 * @returns The parsed value
 */
export const safeParse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export const mcpToolRes = {
  // Unified error handling
  error: (error: unknown, operation: string, privateKey?: string) => {
    const detail = error instanceof Error ? error.message : error
    const message =
      typeof detail === "string"
        ? redactDiagnostic(detail, privateKey)
        : "Operation failed"
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: `Error ${redactDiagnostic(operation, privateKey)}: ${message}`
        }
      ]
    }
  },
  // Unified response formatting
  success: (data: unknown) => {
    const text = tryStringify(data, 2)
    return {
      ...(text === undefined ? { isError: true } : {}),
      content: [
        {
          type: "text" as const,
          text: text ?? serializationErrorText
        }
      ]
    }
  }
}
