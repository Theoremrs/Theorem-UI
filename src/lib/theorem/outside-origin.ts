// Pure helpers for cleaning display labels, attributing messages that arrived
// from outside the person's own composer, and validating GitHub item URLs.

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

const COMPLEX_SCRIPT =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Myanmar}\p{Script=Khmer}]/u

// Union strip set: C0/C1 controls, lone surrogates, Unicode noncharacters,
// tag-block code points (U+E0000-U+E00FF), invisible blank/filler code points
// (including U+2800 Braille Pattern Blank), and format/bidi characters (\p{Cf})
// except ZWJ (U+200D) and ZWNJ (U+200C), which are checked contextually so
// emoji sequences and complex scripts stay intact while standalone or Latin
// joiners are stripped.
const ALWAYS_STRIP =
  /[\p{Cc}\p{Cs}\p{Noncharacter_Code_Point}]|[\u{E0000}-\u{E00FF}]|\u034F|\u115F|\u1160|\u17B4|\u17B5|\u180E|\u2800|\u3164|\uFFA0|(?!\u200C|\u200D)\p{Cf}/gu

const KEEP_EMOJI_BEFORE_ZWJ =
  /\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?$/u
const KEEP_EMOJI_AFTER_ZWJ = /^\p{Extended_Pictographic}/u
const WHITESPACE = /[\s\u0085]+/g
const HAS_VISIBLE_BASE = /[^\s\u0085\p{Mn}\p{Me}\u2800]/u
const WIDE_EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u
const CHUNK_CONTINUATION_CHAR = /^(?:\p{Mn}|\p{Me}|\p{Emoji_Modifier})$/u
const MAX_DISPLAY_CODE_POINTS = 200
const LINE_BREAK_CODES = new Set([0x0a, 0x0d, 0x0b, 0x0c, 0x85, 0x2028, 0x2029])

const QUOTE_REPLACEMENTS: Record<string, string> = {
  '“': '‘',
  '”': '’',
  '"': "'",
}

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

function codePointLength(text: string): number {
  let count = 0
  for (const _ of text) count += 1
  return count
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
 * Reports whether `text` contains at least one visible base character under
 * the same strip set as `cleanDisplayLabel`, without altering the text.
 */
export function hasVisibleText(text: unknown): boolean {
  if (typeof text !== 'string' || !text) return false
  return HAS_VISIBLE_BASE.test(stripDisallowedChars(text))
}

/**
 * Cleans an untrusted display label (sender name, item title, etc.): collapses
 * whitespace (including U+0085), strips control/surrogate/noncharacter/tag/
 * bidi/invisible characters while preserving emoji and complex-script joiners,
 * requires at least one visible base character, and caps length to at most
 * `maxGraphemes` graphemes and 200 Unicode code points (including `…`).
 */
export function cleanDisplayLabel(
  value: unknown,
  maxGraphemes = 120,
): string | undefined {
  if (typeof value !== 'string') return undefined
  const collapsed = value.replace(WHITESPACE, ' ')
  const cleaned = stripDisallowedChars(collapsed)
    .replace(WHITESPACE, ' ')
    .trim()
  if (!cleaned || !HAS_VISIBLE_BASE.test(cleaned)) return undefined
  const graphemeLimit = Math.max(2, maxGraphemes)
  const graphemes = splitGraphemes(cleaned)
  if (
    graphemes.length <= graphemeLimit &&
    codePointLength(cleaned) <= MAX_DISPLAY_CODE_POINTS
  ) {
    return cleaned
  }
  const graphemeBudget = graphemeLimit - 1
  const pointBudget = MAX_DISPLAY_CODE_POINTS - 1
  let out = ''
  let usedGraphemes = 0
  let usedPoints = 0
  for (const grapheme of graphemes) {
    const points = codePointLength(grapheme)
    if (
      usedGraphemes + 1 > graphemeBudget ||
      usedPoints + points > pointBudget
    ) {
      break
    }
    out += grapheme
    usedGraphemes += 1
    usedPoints += points
  }
  if (!out) {
    out = Array.from(graphemes[0]!)
      .slice(0, pointBudget)
      .join('')
      .replace(/[\u200C\u200D]+$/, '')
  }
  return `${out.trimEnd()}…`
}

/** Alias retained for callers referencing the outside-message cleaner by name. */
export const cleanOutsideLabel = cleanDisplayLabel

/**
 * Replaces double quotes inside a cleaned name with single quotes so the name
 * cannot break out of a surrounding `“…”` attribution heading.
 */
export function quoteSafeName(name: string): string {
  return name.replace(/[“”"]/g, (ch) => QUOTE_REPLACEMENTS[ch] ?? ch)
}

/**
 * Cleans one body line for plain terminal rendering: replaces tabs with spaces
 * and removes control, direction, surrogate, noncharacter, tag, and invisible
 * characters while preserving emoji/script joiners and ordinary spacing.
 */
export function cleanOutsideBodyLine(line: string): string {
  return stripDisallowedChars(line.replace(/\t/g, '  '))
}

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xa960 && cp <= 0xa97c) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6b) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1b000 && cp <= 0x1b16f) ||
    (cp >= 0x1f200 && cp <= 0x1f251) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
}

/** Terminal cell width for a single grapheme: 2 for wide/pictographic, else 1. */
export function graphemeColumns(grapheme: string): number {
  const cp = grapheme.codePointAt(0)
  if (cp === undefined) return 0
  if (cp < 0x0080 && grapheme.length === 1) return 1
  return isWideCodePoint(cp) || WIDE_EMOJI.test(grapheme) ? 2 : 1
}

function nextLineBreak(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (LINE_BREAK_CODES.has(text.charCodeAt(i))) return i
  }
  return -1
}

