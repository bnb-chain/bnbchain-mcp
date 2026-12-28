import { z } from "zod"

// MCP publishes Zod defaults in tools/list. Resolve the key during parsing
// instead, preserving an explicit argument even when a server key is set.
function keyParam(fallback?: string) {
  return z
    .preprocess(
      (value) =>
        value === undefined ? (process.env.PRIVATE_KEY ?? fallback) : value,
      z.string()
    )
    .describe(
      "Private key in hex format. Prefer setting PRIVATE_KEY on the server to avoid exposing keys in conversation or request logs."
    )
}

export const privateKeyParam = keyParam()

// Greenfield also uses this input for address-only queries without a key.
export const greenfieldPrivateKeyParam = keyParam("")
