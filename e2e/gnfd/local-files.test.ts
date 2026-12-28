import "reflect-metadata"

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn
} from "bun:test"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as accounts from "@/gnfd/services/account"
import * as clients from "@/gnfd/services/client"
import { createFile, downloadObject } from "@/gnfd/services/object"
import { registerStorageTools } from "@/gnfd/tools/storage"
import { Long } from "@bnb-chain/greenfield-js-sdk"
import { NodeAdapterReedSolomon } from "@bnb-chain/reed-solomon/node.adapter"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

const params = { bucketName: "offline-bucket", privateKey: "0x" } as const
const objectName = "sample.bin"
const bytes = Buffer.from([0, 1, 127, 128, 255])

function expectSuccess(result: Awaited<ReturnType<Client["callTool"]>>) {
  expect(result.isError).not.toBe(true)
  const [message] = result.content as { text: string }[]
  expect(JSON.parse(message?.text ?? "{}").status).toBe("success")
}

function mockGreenfield() {
  const uploadObject = mock(async () => ({ code: 0 }))
  const getObject = mock(async () => ({ code: 0, body: new Blob([bytes]) }))
  const client = {
    bucket: { headBucket: async () => ({}) },
    object: {
      createObject: async () => ({
        simulate: async () => ({ gasLimit: 1 }),
        broadcast: async () => ({ code: 0, transactionHash: "offline" })
      }),
      uploadObject,
      getObject
    }
  }
  const getClient = spyOn(clients, "getClient").mockReturnValue(
    client as unknown as ReturnType<typeof clients.getClient>
  )
  const getAccount = spyOn(accounts, "getAccount").mockResolvedValue({
    address: "offline-account",
    accountNumber: Long.ZERO,
    sequence: Long.ZERO
  })
  const encode = spyOn(
    NodeAdapterReedSolomon.prototype,
    "encodeInSubWorker"
  ).mockResolvedValue([])

  return {
    uploadObject,
    getObject,
    expectNoCalls() {
      expect(encode).not.toHaveBeenCalled()
      expect(getAccount).not.toHaveBeenCalled()
      expect(getClient).not.toHaveBeenCalled()
    },
    restore() {
      encode.mockRestore()
      getAccount.mockRestore()
      getClient.mockRestore()
    }
  }
}

describe("Greenfield local file access", () => {
  const roots = ["GNFD_UPLOAD_ROOT", "GNFD_DOWNLOAD_ROOT"] as const
  let previous: (string | undefined)[]
  let base: string
  let uploads: string
  let downloads: string
  let remote: ReturnType<typeof mockGreenfield>

  beforeEach(() => {
    previous = roots.map((key) => process.env[key])
    base = realpathSync(mkdtempSync(join(tmpdir(), "gnfd-local-")))
    uploads = join(base, "uploads")
    downloads = join(base, "downloads")
    mkdirSync(uploads)
    mkdirSync(downloads)
    process.env.GNFD_UPLOAD_ROOT = uploads
    process.env.GNFD_DOWNLOAD_ROOT = downloads
    remote = mockGreenfield()
  })

  afterEach(() => {
    remote.restore()
    roots.forEach((key, index) => {
      const value = previous[index]
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    })
    rmSync(base, { recursive: true, force: true })
  })

  it("requires a separate configured root for each operation", async () => {
    const filePath = join(downloads, objectName)
    writeFileSync(filePath, bytes)
    Reflect.deleteProperty(process.env, "GNFD_UPLOAD_ROOT")
    const upload = await createFile("testnet", { ...params, filePath })
    expect(upload.status).toBe("error")

    process.env.GNFD_UPLOAD_ROOT = uploads
    Reflect.deleteProperty(process.env, "GNFD_DOWNLOAD_ROOT")
    const download = await downloadObject("testnet", {
      ...params,
      objectName,
      targetPath: uploads
    })
    expect(download.status).toBe("error")
    remote.expectNoCalls()
  })

  it("rejects paths outside the configured roots before Greenfield access", async () => {
    const filePath = join(base, "source.bin")
    writeFileSync(filePath, bytes)
    const upload = await createFile("testnet", { ...params, filePath })
    const download = await downloadObject("testnet", {
      ...params,
      objectName,
      targetPath: base
    })
    expect(upload.status).toBe("error")
    expect(download.status).toBe("error")
    remote.expectNoCalls()
  })

  it("rejects sensitive uploads without disclosing the local path", async () => {
    const name = ".env.production"
    const filePath = join(uploads, name)
    writeFileSync(filePath, bytes)
    const upload = await createFile("testnet", { ...params, filePath })
    expect(upload.status).toBe("error")
    const response = JSON.stringify(upload)
    expect(response).not.toContain(name)
    expect(response).not.toContain(uploads)
    remote.expectNoCalls()
  })

  it("preserves binary data and root-relative paths through MCP", async () => {
    mkdirSync(join(uploads, "in"))
    mkdirSync(join(downloads, "out"))
    writeFileSync(join(uploads, "in", objectName), bytes)
    const server = new McpServer({ name: "storage-test", version: "1" })
    const client = new Client({ name: "offline", version: "1" })
    registerStorageTools(server)
    const [local, peer] = InMemoryTransport.createLinkedPair()
    try {
      await server.connect(peer)
      await client.connect(local)
      const upload = await client.callTool({
        name: "gnfd_create_file",
        arguments: { ...params, filePath: `in/${objectName}` }
      })
      expectSuccess(upload)
      expect(remote.uploadObject).toHaveBeenCalledWith(
        expect.objectContaining({
          bucketName: params.bucketName,
          objectName,
          body: expect.objectContaining({ content: bytes, size: bytes.length })
        }),
        expect.anything()
      )
      const remoteName = `folder/${objectName}`
      const download = await client.callTool({
        name: "gnfd_download_object",
        arguments: { ...params, objectName: remoteName, targetPath: "out" }
      })
      expectSuccess(download)
      expect(remote.getObject).toHaveBeenCalledWith(
        { bucketName: params.bucketName, objectName: remoteName },
        expect.anything()
      )
      expect(readFileSync(join(downloads, "out", objectName))).toEqual(bytes)
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("only prefixes downloads when targetPath is omitted", async () => {
    for (const targetPath of [undefined, "."]) {
      const result = await downloadObject("testnet", {
        ...params,
        objectName,
        targetPath
      })
      const file = join(
        downloads,
        targetPath ? objectName : `tmp-${objectName}`
      )
      expect(result.status).toBe("success")
      expect(result.data?.file).toBe(file)
      expect(readFileSync(file)).toEqual(bytes)
    }
  })

  it("refuses to overwrite an existing download", async () => {
    const file = join(downloads, objectName)
    writeFileSync(file, "original")
    const result = await downloadObject("testnet", {
      ...params,
      objectName,
      targetPath: "."
    })
    expect(result.status).toBe("error")
    remote.expectNoCalls()
    expect(readFileSync(file, "utf8")).toBe("original")
  })
})