function advanceLineBreak(text: string, at: number): number {
  return text.charCodeAt(at) === 0x0d && text.charCodeAt(at + 1) === 0x0a
    ? at + 2
    : at + 1
}

function safeChunkEnd(text: string, start: number, limit: number): number {
  const maxStep = Math.min(limit, start + 512)
  let end = maxStep
  const hardStop = Math.min(limit, maxStep + 64)
  while (end < hardStop) {
    const prevCode = text.charCodeAt(end - 1)
    if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
      end += 1
      continue
    }
    const prevJoin = prevCode === 0x200c || prevCode === 0x200d
    const nextCp = text.codePointAt(end)
    if (nextCp === undefined) break
    const nextStr = String.fromCodePoint(nextCp)
    const nextIsContinuation =
      nextCp === 0x200c ||
      nextCp === 0x200d ||
      (nextCp >= 0xfe00 && nextCp <= 0xfe0f) ||
      CHUNK_CONTINUATION_CHAR.test(nextStr)
    if (prevJoin || nextIsContinuation) {
      end += nextStr.length
      continue
    }
    break
  }
  return end
}

export type OutsideBodyPreview = {
  lines: string[]
  truncated: boolean
}

type MeasuredGrapheme = { g: string; cols: number }

/**
 * Splits an outside message body on every line break kind, cleans control and
 * direction characters from each line, wraps by terminal display columns, and
 * stops reading as soon as `maxLines` rows are full and any non-empty rest is
 * known.
 */
export function formatOutsideBody(
  text: string,
  maxColumns = 72,
  maxLines = 40,
): OutsideBodyPreview {
  const width = Math.max(8, maxColumns)
  const rowCap = Math.max(1, maxLines)
  const lines: string[] = []

  for (let pos = 0; pos <= text.length;) {
    const brk = nextLineBreak(text, pos)
    const lineEnd = brk === -1 ? text.length : brk
    let cursor = pos
    const buf: MeasuredGrapheme[] = []
    let bufCols = 0

    const fillBuffer = () => {
      while (cursor < lineEnd && bufCols <= width) {
        const chunkEnd = safeChunkEnd(text, cursor, lineEnd)
        const cleaned = cleanOutsideBodyLine(text.slice(cursor, chunkEnd))
        cursor = chunkEnd
        if (!cleaned) continue
        for (const { segment } of GRAPHEMES.segment(cleaned)) {
          const cols = graphemeColumns(segment)
          buf.push({ g: segment, cols })
          bufCols += cols
        }
      }
    }

    if (lines.length >= rowCap) {
      while (cursor < lineEnd) {
        const chunkEnd = safeChunkEnd(text, cursor, lineEnd)
        const cleaned = cleanOutsideBodyLine(text.slice(cursor, chunkEnd))
        cursor = chunkEnd
        if (cleaned.trim().length > 0) {
          return { lines, truncated: true }
        }
      }
    } else {
      fillBuffer()
      if (buf.length === 0) {
        lines.push('')
      } else {
        while (buf.length > 0) {
          if (lines.length >= rowCap) {
            if (buf.some((item) => item.g !== ' ')) {
              return { lines, truncated: true }
            }
            buf.length = 0
            bufCols = 0
            while (cursor < lineEnd) {
              const chunkEnd = safeChunkEnd(text, cursor, lineEnd)
              const cleaned = cleanOutsideBodyLine(text.slice(cursor, chunkEnd))
              cursor = chunkEnd
              if (cleaned.trim().length > 0) {
                return { lines, truncated: true }
              }
            }
            break
          }

          if (bufCols <= width && cursor >= lineEnd) {
            lines.push(buf.map((item) => item.g).join(''))
            buf.length = 0
            bufCols = 0
            break
          }

          let fit = 0
          let used = 0
          while (fit < buf.length) {
            const nextCols = buf[fit]!.cols
            if (used + nextCols > width && fit > 0) break
            used += nextCols
            fit += 1
          }

          let splitAt = fit
          for (let i = fit; i > 0; i--) {
            if (buf[i - 1]!.g === ' ') {
              splitAt = i
              break
            }
          }
          if (splitAt === 0) splitAt = fit

          lines.push(
            buf
              .slice(0, splitAt)
              .map((item) => item.g)
              .join('')
              .trimEnd(),
          )

          for (let i = 0; i < splitAt; i++) bufCols -= buf[i]!.cols
          buf.splice(0, splitAt)

          do {
            let spaces = 0
            while (spaces < buf.length && buf[spaces]!.g === ' ') {
              bufCols -= buf[spaces]!.cols
              spaces += 1
            }
            if (spaces > 0) buf.splice(0, spaces)
            while (buf.length === 0 && cursor < lineEnd) fillBuffer()
          } while (buf.length > 0 && buf[0]!.g === ' ')
          if (buf.length > 0) fillBuffer()
        }
      }
    }

    if (brk === -1) break
    pos = advanceLineBreak(text, brk)
    if (pos === text.length) {
      if (lines.length < rowCap) lines.push('')
      break
    }
  }

  return { lines, truncated: false }
}

/**
 * Splits an outside message body on every line break kind, cleans control and
 * direction characters from each line, and wraps long lines by display columns.
 */
export function splitOutsideBodyLines(text: string, maxColumns = 72): string[] {
  return formatOutsideBody(text, maxColumns, Number.POSITIVE_INFINITY).lines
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
  const quoted = from ? `“${quoteSafeName(from)}”` : undefined
  if (github) {
    let heading = 'GitHub comment'
    if (quoted) heading += ` by ${quoted}`
    if (item) heading += ` on ${item}`
    return heading
  }
  return quoted
    ? `Message from outside, signed ${quoted}`
    : 'Message from outside'
}
