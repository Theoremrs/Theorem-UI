// SOURCING: bun:test over the App library registry (app-libraries.ts,
// app-library-sources.ts), the App build (export.ts, with esbuild-wasm and a
// fetch that serves only zod) and the App type check (app-check.ts, tsrs over
// the generated declarations and zod's own from node_modules). It holds
// `@theorem/immersive` to what an App may import, and the reference
// publication fixture to the libraries and bridge APIs that exist.
import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import * as esbuild from 'esbuild-wasm'
import { tsc } from '@tsrs/wasm'
import * as immersive from '@/lib/immersive'
import { checkLibraryFromDisk } from '../../../test/blocks/check-library'
import { checkAppSources } from './app-check'
import { AppDependencies, appDependencies } from './app-dependencies'
import type { AppDependencyFetch } from './app-dependencies'
import { APP_LIBRARIES, appLibrary } from './app-libraries'
import { libraryModule, librarySources } from './app-library-sources'
import { appSourcesOf } from './app-source'
import { libraryDeclarations } from './check/theorem-app.generated'
import { bundleAppSources } from './export'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const LIBRARY = '@theorem/immersive'
const FIXTURE = path.join(
  ROOT,
  'test/fixtures/immersive/reference-publication.html',
)

/** zod's declarations as the checker reads a package: by path under /node_modules. */
function zodDeclarations(): Record<string, string> {
  const files: Record<string, string> = {}
  const add = (directory: string, served: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'src') add(file, `${served}/${entry.name}`)
      } else if (
        /\.d\.c?ts$/.test(entry.name) ||
        entry.name === 'package.json'
      ) {
        files[`${served}/${entry.name}`] = readFileSync(file, 'utf8')
      }
    }
  }
  add(path.join(ROOT, 'node_modules/zod'), '/node_modules/zod')
  return files
}

/** A fetch that serves a stub for the pinned zod and refuses anything else, recording each request. */
function zodOnly() {
  const requested: Array<string> = []
  const request: AppDependencyFetch = async (input) => {
    const url = String(input)
    requested.push(url)
    const zod = url.includes('/zod@4.6.7')
    const response = new Response(zod ? 'export const z = {}' : 'Not found', {
      status: zod ? 200 : 404,
    })
    Object.defineProperty(response, 'url', { value: url })
    return response
  }
  return { request, requested }
}

const bareImports = (source: string) =>
  [
    ...source.matchAll(
      /^\s*import\s+(?:type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm,
    ),
  ]
    .map((match) => match[1]!)
    .filter((specifier) => !specifier.startsWith('.'))

describe('@theorem/immersive', () => {
  test('resolves as a library, pinned to the zod Theorem checks it with', () => {
    expect(appLibrary(LIBRARY)).toBeDefined()
    expect(new AppDependencies().resolve(LIBRARY)).toEqual({
      kind: 'library',
      path: LIBRARY,
    })
    const installed = (
      JSON.parse(
        readFileSync(path.join(ROOT, 'node_modules/zod/package.json'), 'utf8'),
      ) as { version: string }
    ).version
    expect(APP_LIBRARIES[LIBRARY]!.dependencies).toEqual({ zod: installed })
    expect(installed).toBe(immersive.IMMERSIVE_LIBRARY_PIN.zod)
    expect(libraryModule(LIBRARY, 'index')?.source).toBe(
      readFileSync(path.join(ROOT, 'src/lib/immersive/index.ts'), 'utf8'),
    )
  })

  test("serves the pure modules and nothing that holds the host's authority", () => {
    const served = librarySources[LIBRARY]!
    expect(Object.keys(served).sort()).toEqual([
      'bounds.ts',
      'ending.ts',
      'events.ts',
      'index.ts',
      'narrative.ts',
      'scene-state.ts',
      'work-projection.ts',
    ])
    for (const source of Object.values(served)) {
      expect(source).not.toMatch(/from '\.\/(?:surfaces|host-events)'/)
      expect(
        bareImports(source).every((specifier) => specifier === 'zod'),
      ).toBe(true)
    }
    const declared = libraryDeclarations[LIBRARY]!
    expect(declared['index.d.ts']).toContain('./narrative')
    // What its declarations import is what an App that imports it is checked against.
    const typed = new Set(
      Object.values(declared).flatMap((text) =>
        [...text.matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g)]
          .map((match) => match[1]!)
          .filter((specifier) => !specifier.startsWith('.')),
      ),
    )
    expect([...typed]).toEqual([...APP_LIBRARIES[LIBRARY]!.types])
    expect(Object.values(declared).join('\n')).not.toContain(
      'createSurfaceBroker',
    )
    expect('createSurfaceBroker' in immersive).toBe(false)
    expect('createHostEventAdapter' in immersive).toBe(false)
  })

  test('an App that imports it is bundled from the served modules, fetching only zod', async () => {
    const sources = {
      entry: 'main.ts',
      files: {
        'main.ts': `import { beatAt, parseTimeline } from '@theorem/immersive'
const scene = parseTimeline({ v: 1, chapters: [{ id: 'c', beats: [{ id: 'b', span: [0, 1], layers: {} }] }] })
document.body.textContent = scene.ok ? String(beatAt(scene.timeline, 0.5)?.beat) : 'invalid'`,
      },
    }
    const remote = zodOnly()
    const bundle = await bundleAppSources(
      sources,
      esbuild,
      new AppDependencies(appDependencies(sources).versions, remote.request),
    )
    expect(bundle.code).toContain('theorem.immersive-scene/1')
    expect(bundle.code).toContain('theorem.immersive-events/1')
    expect(remote.requested.length).toBeGreaterThan(0)
    expect(remote.requested.every((url) => url.includes('/zod@4.6.7'))).toBe(
      true,
    )
  }, 120_000)
})

