import {
  Long,
  RedundancyType,
  VisibilityType,
  bytesFromBase64
} from "@bnb-chain/greenfield-js-sdk"
import { NodeAdapterReedSolomon } from "@bnb-chain/reed-solomon/node.adapter"
import type { Hex } from "viem"

import Logger from "@/utils/logger"
import { type ApiResponse, getMimeType, response } from "../util"
import { getAccount } from "./account"
import { createBucket } from "./bucket"
import { getClient } from "./client"
import { executeTransaction, serviceFailure } from "./common"
import { prepareDownload, readUpload } from "./local-files"
import { selectSp } from "./sp"

// Define file response type
interface FileData {
  bucketName: string
  objectName: string
}

/**
 * Create a file in Greenfield
 */
export const createFile = async (
  network: "testnet" | "mainnet",
  {
    privateKey,
    filePath,
    bucketName
  }: {
    privateKey: Hex
    filePath: string
    bucketName?: string
  }
): Promise<ApiResponse<FileData>> => {
  try {
    const { name: objectName, content } = readUpload(filePath)
    const fileObj = {
      name: objectName,
      type: getMimeType(objectName) || "unknown",
      size: content.byteLength,
      content
    }
    const rs = new NodeAdapterReedSolomon()
    // The encoder slices its input for each worker. Buffer.slice would share
    // the whole file's backing store with every segment.
    const expectCheckSums = await rs.encodeInSubWorker(
      new Uint8Array(content.buffer, content.byteOffset, content.byteLength)
    )

    // Get or create bucket
    const bucketNameRes = await createBucket(network, {
      privateKey,
      bucketName
    })
    if (bucketNameRes.status === "error" || !bucketNameRes.data) {
      return response.fail(
        bucketNameRes.message || "Unknown bucket creation error"
      )
    }
    const _bucketName = bucketNameRes.data.bucketName

    Logger.debug(`Using bucket: ${_bucketName}, for object: ${objectName}`)

    // Get client and account
    const client = getClient(network)
    const account = await getAccount(network, privateKey)

    // Create object transaction
    const createObjectTx = await client.object.createObject({
      bucketName: _bucketName,
      objectName: objectName,
      creator: account.address,
      visibility: VisibilityType.VISIBILITY_TYPE_PRIVATE,
      contentType: fileObj.type,
      redundancyType: RedundancyType.REDUNDANCY_EC_TYPE,
      payloadSize: Long.fromInt(fileObj.content.byteLength),
      expectChecksums: expectCheckSums.map((x) => bytesFromBase64(x))
    })

    Logger.debug(`Created object transaction for file: ${objectName}`)

    // Execute transaction
    const txResult = await executeTransaction<void>(
      createObjectTx,
      account,
      privateKey,
      "Create object",
      `${objectName} in bucket ${_bucketName}`
    )

    if (txResult.status !== "success") {
      return response.fail(`Failed to create object: ${txResult.message}`)
    }

    // Upload file content
    const uploadRes = await client.object.uploadObject(
      {
        bucketName: _bucketName,
        objectName: objectName,
        body: fileObj,
        txnHash: txResult.txHash || ""
      },
      {
        type: "ECDSA",
        privateKey: privateKey
      }
    )

    if (uploadRes.code === 0) {
      return response.success({
        bucketName: _bucketName,
        objectName
      })
    }
    return serviceFailure("Create file failed", uploadRes)
  } catch (error) {
    return serviceFailure("Create file operation failed", error)
  }
}

/**
 * Create folder in Greenfield
 */
export const createFolder = async (
  network: "testnet" | "mainnet",
  {
    privateKey,
    folderName,
    bucketName
  }: {
    privateKey: Hex
    folderName?: string
    bucketName?: string
  }
): Promise<ApiResponse<{ bucketName: string; folderName: string }>> => {
  try {
    const _folderName = folderName || "created-by-bnbchain-mcp"

    // Get or create bucket
    const bucketNameRes = await createBucket(network, {
      privateKey,
      bucketName
    })
    if (bucketNameRes.status === "error" || !bucketNameRes.data) {
      return response.fail(
        bucketNameRes.message || "Unknown bucket creation error"
      )
    }
    const _bucketName = bucketNameRes.data.bucketName

    // Get client and account
    const client = getClient(network)
    const account = await getAccount(network, privateKey)

    // Ensure folder name ends with a slash
    const formattedFolderName = _folderName.endsWith("/")
      ? _folderName
      : `${_folderName}/`

    // Create folder transaction
    const createObjectTx = await client.object.createFolder({
      bucketName: _bucketName,
      objectName: formattedFolderName,
      creator: account.address,
      visibility: VisibilityType.VISIBILITY_TYPE_PRIVATE,
      redundancyType: RedundancyType.REDUNDANCY_EC_TYPE
    })

    // Execute transaction
    const txResult = await executeTransaction<void>(
      createObjectTx,
      account,
      privateKey,
      "Create folder",
      `${formattedFolderName} in bucket ${_bucketName}`
    )

    // If successful, return folder information
    if (txResult.status === "success") {
      return response.success({
        bucketName: _bucketName,
        folderName: formattedFolderName
      })
    }

    // If transaction failed, return the error
    return response.fail(txResult.message || "Unknown create folder error")
  } catch (error) {
    return serviceFailure("Create folder operation failed", error)
  }
}

const MAX_METADATA_FIELD_BYTES = 512

/**
 * Sanitize object metadata for safe inclusion in LLM context: essential fields only,
 * string values truncated to avoid huge user-controlled content (e.g. custom attributes).
 */
