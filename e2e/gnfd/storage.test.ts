import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { randomUUID } from "node:crypto"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Client } from "@modelcontextprotocol/sdk/client/index.js"

describe.skipIf(!process.env.PRIVATE_KEY)("Greenfield Storage Test", () => {
  const bucketName = `created-by-mcp-test-${randomUUID()}`
  const objectName = "sample.txt"
  const contents = `Greenfield storage test ${randomUUID()}\n`
  let client: Client
  let fixtureRoot: string
  let uploadRoot: string
  let downloadRoot: string

  beforeAll(async () => {
    const { MCPClient } = await import("../util")
    fixtureRoot = mkdtempSync(
      path.join(realpathSync(tmpdir()), "gnfd-storage-")
    )
    uploadRoot = path.join(fixtureRoot, "upload")
    downloadRoot = path.join(fixtureRoot, "download")
    mkdirSync(uploadRoot)
    mkdirSync(downloadRoot)
    writeFileSync(path.join(uploadRoot, objectName), contents)
    client = await new MCPClient().connect({
      GNFD_UPLOAD_ROOT: uploadRoot,
      GNFD_DOWNLOAD_ROOT: downloadRoot
    })
  })

  afterAll(async () => {
    try {
      await client?.close()
    } finally {
      if (fixtureRoot) rmSync(fixtureRoot, { recursive: true, force: true })
    }
  })

  const call = async (name: string, args: Record<string, string> = {}) => {
    const res = await client.callTool({
      name,
      arguments: { network: "testnet", ...args }
    })
    expect(res.isError).not.toBe(true)
    const text = (res.content as { text: string }[])[0]?.text ?? ""
    const result = JSON.parse(text) as {
      status: string
      data?: Record<string, unknown>
    }
    expect(result.status).toBe("success")
    return result.data
  }

  it("create bucket", async () => {
    const data = await call("gnfd_create_bucket", { bucketName })
    expect(data?.bucketName).toBe(bucketName)
  })

  it("list buckets", async () => {
    const data = await call("gnfd_list_buckets")
    expect(Array.isArray(data?.buckets)).toBe(true)
  })

  it("get bucket full info", async () => {
    const data = await call("gnfd_get_bucket_full_info", { bucketName })
    expect(data?.quotaDetail).toBeDefined()
  })

  it("create object (upload file)", async () => {
    const data = await call("gnfd_create_file", {
      bucketName,
      filePath: path.join(uploadRoot, objectName)
    })
    expect(data?.bucketName).toBe(bucketName)
    expect(data?.objectName).toBe(objectName)
  })

  it("list objects", async () => {
    const data = await call("gnfd_list_objects", { bucketName })
    expect(Array.isArray(data?.objects)).toBe(true)
  })

  it("download object", async () => {
    const data = await call("gnfd_download_object", {
      bucketName,
      objectName,
      targetPath: downloadRoot
    })
    const downloadedPath = path.join(downloadRoot, objectName)
    expect(data?.file).toBe(downloadedPath)
    expect(readFileSync(downloadedPath, "utf8")).toBe(contents)
  })

  it("delete file", async () => {
    await call("gnfd_delete_object", { bucketName, objectName })
  })

  it("delete bucket", async () => {
    await call("gnfd_delete_bucket", { bucketName })
  })
})
