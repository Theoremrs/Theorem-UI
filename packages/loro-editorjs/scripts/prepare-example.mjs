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
    // The tarball is re-packed on every run, so the installed copy must be too:
    // a stale `node_modules/@theorem` from an earlier pack would keep an old dist
    // (e.g. one importing bare `loro-crdt`) beside the example's `loro-crdt/base64`,
    // giving two WASM instances and `expected instance of LoroDoc`. Drop the
    // extracted package so `bun install` uses the tarball just packed; other deps
    // stay cached.
    rmSync(join(exampleDir, 'node_modules', '@theorem'), {
      recursive: true,
      force: true,
    })
    execFileSync('bun', ['install'], { cwd: exampleDir, stdio: 'inherit' })
  }
  return destination
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tarball = packAndInstall()
  console.log(`packed ${tarball}`)
}
