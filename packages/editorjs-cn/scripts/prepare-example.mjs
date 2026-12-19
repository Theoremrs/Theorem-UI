/**
 * Install the independent consumer the way a real consumer gets the package:
 * from a packed tarball, not a source link or a path into this repository.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const exampleDir = join(packageDir, 'examples', 'independent-consumer')
const stagingDir = join(exampleDir, '.pack')

export function packAndInstall() {
  rmSync(stagingDir, { recursive: true, force: true })
  mkdirSync(stagingDir, { recursive: true })
  execFileSync('bun', ['pm', 'pack', '--destination', stagingDir], {
    cwd: packageDir,
    stdio: 'pipe',
  })
  const tarball = readdirSync(stagingDir).find((name) => name.endsWith('.tgz'))
  if (tarball === undefined) throw new Error('pack produced no tarball')
  const destination = join(exampleDir, 'editorjs-cn.tgz')
  copyFileSync(join(stagingDir, tarball), destination)
  rmSync(stagingDir, { recursive: true, force: true })
  rmSync(join(exampleDir, 'bun.lock'), { force: true })
  rmSync(join(exampleDir, 'node_modules', 'editorjs-cn'), {
    recursive: true,
    force: true,
  })
  execFileSync('bun', ['install', '--no-save'], {
    cwd: exampleDir,
    stdio: 'pipe',
  })
  return destination
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`packed ${packAndInstall()}`)
}
