// SOURCING: `@theorem/runtime`'s canonical JSON and SHA-256 (`digest.ts`) — the
// same form the artifact store writes and checks. A package's integrity is the
// digest of a file's bytes, so a package read on another machine is the same
// package or is refused; a record inside a package is canonical JSON, so two
// writers that hold the same value write the same bytes.
import { canonicalJson, digestBytes } from '@theorem/runtime'
import { refuse } from '../refusal'
import { checkPath } from './paths'
import { PACKAGE_LIMITS } from './schema'
import type { PackageFileRecord, PackageFiles, PackageLimits } from './schema'

export const encodeText = (text: string): Uint8Array =>
  new TextEncoder().encode(text)

export const decodeText = (bytes: Uint8Array): string =>
  new TextDecoder().decode(bytes)

/** A record as it is written: canonical JSON, so equal values are equal bytes. */
export const jsonBytes = (value: unknown): Uint8Array =>
  encodeText(canonicalJson(value))

/** What the integrity list says about these bytes. */
export async function fileRecord(
  bytes: Uint8Array,
): Promise<PackageFileRecord> {
  return {
    digest: await digestBytes(bytes),
    bytes: String(bytes.byteLength),
  }
}

/** One file's bytes, or a refusal naming the file a package promised and did not hold. */
export function fileBytes(files: PackageFiles, path: string): Uint8Array {
  const bytes = files.get(path)
  if (!bytes)
    throw refuse(
      'file-absent',
      `The package lists ${path} but does not hold it.`,
      {
        path,
      },
    )
  return bytes
}

/** One text file. */
export const fileText = (files: PackageFiles, path: string): string =>
  decodeText(fileBytes(files, path))

/**
 * One JSON file as it was written, refusing anything that is not JSON. The
 * value is answered as it parsed, not re-built from a schema, so a field this
 * reader does not know is still there when the package is written back.
 */
export function fileJson(files: PackageFiles, path: string): unknown {
  const text = fileText(files, path)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw refuse(
      'record-invalid',
      `${path} is not JSON: ${error instanceof Error ? error.message : String(error)}`,
      { path },
    )
  }
}

/** The limits a reader enforces: the package's own, with any the caller tightens. */
export const limitsWith = (
  given: Partial<PackageLimits> = {},
): PackageLimits => ({ ...PACKAGE_LIMITS, ...given })

/**
 * A set of files as a package may hold it: within the limits, every path one a
 * reader can unpack, and no two paths that are one file on a case-insensitive
 * disk. The archive reader applies the same rules to what an entry DECLARES
 * before expanding it (`zip.ts`); this applies them to the bytes in hand.
 */
export function guardFiles(files: PackageFiles, limits: PackageLimits): void {
  if (files.size > limits.files)
    throw refuse(
      'package-limit',
      `The package holds ${files.size} files; a package holds at most ${limits.files}.`,
      { rule: 'files', files: files.size, limit: limits.files },
    )
  const seen = new Map<string, string>()
  let total = 0
  for (const [path, bytes] of files) {
    const checked = checkPath(path, limits)
    if (!checked.ok)
      throw refuse(
        checked.reason.code,
        checked.reason.message,
        checked.reason.detail,
      )
    const earlier = seen.get(path.toLowerCase())
    if (earlier !== undefined)
      throw refuse(
        'path-collision',
        `${path} and ${earlier} are one file on a case-insensitive disk.`,
        { path, earlier },
      )
    seen.set(path.toLowerCase(), path)
    if (bytes.byteLength > limits.fileBytes)
      throw refuse(
        'package-limit',
        `${path} is ${bytes.byteLength} bytes; one file is at most ${limits.fileBytes}.`,
        { rule: 'file-bytes', path, bytes: bytes.byteLength },
      )
    total += bytes.byteLength
    if (total > limits.totalBytes)
      throw refuse(
        'package-limit',
        `The package is ${total} bytes; a package is at most ${limits.totalBytes}.`,
        { rule: 'total-bytes', bytes: total },
      )
  }
}
