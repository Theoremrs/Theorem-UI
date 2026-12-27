// Pure helpers for cleaning display labels, attributing messages that arrived
// from outside the person's own composer, and validating GitHub item URLs.

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

const COMPLEX_SCRIPT =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Myanmar}\p{Script=Khmer}]/u

// Union strip set: C0/C1 controls, lone surrogates, Unicode tag characters,
// invisible blank/filler code points (including U+2800 Braille Pattern Blank),
// and format/bidi characters (\p{Cf}) except ZWJ (U+200D) and ZWNJ (U+200C),
// which are checked contextually so emoji sequences and complex scripts stay
// intact while standalone or Latin joiners are stripped.
const ALWAYS_STRIP =
  /[\p{Cc}\p{Cs}]|[\u{E0000}-\u{E007F}]|\u034F|\u115F|\u1160|\u17B4|\u17B5|\u180E|\u2800|\u3164|\uFFA0|(?!\u200C|\u200D)\p{Cf}/gu

const KEEP_EMOJI_BEFORE_ZWJ =
  /\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?$/u
const KEEP_EMOJI_AFTER_ZWJ = /^\p{Extended_Pictographic}/u
const HAS_VISIBLE_BASE = /[^\s\p{Mn}\p{Me}\u2800]/u
const LINE_BREAKS = /\r\n|\r|\n|\u0085|\u2028|\u2029/

const GITHUB_PREFIX = 'https://github.com/'
const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const GITHUB_REPO = /^[A-Za-z0-9._-]+$/
const GITHUB_NUMBER = /^[1-9]\d*$/
const GITHUB_COMMIT = /^[0-9a-fA-F]{7,40}$/
const BAD_URL_CHARS = /[\s\\\p{Cc}]/u
const BAD_PERCENT = /%(?![0-9A-Fa-f]{2})/
const ENCODED_PATH_SEP = /%2[ef]|%5c/i

function splitGraphemes(text: string): string[] {
  const out: string[] = []
  for (const { segment } of GRAPHEMES.segment(text)) out.push(segment)
  return out
}

function stripDisallowedChars(text: string): string {
  const stripped = text.replace(ALWAYS_STRIP, '')
  if (!stripped.includes('\u200C') && !stripped.includes('\u200D'))
    return stripped
  const points = Array.from(stripped)
  let out = ''
  for (let i = 0; i < points.length; i++) {
    const ch = points[i]!
    if (ch !== '\u200C' && ch !== '\u200D') {
      out += ch
      continue
    }
    const prev = points[i - 1] ?? ''
    const next = points[i + 1] ?? ''
    if (!prev || !next) continue
    if (ch === '\u200D') {
      const before = points.slice(Math.max(0, i - 2), i).join('')
      if (
        (KEEP_EMOJI_BEFORE_ZWJ.test(before) &&
          KEEP_EMOJI_AFTER_ZWJ.test(next)) ||
        (COMPLEX_SCRIPT.test(prev) && COMPLEX_SCRIPT.test(next))
      ) {
        out += ch
      }
      continue
    }
    if (COMPLEX_SCRIPT.test(prev) && COMPLEX_SCRIPT.test(next)) {
      out += ch
    }
  }
  return out
}

/**
 * Cleans an untrusted display label (sender name, item title, etc.): collapses
 * whitespace, strips control/surrogate/tag/bidi/invisible characters while
 * preserving emoji and complex-script joiners, requires at least one visible
 * base character, and caps length by grapheme cluster with an ellipsis.
 */
export function cleanDisplayLabel(
  value: unknown,
  max = 120,
): string | undefined {
  if (typeof value !== 'string') return undefined
  const collapsed = value.replace(/\s+/g, ' ')
  const cleaned = stripDisallowedChars(collapsed).replace(/\s+/g, ' ').trim()
  if (!cleaned || !HAS_VISIBLE_BASE.test(cleaned)) return undefined
  const limit = Math.max(2, max)
  const graphemes = splitGraphemes(cleaned)
  if (graphemes.length <= limit) return cleaned
  return `${graphemes
    .slice(0, limit - 1)
    .join('')
    .trimEnd()}…`
}

/** Alias retained for callers referencing the outside-message cleaner by name. */
export const cleanOutsideLabel = cleanDisplayLabel

/**
 * Cleans one body line for plain terminal rendering: replaces tabs with spaces
 * and removes control, direction, surrogate, tag, and invisible characters
 * while preserving emoji/script joiners and ordinary spacing.
 */
