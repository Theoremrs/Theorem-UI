import { describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const exampleDir = join(packageDir, 'examples', 'independent-consumer')

/**
 * AC-02 / EC-TR-02: the port works outside Theorem.
 *
 * (1) Source-level boundary: no TipTap, ProseMirror, substrate or Theorem
 * imports, with React and Base UI as peers. (2) A consumer installs the packed tarball, typechecks
 * against it, mounts real Editor.js and runs real commands through the
 * rendered controls. (3) Its installed dependency graph has no TipTap or
 * ProseMirror package.
 */
describe('independent consumer', () => {
  test('source imports stay inside the dependency contract', () => {
    const output = execFileSync(
      'node',
      [join(packageDir, 'scripts', 'check-dependency-boundary.mjs')],
      {
        encoding: 'utf8',
      },
    )
    expect(output).toContain('dependency boundary ok')
  })

  test('a tarball consumer typechecks, renders controls and runs commands', () => {
    execFileSync('node', [join(packageDir, 'scripts', 'prepare-example.mjs')], {
      stdio: 'pipe',
    })
    execFileSync('bunx', ['tsc', '--noEmit', '-p', '.'], {
      cwd: exampleDir,
      stdio: 'pipe',
    })
    const output = execFileSync('bun', ['main.tsx'], {
      cwd: exampleDir,
      encoding: 'utf8',
    })
    const summary = JSON.parse(output.slice(output.indexOf('{')))
    expect(summary.ok).toBe(true)
    expect(summary.offered).toContain('mark:bold')
    expect(summary.saved.map((block: { id: string }) => block.id)).toEqual([
      'second',
      'intro',
    ])
    const installed = installedPackages(join(exampleDir, 'node_modules'))
    expect(installed).toContain('editorjs-cn')
    expect(installed).toContain('lucide-react')
    const fromConsumer = createRequire(join(exampleDir, 'package.json'))
    const fromLibrary = createRequire(realpathSync(
      join(exampleDir, 'node_modules', 'editorjs-cn', 'src', 'react', 'index.ts'),
    ))
    const fromLucide = createRequire(fromLibrary.resolve('lucide-react'))
    expect(fromLibrary.resolve('react')).toBe(fromConsumer.resolve('react'))
    expect(fromLibrary.resolve('react-dom')).toBe(fromConsumer.resolve('react-dom'))
    expect(fromLucide.resolve('react')).toBe(fromConsumer.resolve('react'))
    expect(
      installed.filter((name) => /tiptap|prosemirror/i.test(name)),
    ).toEqual([])
  }, 120_000)
})

/** Every installed package name, including nested node_modules. */
function installedPackages(dir: string): string[] {
  if (!existsSync(dir)) return []
  const names: string[] = []
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) continue
    if (entry.startsWith('@')) {
      for (const scoped of readdirSync(join(dir, entry))) {
        names.push(`${entry}/${scoped}`)
        names.push(
          ...installedPackages(join(dir, entry, scoped, 'node_modules')),
        )
      }
    } else {
      names.push(entry)
      names.push(...installedPackages(join(dir, entry, 'node_modules')))
    }
  }
  return names
}
