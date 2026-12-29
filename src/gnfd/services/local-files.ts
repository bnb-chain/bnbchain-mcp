import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync
} from "node:fs"
import path from "node:path"

const MAX_UPLOAD_BYTES = 1024 ** 3
type Root = "GNFD_UPLOAD_ROOT" | "GNFD_DOWNLOAD_ROOT"

// Filesystem exceptions include server paths. Only expose policy errors to MCP.
export class FilePolicyError extends Error {}

// Credential directories can contain secrets under arbitrary filenames.
const sensitiveDirectories = new Set([
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".git",
  ".ethereum",
  ".bitcoin",
  ".secrets",
  "gcloud",
  "keystore",
  "secrets"
])

// Match complete names or extensions so backup copies are covered without
// blocking unrelated files like "monkey.txt" or "environment.json".
const sensitiveFilenames = [
  /(?:^|\.)(?:env|envrc|secret|secrets|pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx?)(?:\.|$)/,
  /^\.(?:netrc|npmrc|pypirc|yarnrc|git-credentials|htpasswd|pgpass|my\.cnf|bash_history|zsh_history)(?:\.|$)/,
  /(?:^|[._-])id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?(?:\.|$)/,
  /^\.?(?:credentials|application_default_credentials|kubeconfig|passwd|shadow|passwords?|tokens?)(?:\.|$)/,
  /^(?:client[-_]?secret|service[-_]?account)(?:[._-]|$)/,
  /(?:^|[._-])(?:private[-_]?keys?|api[-_]?keys?|mnemonic|seed(?:[-_]?phrase)?|wallet)(?:\.|$)/,
  /^utc--/
]

function checkUploadName(source: string) {
  const parts = source.split(path.sep).map((part) =>
    part
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[. ~]+$/, "")
  )
  const name = parts.pop() ?? ""
  if (
    parts.some((part) => sensitiveDirectories.has(part)) ||
    sensitiveFilenames.some((pattern) => pattern.test(name))
  ) {
    throw new FilePolicyError("Sensitive files cannot be uploaded")
  }
}

function localOperation<T>(operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    if (error instanceof FilePolicyError) throw error
    throw new FilePolicyError("Local file or directory is unavailable")
  }
}

function contains(root: string, candidate: string) {
  const rel = path.relative(root, candidate)
  return (
    rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
  )
}

function configuredRoot(key: Root) {
  const value = process.env[key]
  if (!value || !path.isAbsolute(value)) {
    throw new FilePolicyError(
      `Set ${key} to an absolute directory to enable this operation`
    )
  }
  const directory = path.resolve(value)
  if (!lstatSync(directory).isDirectory()) {
    throw new FilePolicyError(`${key} must be an existing directory`)
  }
  const real = realpathSync(directory)
  if (contains(real, realpathSync(process.cwd()))) {
    throw new FilePolicyError(
      `${key} must be separate from the working directory`
    )
  }
  return { directory, real }
}

function resolveExisting(key: Root, input: string) {
  const { directory, real } = configuredRoot(key)
  const otherKey =
    key === "GNFD_UPLOAD_ROOT" ? "GNFD_DOWNLOAD_ROOT" : "GNFD_UPLOAD_ROOT"
  if (process.env[otherKey]) {
    const other = configuredRoot(otherKey).real
    if (contains(other, real) || contains(real, other)) {
      throw new FilePolicyError(
        "Upload and download directories must be separate"
      )
    }
  }

  const requested = path.resolve(directory, input)
  // Absolute callers may have canonicalized the configured directory already.
  const root = contains(directory, requested) ? directory : real
  if (!contains(root, requested)) {
    throw new FilePolicyError("Path outside the configured directory")
  }

  const relative = path.relative(root, requested)
  if (key === "GNFD_UPLOAD_ROOT") checkUploadName(path.join(real, relative))

  // Reject links in every user-selected component, including links back into the root.
  let current = real
  if (relative) {
    for (const part of relative.split(path.sep)) {
      current = path.join(current, part)
      if (lstatSync(current).isSymbolicLink()) {
        throw new FilePolicyError("Symbolic links are not allowed")
      }
    }
  }
  if (!contains(real, realpathSync(current))) {
    throw new FilePolicyError("Path outside the configured directory")
  }
  return current
}

export function readUpload(filePath: string) {
  return localOperation(() => {
    const source = resolveExisting("GNFD_UPLOAD_ROOT", filePath)
    const before = lstatSync(source)
    if (!before.isFile() || before.nlink !== 1) {
      throw new FilePolicyError(
        "Upload requires a regular file without other links"
      )
    }
    const fd = openSync(
      source,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      const file = fstatSync(fd)
      if (
        !file.isFile() ||
        file.dev !== before.dev ||
        file.ino !== before.ino ||
        file.nlink !== 1
      ) {
        throw new FilePolicyError("Upload source changed")
      }
      // The checksum worker needs at least one segment. Never read to EOF
      // without a bound, even if the file grows after the size check.
      if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
        throw new FilePolicyError("Upload must be non-empty and at most 1 GiB")
      }
      const content = Buffer.alloc(file.size)
      let offset = 0
      while (offset < content.length) {
        const count = readSync(
          fd,
          content,
          offset,
          content.length - offset,
          offset
        )
        if (!count) throw new FilePolicyError("Upload source changed")
        offset += count
      }
      if (fstatSync(fd).size !== content.length) {
        throw new FilePolicyError("Upload source changed")
      }
      return { name: path.basename(source), content }
    } finally {
      closeSync(fd)
    }
  })
}

export function prepareDownload(
  targetPath: string | undefined,
  objectName: string
) {
  const parts = objectName.split("/")
  if (
    parts.some(
      (part) => !part || part === "." || part === ".." || /[\\:\0]/.test(part)
    )
  ) {
    throw new FilePolicyError("Invalid download object name")
  }
  const name = path.posix.basename(objectName)
  const filename = targetPath === undefined ? `tmp-${name}` : name
  if (
    process.platform === "win32" &&
    (/[. ]$/.test(filename) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(filename))
  ) {
    throw new FilePolicyError("Invalid download filename")
  }
  const destination = () => {
    const dir = resolveExisting("GNFD_DOWNLOAD_ROOT", targetPath ?? ".")
    if (!lstatSync(dir).isDirectory()) {
      throw new FilePolicyError("Download target must be an existing directory")
    }
    const file = path.join(dir, filename)
    if (lstatSync(file, { throwIfNoEntry: false })) {
      throw new FilePolicyError("Download destination already exists")
    }
    return file
  }

  const file = localOperation(destination)
  return (content: Buffer) =>
    localOperation(() => {
      // Recheck after the asynchronous fetch. Exclusive creation also protects
      // against a file or link appearing after the final check.
      if (destination() !== file)
        throw new FilePolicyError("Download destination changed")
      writeFileSync(file, content, { flag: "wx", mode: 0o600 })
      return file
    })
}
