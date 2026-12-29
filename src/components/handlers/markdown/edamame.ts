// SOURCING: edamame (a terminal Markdown editor: `edamame /abs/notes.md#github-slug`, explicit Ctrl-S),
// POSIX sh (`/bin/sh -c`, `exec`, `command -v`) and the login shell's PATH (`printenv PATH`), sha256sum / shasum, the
// terminal host's argv rule (apps/theorem-ide-host session.rs `terminal_argv`: the caller's program and
// arguments, passed directly with no shell reading them, empty arguments forwarded), mdast-util-to-string
// and remark-parse for a heading's text.
//
// What it takes to open a real `.md` file on this machine in edamame, as plain data and pure decisions: the
// arguments the host starts, the one small script they carry, what its exit codes mean, and the anchor a
// heading becomes. Nothing here starts anything.
import { toString } from 'mdast-util-to-string'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'
import type { Heading } from 'mdast'

/** The file is not where the app read it (another machine, moved, or changed since). */
export const EXIT_NOT_HERE = 71
/** The login shell cannot find `edamame`. */
export const EXIT_NOT_INSTALLED = 72

/**
 * What `/bin/sh` runs, with the file, its sha256 and the anchor as `$1`, `$2` and `$3`. The file is checked
 * on the machine that runs it, first for being there and holding what the app read, then for `edamame`
 * itself; only then does edamame replace the shell. Nothing is interpolated: the path is an argument, so a
 * space, a quote, a `#` or a leading dash in a name is only that.
 *
 * The script is always POSIX sh. The person's login shell (whatever it is: zsh, fish, nushell) is asked for
 * one thing, its PATH, because that is where a profile puts brew and cargo; its last line is taken, since a
 * profile may print. The inherited PATH and the usual install places follow it, so a login shell that fails
 * or prints nothing costs only what its profile added.
 */
export const LAUNCH_SCRIPT = [
  'file=$1 want=$2 at=$3',
  `[ -f "$file" ] || exit ${EXIT_NOT_HERE}`,
  'have=$({ sha256sum || shasum -a 256; } < "$file" 2>/dev/null | cut -d " " -f 1)',
  `[ "$have" = "$want" ] || exit ${EXIT_NOT_HERE}`,
  `login=$("\${SHELL:-/bin/sh}" -lc 'printenv PATH' </dev/null 2>/dev/null | tail -n 1)`,
  'PATH="${login:+$login:}$PATH:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"',
  'export PATH',
  `command -v edamame >/dev/null 2>&1 || exit ${EXIT_NOT_INSTALLED}`,
  '[ -z "$at" ] || exec edamame "$file#$at"',
  'exec edamame "$file"',
].join('\n')

/** What the host starts: `/bin/sh` running the script. */
export function launchArgv(launch: {
  /** The file's absolute path on this machine. */
  path: string
  /** Its sha256, hex, as the app read it. */
  sha256: string
  /** The GitHub slug of a heading to open at, when there is one. */
  anchor?: string
}): string[] {
  return [
    '/bin/sh',
    '-c',
    LAUNCH_SCRIPT,
    'edamame',
    launch.path,
    launch.sha256,
    launch.anchor ?? '',
  ]
}

/** How GitHub names a heading: lowercase, only letters, numbers, `-` and `_`, spaces as `-`. */
export function githubSlug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replaceAll(' ', '-')
}

const parser = unified().use(remarkParse)

/** The slugs of a Markdown text's headings in order, a repeat counted as `-1`, `-2`, as GitHub does. */
export function headingSlugs(markdown: string): { text: string; slug: string }[] {
  const seen = new Map<string, number>()
  const found: { text: string; slug: string }[] = []
  visit(parser.parse(markdown), 'heading', (node: Heading) => {
    const text = toString(node)
    const base = githubSlug(text)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    found.push({ text, slug: count === 0 ? base : `${base}-${count}` })
  })
  return found
}

/**
 * The anchor for a reveal request (`#Heading`, or `#^block`), counted from the file's own text; none when
 * the request names no heading the file has, a block, or when the file's name holds a `#` (edamame would
 * read it as the start of an anchor).
 */
export function anchorFor(
  markdown: string,
  path: string,
  subpath: string | undefined,
): string | undefined {
  if (subpath === undefined || path.includes('#')) return undefined
  const wanted = subpath.replace(/^#/, '').trim()
  if (wanted === '' || wanted.startsWith('^')) return undefined
  const all = headingSlugs(markdown)
  const lower = wanted.toLowerCase()
  return (
    all.find((heading) => heading.text.trim().toLowerCase() === lower) ??
    all.find((heading) => heading.slug === lower)
  )?.slug
}

/** Why edamame is not running, for the person. */
export type Ending =
  | { readonly kind: 'not-here' }
  | { readonly kind: 'not-installed' }
  | { readonly kind: 'exited'; readonly code: number | null | undefined }

/** What the terminal's exit says. Leaving by 0 is the person's own Ctrl-Q. */
export function endingOf(code: number | null | undefined): Ending {
  if (code === EXIT_NOT_HERE) return { kind: 'not-here' }
  if (code === EXIT_NOT_INSTALLED) return { kind: 'not-installed' }
  return { kind: 'exited', code }
}

/** How to install edamame, the two ways its authors give. */
export const INSTALL_LINES = [
  'brew install mijowi/tap/edamame',
  'cargo install edamame',
] as const

/** The sentence for an ending. */
export function endingMessage(ending: Ending, name: string): string {
  switch (ending.kind) {
    case 'not-here':
      return `${name} is not on this machine, or it changed since it was read. Open it where it lives, or reopen.`
    case 'not-installed':
      return 'edamame is not installed. Install it, then reopen.'
    case 'exited':
      return ending.code === 0 || ending.code == null
        ? `edamame closed ${name}.`
        : `edamame exited with code ${String(ending.code)}.`
  }
}
