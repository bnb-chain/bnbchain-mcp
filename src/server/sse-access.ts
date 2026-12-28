import { timingSafeEqual } from "node:crypto"
import type { RequestHandler } from "express"

export function sseConfig(env: NodeJS.ProcessEnv) {
  const host = env.HOST?.trim() || "127.0.0.1"
  const port = Number(env.PORT || 3001)
  const token = env.BNBCHAIN_MCP_SSE_TOKEN
  const signing = env.BNBCHAIN_MCP_SSE_ALLOW_SIGNING === "true"
  const loopback =
    host === "127.0.0.1" || host === "::1" || host === "localhost"

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("Invalid SSE port")
  }
  if (token !== undefined && !/^[A-Za-z0-9._~+/-]{32,}=*$/.test(token)) {
    throw new Error(
      "BNBCHAIN_MCP_SSE_TOKEN must contain at least 32 bearer token characters"
    )
  }
  if (!token && (!loopback || signing)) {
    throw new Error(
      "Set BNBCHAIN_MCP_SSE_TOKEN before enabling signing or binding outside loopback"
    )
  }

  // Use a literal address even when the caller specifies localhost.
  return {
    host: host === "localhost" ? "127.0.0.1" : host,
    port,
    token,
    signing,
    loopback
  }
}

export function sseAccess({
  token,
  loopback
}: ReturnType<typeof sseConfig>): RequestHandler {
  const expected = token && Buffer.from(`Bearer ${token}`)
  return (req, res, next) => {
    const { host, origin, authorization } = req.headers
    if (
      !host ||
      (loopback && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host))
    ) {
      res.sendStatus(403)
      return
    }
    // Native clients normally omit Origin. Reject cross-origin browser requests
    // before opening a stream or looking up a session.
    if (
      origin !== undefined &&
      origin !== `http://${host}` &&
      origin !== `https://${host}`
    ) {
      res.sendStatus(403)
      return
    }
    if (expected) {
      const supplied = Buffer.from(authorization ?? "")
      if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)
      ) {
        res.set("WWW-Authenticate", "Bearer").sendStatus(401)
        return
      }
    }
    next()
  }
}