export function cleanOutsideBodyLine(line: string): string {
  return stripDisallowedChars(line.replace(/\t/g, '  '))
}

function wrapGraphemes(line: string, maxColumns: number): string[] {
  const graphemes = splitGraphemes(line)
  if (graphemes.length <= maxColumns) return [line]
  const out: string[] = []
  let start = 0
  while (start < graphemes.length) {
    const remaining = graphemes.length - start
    if (remaining <= maxColumns) {
      out.push(graphemes.slice(start).join(''))
      break
    }
    let splitAt = start + maxColumns
    for (let i = splitAt; i > start; i--) {
      if (graphemes[i - 1] === ' ') {
        splitAt = i
        break
      }
    }
    if (splitAt === start) splitAt = start + maxColumns
    out.push(graphemes.slice(start, splitAt).join('').trimEnd())
    start = splitAt
    while (start < graphemes.length && graphemes[start] === ' ') start++
  }
  return out.length ? out : ['']
}

/**
 * Splits an outside message body on every line break kind, cleans control and
 * direction characters from each line, and wraps long lines so every emitted
 * terminal row keeps its quote bar.
 */
export function splitOutsideBodyLines(text: string, maxColumns = 72): string[] {
  const width = Math.max(8, maxColumns)
  return text
    .replaceAll('\u000B', '\n')
    .replaceAll('\u000C', '\n')
    .split(LINE_BREAKS)
    .flatMap((raw) => wrapGraphemes(cleanOutsideBodyLine(raw), width))
}

/**
 * Accepts only a real `https://github.com/<owner>/<repo>/(issues|pull|discussions|commit)/<id>`
 * address (with an optional query or fragment), parsed with `URL` and free of
 * dot segments, double slashes, encoded slashes/dots or bad percent escapes.
 */
export function githubItemUrl(address: unknown): string | undefined {
  if (typeof address !== 'string' || !address.startsWith(GITHUB_PREFIX))
    return undefined
  if (BAD_URL_CHARS.test(address) || BAD_PERCENT.test(address)) return undefined
  const rest = address.slice('https://github.com'.length)
  const cut = rest.search(/[?#]/)
  const rawPath = cut === -1 ? rest : rest.slice(0, cut)
  if (rawPath.includes('//') || ENCODED_PATH_SEP.test(rawPath)) return undefined
  const segments = rawPath.slice(1).split('/')
  if (segments.length !== 4) return undefined
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..',
    )
  )
    return undefined
  const [owner = '', repo = '', kind = '', id = ''] = segments
  if (!GITHUB_OWNER.test(owner) || !GITHUB_REPO.test(repo)) return undefined
  const validItem =
    ((kind === 'issues' || kind === 'pull' || kind === 'discussions') &&
      GITHUB_NUMBER.test(id)) ||
    (kind === 'commit' && GITHUB_COMMIT.test(id))
  if (!validItem) return undefined
  let parsed: URL
  try {
    parsed = new URL(address)
  } catch {
    return undefined
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'github.com' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== rawPath
  )
    return undefined
  return parsed.href
}

export type OutsideSource = {
  from?: string
  github: boolean
  item?: string
  url?: string
}

/** Who wrote words the person did not, as far as their origin says. */
export function outsideSource(origin: unknown): OutsideSource {
  const part =
    origin !== null && typeof origin === 'object' && !Array.isArray(origin)
      ? (origin as Record<string, unknown>)
      : {}
  const where = typeof part.place === 'string' ? part.place : ''
  const github =
    where === 'a GitHub comment' || where.startsWith('a GitHub comment on ')
  // "a GitHub comment on <item> (<address>)" or "a GitHub comment on <item>",
  // optionally followed by "; ...".
  const match = github
    ? /^a GitHub comment on ([^();]+?)(?:\s+\(([^;]*)\))?(?:;|$)/.exec(where)
    : null
  const item = match ? cleanDisplayLabel(match[1]) : undefined
  return {
    from: cleanDisplayLabel(part.from),
    github,
    item,
    url: item && match && match[2] ? githubItemUrl(match[2]) : undefined,
  }
}

/** Plain-text heading naming an outside message's quoted sender and item. */
export function outsideHeading(origin: unknown): string {
  const { from, github, item } = outsideSource(origin)
  if (github) {
    let heading = 'GitHub comment'
    if (from) heading += ` by “${from}”`
    if (item) heading += ` on ${item}`
    return heading
  }
  return from
    ? `Message from outside, signed “${from}”`
    : 'Message from outside'
}
