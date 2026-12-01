// SOURCING: fflate — a ZIP codec in plain JavaScript with no native dependency
// (three.js already resolves 0.8.3 here, so nothing new enters the tree). This
// file is the ONLY place the archive format exists: a package is a directory of
// files, and a ZIP is one way to carry it. Every guard a directory reader
// applies is applied here too, and the size guards are applied to what an entry
// DECLARES, before its bytes are expanded — an archive that claims to hold a
// gigabyte is refused without ever allocating one.
import { unzipSync, zipSync } from 'fflate'
import { limitsWith } from './files'
import { checkPath } from './paths'
import { refuse } from '../refusal'
import type { Reason } from '../refusal'
import type { PackageFiles, PackageLimits } from './schema'

const limitReason = (
  rule: string,
  message: string,
  detail: Record<string, unknown>,
): Reason => ({ code: 'package-limit', message, detail: { rule, ...detail } })

/**
 * `files` as one ZIP archive, refusing anything a reader would refuse to read:
 * a path that could leave the package, two paths that are one file on a
 * case-insensitive disk, or contents past the size limits. Writing a package a
 * reader cannot open is not an export.
 */
export function zipPackage(
  files: PackageFiles,
  given: Partial<PackageLimits> = {},
): Uint8Array {
  const limits = limitsWith(given)
  if (files.size > limits.files)
    throw refuse(
      'package-limit',
      `The package holds ${files.size} files; a package holds at most ${limits.files}.`,
      { rule: 'files', files: files.size, limit: limits.files },
    )
  const seen = new Map<string, string>()
  const zippable: Record<string, Uint8Array> = {}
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
    zippable[path] = bytes
  }
  return zipSync(zippable)
}

/**
 * The files in `archive`, after every guard has passed. A refusal names the rule
 * it broke and the entry it broke it in; nothing is expanded for an entry that
 * is refused, and nothing is written anywhere at all.
 */
export function unzipPackage(
  archive: Uint8Array,
  given: Partial<PackageLimits> = {},
): PackageFiles {
  const limits = limitsWith(given)
  if (archive.byteLength > limits.archiveBytes)
    throw refuse(
      'package-limit',
      `The archive is ${archive.byteLength} bytes; a package archive is at most ${limits.archiveBytes}.`,
      { rule: 'archive-bytes', bytes: archive.byteLength },
    )
  const refused: Array<Reason> = []
  const seen = new Map<string, string>()
  let count = 0
  let total = 0
  let expanded: Record<string, Uint8Array>
  try {
    expanded = unzipSync(archive, {
      filter: (entry) => {
        // A directory entry names no file: the files beneath it do.
        if (entry.name.endsWith('/')) return false
        count += 1
        if (count > limits.files) {
          refused.push(
            limitReason(
              'files',
              `The archive holds more than ${limits.files} files.`,
              { limit: limits.files },
            ),
          )
          return false
        }
        const checked = checkPath(entry.name, limits)
        if (!checked.ok) {
          refused.push(checked.reason)
          return false
        }
        const earlier = seen.get(entry.name.toLowerCase())
        if (earlier !== undefined) {
          refused.push({
            code: 'path-collision',
            message: `${entry.name} and ${earlier} are one file on a case-insensitive disk.`,
            detail: { path: entry.name, earlier },
          })
          return false
        }
        seen.set(entry.name.toLowerCase(), entry.name)
        if (entry.originalSize > limits.fileBytes) {
          refused.push(
            limitReason(
              'file-bytes',
              `${entry.name} declares ${entry.originalSize} bytes; one file is at most ${limits.fileBytes}.`,
              { path: entry.name, bytes: entry.originalSize },
            ),
          )
          return false
        }
        total += entry.originalSize
        if (total > limits.totalBytes) {
          refused.push(
            limitReason(
              'total-bytes',
              `The archive declares more than ${limits.totalBytes} bytes.`,
              { bytes: total },
            ),
          )
          return false
        }
        return true
      },
    })
  } catch (error) {
    throw refuse(
      'archive-unreadable',
      `The archive could not be read: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const first = refused[0]
  if (first) throw refuse(first.code, first.message, first.detail)
  return new Map(Object.entries(expanded))
}
