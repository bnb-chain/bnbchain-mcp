// Drop the entire diagnostic when it contains credential fields. Trying to
// match only the value can expose the rest of a quoted or multiline secret.
const credentialField =
  /(?:private[_ -]?key|authorization|password|secret|mnemonic|seed[_ -]?phrase|api[_ -]?key|token)["']?\s*[:=]|\bbearer\s+\S/i

// Match known keys so unrelated transaction hashes remain useful.
export function redactDiagnostic(text: string, privateKey?: string): string {
  for (const value of [privateKey, process.env.PRIVATE_KEY]) {
    const key = value?.replace(/^0x/i, "")
    if (key && text.toLowerCase().includes(key.toLowerCase()))
      return "[REDACTED]"
  }
  const token = process.env.BNBCHAIN_MCP_SSE_TOKEN
  if ((token && text.includes(token)) || credentialField.test(text)) {
    return "[REDACTED]"
  }
  return text
}

// Allow only numeric response codes from opaque SDK objects, never their
// request config, stack, cause or custom string/inspection methods.
export function errorCode(value: unknown): string {
  if (!value || typeof value !== "object") return ""
  const code = Object.getOwnPropertyDescriptor(value, "code")?.value
  return Number.isSafeInteger(code) ? ` code=${code}` : ""
}
