import { describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const exampleDir = join(packageDir, 'examples', 'independent-consumer')

/**
 * TR-B01: the binding must be usable outside Theorem.
 *
 * Evidence: (1) the source-level dependency boundary check, (2) a consumer that
 * installs the *packed* package and runs the whole path with only the binding,
 * Editor.js, Loro and the plain schema adapter.
 */
describe('independent consumer', () => {
  test('package imports only the published dependency contract', () => {
    const output = execFileSync(
      'node',
      [join(packageDir, 'scripts', 'check-dependency-boundary.mjs')],
      {
        cwd: packageDir,
        encoding: 'utf8',
      },
    )
    expect(output).toContain('dependency boundary ok')
  })

  test('a tarball consumer mounts, edits, syncs and undoes', () => {
    execFileSync('node', [join(packageDir, 'scripts', 'prepare-example.mjs')], {
      cwd: packageDir,
      stdio: 'pipe',
    })
    const output = execFileSync('bun', ['main.mjs'], {
      cwd: exampleDir,
      encoding: 'utf8',
    })
    const summary = JSON.parse(output.slice(output.indexOf('{')))
    expect(summary).toMatchObject({
      ok: true,
      wholeDocumentSaves: 0,
      wholeDocumentRenders: 0,
      fullSnapshots: 1,
    })
    expect(summary.blocks).toBe(3)
    expect(summary.presented).toBe(2)
    expect(summary.updateBytes).toBeGreaterThan(0)
  }, 60_000)
})
