/**
 * Prepare the independent consumer example the way a real consumer gets the
 * package: from a packed tarball, not a source link. That also guarantees one
 * `loro-crdt` module instance (the WASM CRDT requires a single copy).
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const exampleDir = join(packageDir, 'examples', 'independent-consumer')
const stagingDir = join(exampleDir, '.pack')

export function packAndInstall({ install = true } = {}) {
  rmSync(stagingDir, { recursive: true, force: true })
  mkdirSync(stagingDir, { recursive: true })
  execFileSync('bun', ['pm', 'pack', '--destination', stagingDir], {
    cwd: packageDir,
    stdio: 'pipe',
  })
  const tarball = readdirSync(stagingDir).find((name) => name.endsWith('.tgz'))
  if (tarball === undefined) throw new Error('pack produced no tarball')
  const destination = join(exampleDir, 'loro-editorjs.tgz')
  copyFileSync(join(stagingDir, tarball), destination)
  rmSync(stagingDir, { recursive: true, force: true })
  if (install) {
    // The local tarball keeps its filename when its contents change. Both the
    // extracted package and Bun's recorded integrity refer to the previous pack.
    rmSync(join(exampleDir, 'bun.lock'), { force: true })
    rmSync(join(exampleDir, 'node_modules', '@theorem', 'loro-editorjs'), {
      recursive: true,
      force: true,
    })
    execFileSync('bun', ['install', '--no-save'], {
      cwd: exampleDir,
      stdio: 'inherit',
    })
  }
  return destination
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tarball = packAndInstall()
  console.log(`packed ${tarball}`)
}
