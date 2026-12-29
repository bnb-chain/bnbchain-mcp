import "reflect-metadata"

import { beforeEach, describe, expect, mock, test } from "bun:test"

const mockHeadBucket = mock(async () => ({}))
const mockListObjects = mock(
  async (_params: {
    bucketName: string
    endpoint: string
    query?: URLSearchParams
  }) => ({
    code: 0,
    message: "ok",
    statusCode: 200,
    body: {
      GfSpListObjectsByBucketNameResponse: {
        Objects: [] as Array<{
          ObjectInfo: { ObjectName: string; CreateAt: number }
        }>,
        IsTruncated: false,
        NextContinuationToken: ""
      }
    }
  })
)

mock.module("./client", () => ({
  getClient: () => ({
    bucket: { headBucket: mockHeadBucket },
    object: { listObjects: mockListObjects }
  })
}))

mock.module("./sp", () => ({
  selectSp: async () => ({
    endpoint: "https://sp.example.com",
    operatorAddress: "0x0"
  })
}))

const { listObjects } = await import("./object")

const makeObjects = (start: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    ObjectInfo: {
      ObjectName: `obj-${start + i}`,
      CreateAt: 1700000000 + start + i
    }
  }))

describe("listObjects", () => {
  beforeEach(() => {
    mockHeadBucket.mockClear()
    mockListObjects.mockClear()
  })

  test("fetches all SP pages using max-keys and continuation-token", async () => {
    const queries: Array<URLSearchParams | undefined> = []

    mockListObjects.mockImplementation(async (params) => {
      queries.push(params.query)
      const token = params.query?.get("continuation-token")
      if (!token) {
        return {
          code: 0,
          message: "ok",
          statusCode: 200,
          body: {
            GfSpListObjectsByBucketNameResponse: {
              Objects: makeObjects(0, 50),
              IsTruncated: true,
              NextContinuationToken: "page-2"
            }
          }
        }
      }
      return {
        code: 0,
        message: "ok",
        statusCode: 200,
        body: {
          GfSpListObjectsByBucketNameResponse: {
            Objects: makeObjects(50, 20),
            IsTruncated: false,
            NextContinuationToken: ""
          }
        }
      }
    })

    const res = await listObjects("mainnet", "my-bucket", 20, 50)

    expect(res.status).toBe("success")
    if (res.status !== "success") return
    expect(res.data.totalCount).toBe(70)
    expect(res.data.hasMore).toBe(false)
    expect(res.data.objects).toHaveLength(20)
    expect(res.data.objects[0].objectName).toBe("obj-50")
    expect(res.data.objects[19].objectName).toBe("obj-69")

    expect(queries).toHaveLength(2)
    expect(queries[0]?.get("max-keys")).toBe("1000")
    expect(queries[0]?.get("continuation-token")).toBeNull()
    expect(queries[1]?.get("max-keys")).toBe("1000")
    expect(queries[1]?.get("continuation-token")).toBe("page-2")
  })

  test("handles empty bucket in a single SP request", async () => {
    mockListObjects.mockImplementation(async () => ({
      code: 0,
      message: "ok",
      statusCode: 200,
      body: {
        GfSpListObjectsByBucketNameResponse: {
          Objects: [],
          IsTruncated: false,
          NextContinuationToken: ""
        }
      }
    }))

    const res = await listObjects("mainnet", "empty-bucket")

    expect(res.status).toBe("success")
    if (res.status !== "success") return
    expect(res.data).toEqual({
      objects: [],
      totalCount: 0,
      hasMore: false
    })
    expect(mockListObjects).toHaveBeenCalledTimes(1)
  })

  test("returns error if a subsequent SP page fails", async () => {
    let calls = 0
    mockListObjects.mockImplementation(async () => {
      calls++
      if (calls === 1) {
        return {
          code: 0,
          message: "ok",
          statusCode: 200,
          body: {
            GfSpListObjectsByBucketNameResponse: {
              Objects: makeObjects(0, 10),
              IsTruncated: true,
              NextContinuationToken: "page-2"
            }
          }
        }
      }
      return {
        code: 500,
        message: "SP error",
        statusCode: 500,
        body: {
          GfSpListObjectsByBucketNameResponse: {
            Objects: [],
            IsTruncated: false,
            NextContinuationToken: ""
          }
        }
      }
    })

    const res = await listObjects("mainnet", "my-bucket")

    expect(res.status).toBe("error")
  })
})
