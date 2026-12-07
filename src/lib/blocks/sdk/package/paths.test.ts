// SOURCING: none: bun:test over the package's path rule (TR-18): a package's
// paths are the only thing that decides where its bytes land, so a path that
// could leave the package, collide on a case-insensitive filesystem, or fail to
// unpack on another platform is refused before anything is read or written.
import { describe, expect, test } from 'bun:test'
import { PACKAGE_LIMITS } from './schema'
import { checkPath, pathsCollide } from './paths'

const at = (path: string) => checkPath(path, PACKAGE_LIMITS)

/** The code a path was refused under, or `allowed`. */
const verdict = (path: string) => {
  const checked = at(path)
  return checked.ok ? 'allowed' : checked.reason.code
}

describe('a package path', () => {
  test('is relative, and a directory is a prefix of the files in it', () => {
    for (const path of [
      'theorem-package.json',
      'state/construction.json',
      'source/mass.ts',
      'x-lab/notes/readme.md',
      'assets/audio/tone.wav',
    ])
      expect(verdict(path)).toBe('allowed')
  })

  test('cannot leave the package, however it is written', () => {
    for (const path of [
      '../escape.ts',
      'state/../../escape.ts',
      '..',
      '.',
      './state/construction.json',
      '/etc/passwd',
      'C:/Windows/system32',
      'state\\construction.json',
      'state//construction.json',
      'state/',
      '',
    ])
      expect(verdict(path)).not.toBe('allowed')
  })

  test('names the rule it broke, and the segment it broke it in', () => {
    expect(at('../escape.ts')).toMatchObject({
      ok: false,
      reason: { code: 'path-refused', detail: { rule: 'traversal' } },
    })
    expect(at('/etc/passwd')).toMatchObject({
      ok: false,
      reason: { detail: { rule: 'absolute' } },
    })
    expect(at('state\\construction.json')).toMatchObject({
      ok: false,
      reason: { detail: { rule: 'backslash' } },
    })
    expect(at('state//construction.json')).toMatchObject({
      ok: false,
      reason: { detail: { rule: 'empty-segment' } },
    })
    expect(at('state/construction.json\u0000')).toMatchObject({
      ok: false,
      reason: { detail: { rule: 'control' } },
    })
  })

  test('is one a person can unpack on another platform', () => {
    // Windows refuses these characters in a name, and a trailing dot or space
    // is silently dropped there: a package that uses them opens differently.
    for (const path of [
      'assets/a:b.png',
      'assets/a?.png',
      'assets/a*b.png',
      'assets/name.',
      'assets/name ',
      'assets/<x>.png',
      'assets/|x|.png',
      'assets/"x".png',
      'assets/x>.png',
    ])
      expect(verdict(path)).toBe('path-refused')
    expect(at('assets/a:b.png')).toMatchObject({
      ok: false,
      reason: { detail: { rule: 'segment-unsafe', segment: 'a:b.png' } },
    })
  })

  test('is within the length and depth limits, measured on the whole path', () => {
    const deep = Array.from({ length: 17 }, (_, index) => `d${index}`).join('/')
    expect(at(deep)).toMatchObject({
      ok: false,
      reason: { detail: { rule: 'too-deep' } },
    })
    expect(at(`source/${'a'.repeat(600)}.ts`)).toMatchObject({
      ok: false,
      reason: { detail: { rule: 'too-long' } },
    })
  })

  test('is refused when two of them are one file on a case-insensitive disk', () => {
    expect(pathsCollide('source/Mass.ts', 'source/mass.ts')).toBe(true)
    expect(pathsCollide('source/mass.ts', 'source/mass.ts')).toBe(true)
    expect(pathsCollide('source/mass.ts', 'source/mass2.ts')).toBe(false)
  })
})
