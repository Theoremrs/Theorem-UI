// SOURCING: the app's own stylesheets (src/**/*.css), read as text.
//
// A `:has()` whose argument asks for `:empty` makes the browser recheck every `:has()` in the page for each change to
// any text in it. In a 1,000-block note that restyled the whole document for every key (110 ms a key, 4.6 s for 34
// keys; 0.2 ms without those rules). Say it in an attribute the component sets instead.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const sheets = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sheets(path)
    return path.endsWith('.css') ? [path] : []
  })

/** Every `:has(` argument in the text, to its closing bracket. */
function hasArguments(css: string): string[] {
  const found: string[] = []
  for (let at = css.indexOf(':has('); at >= 0; at = css.indexOf(':has(', at + 1)) {
    let depth = 0
    let end = at + 4
    for (; end < css.length; end += 1) {
      if (css[end] === '(') depth += 1
      if (css[end] === ')' && --depth === 0) break
    }
    found.push(css.slice(at + 5, end))
  }
  return found
}

describe('stylesheets', () => {
  test('no :has() asks for :empty', () => {
    const offenders = sheets(join(import.meta.dir, '..'))
      .flatMap((path) => hasArguments(readFileSync(path, 'utf8')).map((arg) => `${path}: :has(${arg})`))
      .filter((line) => /:empty\b/.test(line.slice(line.indexOf(':has('))))
    expect(offenders).toEqual([])
  })
})
