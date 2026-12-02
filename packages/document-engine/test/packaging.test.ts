// SOURCING: the packaging contract this package depends on -- one `loro-crdt`
// module instance for the whole repo. The WASM CRDT keeps per-module state, so a
// second copy makes `instanceof LoroDoc` false and every document operation
// refuse; that is not a hypothetical, it is what a package-local install produced
// while B2 was being built.
//
// The arrangement that keeps it single is declared, not incidental: `loro-crdt`
// and `@editorjs/editorjs` are PEERS of the binding and of this package (never
// dependencies or devDependencies, which bun materializes into every copy), the
// root install provides them, and both packages resolve as source rather than as
// installed copies. These cases fail loudly when any of that stops being true.
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** The binding's source directory, as this package resolves it. */
const BINDING_SOURCE = path.resolve(import.meta.dir, '../../loro-editorjs/src')
/** This package's own source directory. */
const ENGINE_SOURCE = path.resolve(import.meta.dir, '../src')

/**
 * The copy of `name` an importer in `directory` would load: the nearest
 * `node_modules` walking up, which is the order every runtime resolves in.
 *
 * Written out rather than asked of a resolver because the question is "which
 * copy would EACH importer get", and one call answers it for one importer only.
 */
function nearestInstalled(directory: string, name: string): string | null {
  let current = path.resolve(directory)
  for (;;) {
    const candidate = path.join(current, 'node_modules', name, 'package.json')
    if (existsSync(candidate)) return candidate
    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/** This package's own manifest, read from source rather than from a copy. */
function manifest(relative: string): {
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
} {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'))
}

const engine = manifest('../package.json')
const binding = manifest('../../loro-editorjs/package.json')

const devAndRuntime = (entry: ReturnType<typeof manifest>): string[] => [
  ...Object.keys(entry.dependencies ?? {}),
  ...Object.keys(entry.devDependencies ?? {}),
]

describe('packaging', () => {
  test('the binding and this package resolve the same loro-crdt module', () => {
    // Asked from two vantage points -- this test, and the binding's own source --
    // because a package-local install gives the binding a copy the app does not
    // have. Two copies means two WASM instances, and every document operation
    // refuses with "expected instance of LoroDoc".
    const fromEngine = nearestInstalled(ENGINE_SOURCE, 'loro-crdt')
    const fromBinding = nearestInstalled(BINDING_SOURCE, 'loro-crdt')
    expect(fromEngine).not.toBeNull()
    expect(fromBinding).toBe(fromEngine)
  })

  test('the CRDT and Editor.js are peers of the binding, never installed copies', () => {
    // bun installs a package's dependencies and devDependencies into every copy it
    // makes of it; a copy of the binding that carries its own `loro-crdt` is the
    // second instance. Peers are provided by the consumer and never copied.
    for (const name of ['loro-crdt', '@editorjs/editorjs']) {
      expect(binding.peerDependencies?.[name]).toBeDefined()
      expect(devAndRuntime(binding)).not.toContain(name)
    }
  })

  test('the binding and the SDK are peers of this package, not dependencies', () => {
    // A `file:` dependency on the binding made bun copy the whole package into
    // node_modules and materialize the copy's peers next to it.
    for (const name of ['@theorem/loro-editorjs', '@theoremharness/sdk']) {
      expect(engine.peerDependencies?.[name]).toBeDefined()
      expect(Object.keys(engine.dependencies ?? {})).not.toContain(name)
    }
    expect(engine.peerDependencies?.['loro-crdt']).toBeDefined()
    expect(devAndRuntime(engine)).not.toContain('loro-crdt')
  })

  test('the app bundle resolves both packages to their source, not a copy', () => {
    // The app imports these by name, so the bundler needs the same answer the
    // root tsconfig gives tsc: the package's own source. An alias to a path
    // outside the package would be a second copy of the binding, and a `file:`
    // dependency would be a second copy of the CRDT.
    const root = path.resolve(import.meta.dir, '../../..')
    const config = readFileSync(path.join(root, 'vite.config.ts'), 'utf8')
    for (const [name, source] of [
      ['@theorem/document-engine', 'packages/document-engine/src/index.ts'],
      ['@theorem/loro-editorjs', 'packages/loro-editorjs/src/index.ts'],
    ] as const) {
      expect(config).toContain(`find: /^${name.replace('/', '\\/')}$/`)
      expect(config).toContain(`new URL('./${source}', import.meta.url)`)
    }
    // And the CRDT is not aliased anywhere: it must resolve to the one install.
    expect(config).not.toMatch(/find:\s*\/\^loro-crdt/)
  })
})
