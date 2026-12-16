// SOURCING: bun:test over the App source reader (app-source.ts), the library
// registry (app-libraries.ts) and the App type check (app-check.ts, tsrs over
// the generated declarations and zod's own from node_modules), as
// immersive-library.test.ts checks the reference fixture. It holds the Theorem
// landing publication (publications/theorem-landing) to the libraries and
// bridge APIs that exist, and to the honesty rules its spec sets.
import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { tsc } from '@tsrs/wasm'
import * as immersive from '@/lib/immersive'
import { checkLibraryFromDisk } from '../../../test/blocks/check-library'
import { checkAppSources } from './app-check'
import { APP_LIBRARIES } from './app-libraries'
import { appSourcesOf } from './app-source'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const LANDING =
  process.env.THEOREM_LANDING_APP ??
  path.join(ROOT, 'publications/theorem-landing/index.html')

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

describe('the Theorem landing publication', () => {
  const html = readFileSync(LANDING, 'utf8')
  const sources = appSourcesOf(html)!
  const main = sources.files['main.ts']!

  test('is one self-contained App: no fetched fonts, images or frames', () => {
    expect(sources.entry).toBe('main.ts')
    const page = new DOMParser().parseFromString(html, 'text/html')
    expect(page.querySelectorAll('link, img, iframe')).toHaveLength(0)
    const css = page.querySelector('style')!.textContent
    expect(css).not.toMatch(/@import|@font-face|url\(/)
    expect(css).toContain('prefers-reduced-motion')
    expect(
      page.querySelector('noscript')?.textContent.trim().length,
    ).toBeGreaterThan(120)
  })

  test('keeps the honest copy the spec requires', () => {
    expect(html).toContain('Theorem. The user agent.')
    expect(html).toContain('Created by')
    expect(html).toContain('Travis Gilbert')
    // The collage is a text credit until the founder's materials exist.
    if (html.includes('<meta name="theorem-study" content="v1">')) {
      // The Observatory brief calls for a plain visible credit until approved art exists.
      const credit = html
        .match(/<figure id="collage"[^>]*>([\s\S]*?)<\/figure>/)?.[1]
        ?.trim()
      expect(credit).toBe(
        '<figcaption>Created by <strong>Travis Gilbert</strong></figcaption>',
      )
    } else {
      expect(html).toMatch(
        /Text credit while the collage materials are pending/,
      )
    }
    // The program shown is read from this App's own source, between markers.
    expect(main).toContain('// #hero-program-begin')
    expect(main).toContain('// #hero-program-end')
    // A CPU fallback is never labelled as WebGPU.
    expect(main).toContain('CPU (WebGPU unavailable')
  })

  test('imports only registered libraries, and names only what they export', () => {
    const named = /import\s*\{([^}]*)\}\s*from\s*'@theorem\/immersive'/.exec(
      main,
    )![1]!
    for (const name of named
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean))
      expect([name, name in immersive]).toEqual([name, true])
    for (const [, specifier] of main.matchAll(/from\s+'([^']+)'/g))
      expect(Object.hasOwn(APP_LIBRARIES, specifier!)).toBe(true)
  })

  test('calls only documented bridge APIs, and type-checks against them', async () => {
    const used = new Set(
      [...main.matchAll(/\btheorem\.([a-zA-Z]+)(?:\.([a-zA-Z]+))?/g)].map(
        ([, top, member]) => (member ? `${top}.${member}` : top!),
      ),
    )
    expect([...used].sort()).toEqual([
      'files.text',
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
  }, 180_000)
})
