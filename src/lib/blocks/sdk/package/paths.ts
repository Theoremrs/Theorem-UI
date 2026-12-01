// SOURCING: none: the package's path rule (TR-18). A package is a directory, so
// a path is the only thing that decides where its bytes land: a path that could
// leave the package, that two files could share on a case-insensitive disk, or
// that another platform refuses to create is refused before anything is read or
// written — and nothing is ever normalised into something else, because a
// reader that quietly rewrites a path has stopped being able to say where a
// byte went.
import type { Reason } from '../refusal'

/** What a path must satisfy: the two limits a package declares for paths. */
export interface PathRules {
  pathLength: number
  pathDepth: number
}

/** Whether a path may be a package path, or why it may not. */
export type PathVerdict = { ok: true } | { ok: false; reason: Reason }

/** The characters Windows refuses in a name, and the ones a shell reads. */
const UNSAFE = /[<>:"|?*]/

/** ASCII control characters, and DEL: a path a filesystem would misread. */
const hasControl = (text: string): boolean => {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

const no = (rule: string, message: string, detail: Record<string, unknown>) =>
  ({
    ok: false,
    reason: {
      code: 'path-refused',
      message,
      detail: { rule, ...detail },
    },
  }) as const

/**
 * Whether `path` is one this package may hold. Every rule is refused by its own
 * name, so an author is told which one they broke and where.
 */
export function checkPath(path: string, rules: PathRules): PathVerdict {
  if (typeof path !== 'string' || path.length === 0)
    return no('empty', 'A package path is not empty.', { path })
  if (path.length > rules.pathLength)
    return no(
      'too-long',
      `The path is ${path.length} characters; a package path is at most ${rules.pathLength}.`,
      { path },
    )
  if (path.startsWith('/'))
    return no(
      'absolute',
      `${path} is an absolute path; a package path is relative to the package.`,
      { path },
    )
  if (path.includes('\\'))
    return no(
      'backslash',
      `${path} separates its directories with a backslash; a package path uses /.`,
      { path },
    )
  if (hasControl(path))
    return no('control', 'The path holds a control character.', { path })
  const segments = path.split('/')
  if (segments.length > rules.pathDepth)
    return no(
      'too-deep',
      `The path is ${segments.length} directories deep; a package path is at most ${rules.pathDepth}.`,
      { path },
    )
  for (const segment of segments) {
    if (segment === '')
      return no(
        'empty-segment',
        `${path} has an empty directory or a trailing /, which names no file.`,
        { path },
      )
    if (segment === '..')
      return no(
        'traversal',
        `${path} leaves the package: a package path never names a parent directory.`,
        { path, segment },
      )
    if (segment === '.')
      return no(
        'dot-segment',
        `${path} names its own directory; a package path is written out in full.`,
        { path, segment },
      )
    if (UNSAFE.test(segment) || /\.$/.test(segment) || / $/.test(segment))
      return no(
        'segment-unsafe',
        `${path} holds ${segment}, which another platform refuses or silently changes when it creates the file.`,
        { path, segment },
      )
  }
  return { ok: true }
}

/**
 * Whether two package paths are one file on a case-insensitive disk. Two paths
 * that differ only by case would collide when the package is unpacked on macOS
 * or Windows, so a package may not hold both.
 */
export const pathsCollide = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase()