function sanitizeObjectInfo(raw: unknown): Record<string, unknown> {
  const obj = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(obj)) {
    if (value === null || value === undefined) {
      out[key] = value
      continue
    }
    if (typeof value === "string") {
      const truncated =
        Buffer.byteLength(value, "utf8") > MAX_METADATA_FIELD_BYTES
          ? `${value.slice(0, MAX_METADATA_FIELD_BYTES)}[truncated]`
          : value
      out[key] = truncated
    } else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      (typeof value === "object" && Array.isArray(value) && value.length <= 32)
    ) {
      out[key] = value
    } else if (typeof value === "object" && !Array.isArray(value)) {
      out[key] = sanitizeObjectInfo(value)
    } else {
      out[key] = value
    }
  }
  return out
}

export const getObjectInfo = async (
  network: "testnet" | "mainnet",
  {
    bucketName,
    objectName
  }: {
    bucketName: string
    objectName: string
  }
): Promise<ApiResponse<Record<string, unknown>>> => {
  try {
    const client = getClient(network)
    const res = await client.object.headObject(bucketName, objectName)
    const sanitized = sanitizeObjectInfo(res.objectInfo ?? {})
    return response.success(sanitized)
  } catch (error) {
    return serviceFailure("Get object info operation failed", error)
  }
}

/**
 * Delete an object in Greenfield
 */
export const deleteObject = async (
  network: "testnet" | "mainnet",
  {
    privateKey,
    bucketName,
    objectName
  }: {
    privateKey: Hex
    bucketName: string
    objectName: string
  }
): Promise<ApiResponse<void>> => {
  try {
    const client = getClient(network)
    const account = await getAccount(network, privateKey)

    // Check if object exists first
    try {
      await client.object.headObject(bucketName, objectName)
    } catch (error) {
      Logger.error(
        `Object ${objectName} does not exist in bucket ${bucketName}`
      )
      return response.fail(
        `Object ${objectName} does not exist in bucket ${bucketName}`
      )
    }

    // Create delete transaction
    const tx = await client.object.deleteObject({
      bucketName,
      objectName,
      operator: account.address
    })

    const txResult = await executeTransaction<void>(
      tx,
      account,
      privateKey,
      "Delete object",
      `${objectName} from bucket ${bucketName}`
    )

    // Simply return the transaction result
    return txResult
  } catch (error) {
    return serviceFailure("Delete object operation failed", error)
  }
}

const DEFAULT_LIST_LIMIT = 20
const MAX_LIST_LIMIT = 100

/**
 * List objects in a bucket in Greenfield with pagination.
 * @param network Greenfield network (testnet or mainnet)
 * @param bucketName Name of the bucket to list objects from
 * @param limit Max items to return (default 20, max 100)
 * @param offset Number of items to skip (default 0)
 */
export const listObjects = async (
  network: "testnet" | "mainnet",
  bucketName: string,
  limit = DEFAULT_LIST_LIMIT,
  offset = 0
): Promise<
  ApiResponse<{
    objects: Array<{ objectName: string; createAt: number }>
    totalCount: number
    hasMore: boolean
  }>
> => {
  try {
    const client = getClient(network)

    try {
      await client.bucket.headBucket(bucketName)
    } catch (error) {
      Logger.error(`Bucket ${bucketName} does not exist`)
      return response.fail(`Bucket ${bucketName} does not exist`)
    }

    const sp = await selectSp(network)
    const all: Array<{ objectName: string; createAt: number }> = []
    let continuationToken: string | undefined

    while (true) {
      const query = new URLSearchParams({ "max-keys": "1000" })
      if (continuationToken) {
        query.set("continuation-token", continuationToken)
      }

      const objectsRes = await client.object.listObjects({
        bucketName,
        endpoint: sp.endpoint,
        query
      })
      if (objectsRes.code !== 0) {
        return serviceFailure("Failed to list objects", objectsRes)
      }

      const page = objectsRes.body?.GfSpListObjectsByBucketNameResponse
      const res = page?.Objects || []
      for (const it of res) {
        all.push({
          objectName: it.ObjectInfo.ObjectName,
          createAt: it.ObjectInfo.CreateAt
        })
      }

      const nextToken = page?.NextContinuationToken
      if (!page?.IsTruncated || !nextToken || nextToken === continuationToken) {
        break
      }
      continuationToken = nextToken
    }

    const capped = Math.min(Math.max(1, limit), MAX_LIST_LIMIT)
    const start = Math.max(0, offset)
    const objects = all.slice(start, start + capped)
    const totalCount = all.length
    const hasMore = start + objects.length < totalCount

    return response.success({ objects, totalCount, hasMore })
  } catch (error) {
    return serviceFailure("List objects operation failed", error)
  }
}

export const downloadObject = async (
  network: "testnet" | "mainnet",
  {
    privateKey,
    bucketName,
    objectName,
    targetPath
  }: {
    privateKey: Hex
    bucketName: string
    objectName: string
    targetPath?: string
  }
): Promise<ApiResponse<{ file: string }>> => {
  try {
    const save = prepareDownload(targetPath, objectName)
    const client = getClient(network)
    const res = await client.object.getObject(
      {
        bucketName,
        objectName
      },
      {
        type: "ECDSA",
        privateKey: privateKey
      }
    )
    if (res.code !== 0) {
      return serviceFailure("Failed to download object", res)
    }
    // blob to file
    const file = res.body as unknown as Blob
    if (!file) {
      return response.fail("Object is not a file")
    }
    const buffer = await file.arrayBuffer()
    return response.success({ file: save(Buffer.from(buffer)) })
  } catch (error) {
    return serviceFailure("Download object operation failed", error)
  }
}
