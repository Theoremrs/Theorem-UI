// SOURCING: Node's `node:fs/promises` and `node:path` (the host's filesystem —
// this module is imported by the host and by the runner, never by an App). A
// package is a directory before it is an archive, so this is the boundary where
// a package meets a disk: it refuses a symlink (a link is not a file the package
// holds), refuses a path that would land outside the root, and writes only under
// the root it was given — a malformed package cannot overwrite anything else.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { refuse } from '../refusal'
import { guardFiles, limitsWith } from './files'
import type { PackageFiles, PackageLimits } from './schema'

const toPackagePath = (root: string, path: string): string =>
  relative(root, path).split(sep).join('/')

/**
 * Every file under `root`, by its path in the package. A symlink, a special
 * file, or a path a package may not hold refuses the whole read: a package is
 * exactly the files it declares, and a link is a file it does not hold.
 */
export async function readDirectory(
  root: string,
  given: { limits?: Partial<PackageLimits> } = {},
): Promise<PackageFiles> {
  const at = resolve(root)
  const files = new Map<string, Uint8Array>()
  const walk = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink())
        throw refuse(
          'path-refused',
          `${toPackagePath(at, path)} is a link; a package is the files it holds, not the files they point at.`,
          { path: toPackagePath(at, path), rule: 'symlink' },
        )
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile())
        files.set(toPackagePath(at, path), new Uint8Array(await readFile(path)))
      else
        throw refuse(
          'path-refused',
          `${toPackagePath(at, path)} is not a file; a package holds files.`,
          { path: toPackagePath(at, path), rule: 'not-a-file' },
        )
    }
  }
  await walk(at)
  guardFiles(files, limitsWith(given.limits))
  return files
}

/**
 * `files` written under `root`, which is created. Every path is checked against
 * the root a second time here, by resolving it: even a path that got past the
 * path rule cannot write outside the directory this call was given.
 */
export async function writeDirectory(
  files: PackageFiles,
  root: string,
  given: { limits?: Partial<PackageLimits> } = {},
): Promise<void> {
  const at = resolve(root)
  guardFiles(files, limitsWith(given.limits))
  for (const [path, bytes] of files) {
    const target = resolve(at, path)
    if (target !== at && !target.startsWith(`${at}${sep}`))
      throw refuse(
        'path-refused',
        `${path} would be written outside the package directory.`,
        { path, rule: 'outside-root' },
      )
    await mkdir(dirname(target), { recursive: true })
    const existing = await stat(target).catch(() => undefined)
    if (existing?.isDirectory())
      throw refuse(
        'path-refused',
        `${path} is a directory, and the package writes a file there.`,
        { path, rule: 'is-a-directory' },
      )
    await writeFile(target, bytes)
  }
}