describe('the reference publication fixture', () => {
  const html = readFileSync(FIXTURE, 'utf8')
  const sources = appSourcesOf(html)!
  const main = sources.files['main.ts']!

  test('is a small, neutral, full-page App with a meaningful fallback', () => {
    expect(html.split('\n').length).toBeLessThanOrEqual(400)
    expect(sources.entry).toBe('main.ts')
    const page = new DOMParser().parseFromString(html, 'text/html')
    expect(
      page.querySelector('noscript')?.textContent.trim().length,
    ).toBeGreaterThan(120)
    for (const script of page.querySelectorAll('script')) script.remove()
    expect(page.body.textContent).not.toMatch(/theorem/i)
    // System font, greyscale, nothing fetched: no stylesheet links, web fonts or images.
    expect(page.querySelectorAll('link, img, iframe')).toHaveLength(0)
    const css = page.querySelector('style')!.textContent
    expect(css).toContain('system-ui')
    expect(css).not.toMatch(/@import|@font-face|url\(/)
    for (const [, hex] of css.matchAll(/#([0-9a-f]{3}|[0-9a-f]{6})\b/gi)) {
      const full =
        hex!.length === 3
          ? [...hex!].map((digit) => digit + digit).join('')
          : hex!
      expect(
        [full.slice(0, 2), full.slice(2, 4), full.slice(4, 6)].every(
          (pair) => pair === full.slice(0, 2),
        ),
      ).toBe(true)
    }
    expect(css).toContain('prefers-reduced-motion')
  })

  test('imports only registered libraries, and names only what they export', () => {
    const imported = bareImports(main)
    expect(imported.sort()).toEqual(['@theorem/immersive', '@theorem/luma'])
    for (const specifier of imported)
      expect(Object.hasOwn(APP_LIBRARIES, specifier)).toBe(true)
    const named = /import\s*\{([^}]*)\}\s*from\s*'@theorem\/immersive'/.exec(
      main,
    )![1]!
    for (const name of named
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean))
      expect([name, name in immersive]).toEqual([name, true])
  })

  test('calls only documented bridge APIs, and type-checks against them', async () => {
    const used = new Set(
      [...main.matchAll(/\btheorem\.([a-zA-Z]+)(?:\.([a-zA-Z]+))?/g)].map(
        ([, top, member]) => (member ? `${top}.${member}` : top!),
      ),
    )
    expect([...used].sort()).toEqual([
      'immersive.onEvent',
      'readyForInteraction',
      'state',
      'surfaces.declare',
      'surfaces.onChange',
      'surfaces.update',
    ])
    const result = await checkAppSources(sources, tsc, {
      ...checkLibraryFromDisk(),
      ...zodDeclarations(),
    })
    expect(result.problems).toEqual([])
  }, 120_000)
})
