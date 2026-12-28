import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { prepareDownload, readUpload } from "./local-files"

describe("local file policy", () => {
  let base: string
  let uploads: string
  let downloads: string
  const keys = ["GNFD_UPLOAD_ROOT", "GNFD_DOWNLOAD_ROOT"] as const
  let previous: (string | undefined)[]

  beforeEach(() => {
    previous = keys.map((key) => process.env[key])
    base = realpathSync(mkdtempSync(join(tmpdir(), "gnfd-policy-")))
    uploads = join(base, "in")
    downloads = join(base, "out")
    mkdirSync(uploads)
    mkdirSync(downloads)
    process.env.GNFD_UPLOAD_ROOT = uploads
    process.env.GNFD_DOWNLOAD_ROOT = downloads
  })

  afterEach(() => {
    keys.forEach((key, index) => {
      const value = previous[index]
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    })
    rmSync(base, { recursive: true, force: true })
  })

  it("rejects relative, broad and overlapping roots", () => {
    for (const root of [".", process.cwd(), downloads, base]) {
      process.env.GNFD_UPLOAD_ROOT = root
      expect(() => prepareDownload(".", "sample")).toThrow()
    }
  })

  it("enables uploads and downloads independently", () => {
    Reflect.deleteProperty(process.env, "GNFD_DOWNLOAD_ROOT")
    writeFileSync(join(uploads, "sample"), "test")
    const { content } = readUpload("sample")
    Reflect.deleteProperty(process.env, "GNFD_UPLOAD_ROOT")
    process.env.GNFD_DOWNLOAD_ROOT = downloads
    const saved = prepareDownload(".", "sample")(content)
    expect(readFileSync(saved, "utf8")).toBe("test")
  })

  it("requires an existing directory rather than a link as a root", () => {
    const link = join(base, "alias")
    symlinkSync(downloads, link, "dir")
    process.env.GNFD_DOWNLOAD_ROOT = link
    expect(() => prepareDownload(".", "sample")).toThrow(/existing directory/)
  })

  it("allows absolute paths inside the respective roots and keeps only the object filename", () => {
    const file = join(uploads, "sample")
    writeFileSync(file, "sample data")
    const { name, content } = readUpload(file)
    expect(name).toBe("sample")
    expect(content.toString()).toBe("sample data")
    const saved = prepareDownload(downloads, "folder/sample")(content)
    expect(saved).toBe(join(downloads, "sample"))
    expect(readFileSync(saved)).toEqual(content)
  })

  it("rejects parent traversal and siblings with a shared name prefix", () => {
    mkdirSync(join(base, "in-other"))
    writeFileSync(join(base, "in-other", "file"), "fixture")
    expect(() => readUpload("../in-other/file")).toThrow(/outside/)
    expect(() => prepareDownload("../in", "file")).toThrow(/outside/)
  })

  it("denies common credential filenames, including mixed case and backup suffixes", () => {
    for (const name of [
      ".env",
      ".ENV.local",
      ".env.example",
      "id_rsa",
      "id_ed25519.bak",
      "server.KEY",
      "signing.pem.old",
      "client.p12",
      "vault.kdbx",
      ".secret",
      "secrets.yaml",
      "credentials.json",
      "service-account.json",
      ".npmrc",
      ".netrc",
      ".git-credentials",
      "wallet.dat",
      "UTC--test",
      "private_key.txt",
      "seed-phrase.txt",
      "mnemonic.txt"
    ]) {
      writeFileSync(join(uploads, name), "fixture")
      expect(() => readUpload(name)).toThrow(/Sensitive files/)
    }
  })

  it("checks nested credential directories and rejects sensitive names before probing the file", () => {
    for (const folder of [
      ".ssh",
      ".AWS",
      ".kube",
      ".docker",
      ".git",
      "keystore"
    ]) {
      const file = join(uploads, "nested", folder, "config")
      expect(() => readUpload(file)).toThrow(/Sensitive files/)
    }
    expect(() => readUpload("nested/.env.production")).toThrow(
      /Sensitive files/
    )
  })

  it("allows similar benign names and applies the denylist only to uploads", () => {
    for (const name of [
      "environment.json",
      "monkey.txt",
      "secretary.csv",
      ".gitignore",
      "wallet-guide.md"
    ]) {
      writeFileSync(join(uploads, name), "fixture")
      expect(readUpload(name).name).toBe(name)
    }
    const file = prepareDownload(".", "sample.pem")(Buffer.from("fixture"))
    expect(readFileSync(file, "utf8")).toBe("fixture")
  })

  it("rejects directories, empty files and oversized sparse files before buffering", () => {
    expect(() => readUpload(".")).toThrow(/regular file/)
    const file = join(uploads, "sample")
    writeFileSync(file, "")
    expect(() => readUpload(file)).toThrow(/non-empty/)
    truncateSync(file, 1024 ** 3 + 1)
    expect(() => readUpload(file)).toThrow(/1 GiB/)
  })

  it("rejects linked upload sources and linked parent directories", () => {
    const file = join(base, "sample")
    writeFileSync(file, "fixture")
    symlinkSync(file, join(uploads, "symlink"))
    linkSync(file, join(uploads, "hardlink"))
    symlinkSync(base, join(uploads, "folder"), "dir")
    expect(() => readUpload("symlink")).toThrow()
    expect(() => readUpload("hardlink")).toThrow()
    expect(() => readUpload("folder/sample")).toThrow()
  })

  it("does not disclose filesystem paths or use the working directory as fallback", () => {
    expect(() => readUpload("missing")).toThrow(
      /^Local file or directory is unavailable$/
    )
    expect(() => prepareDownload("missing", "file")).toThrow()
    expect(existsSync(join(downloads, "missing"))).toBe(false)
  })

  it("rejects unsafe or ambiguous object names", () => {
    for (const key of [
      "",
      ".",
      "..",
      "/file",
      "../file",
      "a/../b",
      "a/",
      "a\\b",
      "C:file",
      "a\0b"
    ]) {
      expect(() => prepareDownload(".", key)).toThrow(/Invalid/)
    }
  })

  it("rejects a destination file or symlink created during the download", () => {
    const save = prepareDownload(".", "file")
    const destination = join(downloads, "file")
    const other = join(base, "other")
    symlinkSync(other, destination)
    expect(() => save(Buffer.from("data"))).toThrow()
    expect(existsSync(other)).toBe(false)
    const write = prepareDownload(".", "late")
    writeFileSync(join(downloads, "late"), "original")
    expect(() => write(Buffer.from("data"))).toThrow()
    expect(readFileSync(join(downloads, "late"), "utf8")).toBe("original")
  })

  it("revalidates the target directory after network I/O", () => {
    const dir = join(downloads, "folder")
    mkdirSync(dir)
    const save = prepareDownload(dir, "sample")
    renameSync(dir, join(downloads, "previous"))
    symlinkSync(base, dir, "dir")
    expect(() => save(Buffer.from("data"))).toThrow()
    expect(existsSync(join(base, "sample"))).toBe(false)
  })
})
