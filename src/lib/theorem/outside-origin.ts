// Pure helpers for cleaning display labels, attributing messages that arrived
// from outside the person's own composer, and validating GitHub item URLs.

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

const COMPLEX_SCRIPT =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Myanmar}\p{Script=Khmer}]/u

// Union strip set: C0/C1 controls, lone surrogates, Unicode noncharacters,
// tag-block code points (U+E0000-U+E00FF), invisible blank/filler code points
// (including U+2800 Braille Pattern Blank and U+FFFC), and format/bidi
// characters (\p{Cf}) except ZWJ (U+200D) and ZWNJ (U+200C), which are checked
// contextually so emoji sequences and complex scripts stay intact while
// standalone or Latin joiners are stripped.
const ALWAYS_STRIP =
  /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\u115F\u1160\u180E\u2800\u3164\uFFA0\uFEFF\uFFF0-\uFFF8\uFFFC]+|[\p{Cc}\p{Cs}\p{Noncharacter_Code_Point}]|[\u{E0000}-\u{E00FF}]|\u034F|\u17B4|\u17B5|\u180B|\u180C|\u180D|\u180F|(?!\u200C|\u200D)\p{Cf}/gu

const KEEP_EMOJI_BEFORE_ZWJ =
  /\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?$/u
const KEEP_EMOJI_AFTER_ZWJ = /^\p{Extended_Pictographic}/u
const WHITESPACE = /[\s\u0085]+/g
const ASCII_PRINTABLE = /^[ -~]*$/
const VISIBLE_BASE_CHAR =
  /[^\s\u0085\p{Mn}\p{Me}\p{Cc}\p{Cs}\p{Cf}\p{Noncharacter_Code_Point}\u{E0000}-\u{E00FF}\u115F\u1160\u180E\u2065\u2800\u3164\uFFA0\uFFF0-\uFFF8\uFFFC]/u
const NON_COMMON_INVISIBLE =
  /[^\u0300-\u036F\uFE00-\uFE0F \t\r\n\u0085\u00A0\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\uFEFF\uFFFC]/g
const WIDE_EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u
const MAX_DISPLAY_CODE_POINTS = 200
export const MAX_OUTSIDE_BODY_SLICE = 16_384
const MAX_GRAPHEME_CODE_POINTS = 32
const LINE_BREAKS = /\r\n|\r|\n|\u0085|\u2028|\u2029/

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
 * Reports whether `text` (from UTF-16 offset `from`) contains at least one
 * visible base character under the same strip set as `cleanDisplayLabel`,
 * without altering the text and stopping at the first visible character.
 */
export function hasVisibleText(text: unknown, from = 0): boolean {
  if (typeof text !== 'string' || from >= text.length) return false
  NON_COMMON_INVISIBLE.lastIndex = Math.max(0, from)
  for (
    let m = NON_COMMON_INVISIBLE.exec(text);
    m;
    m = NON_COMMON_INVISIBLE.exec(text)
  ) {
    const cp = text.codePointAt(m.index)!
    if (cp >= 0x21 && cp <= 0x7e) return true
    if (VISIBLE_BASE_CHAR.test(String.fromCodePoint(cp))) return true
    NON_COMMON_INVISIBLE.lastIndex = m.index + (cp > 0xffff ? 2 : 1)
  }
  return false
}

/**
 * Cleans an untrusted display label (sender name, item title, etc.): collapses
 * whitespace (including U+0085), strips control/surrogate/noncharacter/tag/
 * bidi/invisible characters while preserving emoji and complex-script joiners,
 * requires at least one visible base character (re-checked after cutting), and
 * caps length to at most `maxGraphemes` graphemes and 200 Unicode code points
 * (including `…`).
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
  if (!cleaned || !hasVisibleText(cleaned)) return undefined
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
  const trimmed = out.trimEnd()
  if (!hasVisibleText(trimmed)) return undefined
  return `${trimmed}…`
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
  if (ASCII_PRINTABLE.test(line)) return line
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

function capGrapheme(grapheme: string): string {
  if (grapheme.length <= MAX_GRAPHEME_CODE_POINTS) return grapheme
  let count = 0
  let end = 0
  for (const ch of grapheme) {
    if (count === MAX_GRAPHEME_CODE_POINTS) break
    count += 1
    end += ch.length
  }
  return grapheme.slice(0, end).replace(/[\u200C\u200D]+$/, '')
}

export type OutsideBodyPreview = {
  lines: string[]
  truncated: boolean
}

/**
 * Formats a bounded prefix (at most `MAX_OUTSIDE_BODY_SLICE` UTF-16 units) of
 * an outside message body: splits all line break kinds, cleans and segments
 * each whole line once, wraps by display columns, caps stacked marks per
 * grapheme, stops at `maxLines` rows, and reports `truncated` when any visible
 * text was omitted.
 */
export function formatOutsideBody(
  text: string,
  maxColumns = 72,
  maxLines = 40,
): OutsideBodyPreview {
  const width = Math.max(8, maxColumns)
  const rowCap = Math.max(1, maxLines)
  let sliceEnd = text.length
  let cut = false
  if (text.length > MAX_OUTSIDE_BODY_SLICE) {
    sliceEnd = MAX_OUTSIDE_BODY_SLICE
    const last = text.charCodeAt(sliceEnd - 1)
    if (last >= 0xd800 && last <= 0xdbff) sliceEnd -= 1
    else if (last === 0x0d && text.charCodeAt(sliceEnd) === 0x0a) sliceEnd -= 1
    cut = true
  }

  const slice = cut ? text.slice(0, sliceEnd) : text
  const normalized = slice.replaceAll('\u000B', '\n').replaceAll('\u000C', '\n')
  const rawLines = normalized.split(LINE_BREAKS)

  const lines: string[] = []
  let omittedVisible = false
  let normOffset = 0

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    if (lines.length >= rowCap) {
      omittedVisible = hasVisibleText(normalized, normOffset)
      break
    }

    const raw = rawLines[lineIdx]!
    const sepEnd = normOffset + raw.length
    normOffset =
      sepEnd +
      (normalized.charCodeAt(sepEnd) === 0x0d &&
      normalized.charCodeAt(sepEnd + 1) === 0x0a
        ? 2
        : 1)
    const cleaned = cleanOutsideBodyLine(raw)
    const isCutLastLine = cut && lineIdx === rawLines.length - 1

    if (ASCII_PRINTABLE.test(cleaned)) {
      let body = cleaned
      if (isCutLastLine && body.length > 0) {
        if (hasVisibleText(body.slice(-1))) omittedVisible = true
        body = body.slice(0, -1)
      }
      if (body.length === 0 || (body.length > width && /^ +$/.test(body))) {
        lines.push('')
        continue
      }
      let start = 0
      while (start < body.length) {
        if (lines.length >= rowCap) {
          if (hasVisibleText(body, start)) omittedVisible = true
          break
        }
        if (body.length - start <= width) {
          lines.push(body.slice(start))
          break
        }
        let splitAt = start + width
        for (let i = splitAt; i > start; i--) {
          if (body.charCodeAt(i - 1) === 0x20) {
            splitAt = i
            break
          }
        }
        lines.push(body.slice(start, splitAt).trimEnd())
        start = splitAt
        while (start < body.length && body.charCodeAt(start) === 0x20)
          start += 1
      }
      if (omittedVisible) break
      continue
    }

    const graphemes = splitGraphemes(cleaned)
    if (isCutLastLine && graphemes.length > 0) {
      const dropped = graphemes.pop()!
      if (hasVisibleText(dropped)) omittedVisible = true
      if (graphemes.length > 0) {
        graphemes[graphemes.length - 1] = graphemes[
          graphemes.length - 1
        ]!.replace(/[\u200C\u200D]+$/, '')
      }
    }

    if (graphemes.length === 0) {
      lines.push('')
      continue
    }

    let start = 0
    while (start < graphemes.length) {
      if (lines.length >= rowCap) {
        if (hasVisibleText(graphemes.slice(start).join(''))) {
          omittedVisible = true
        }
        break
      }

      let fit = start
      let used = 0
      while (fit < graphemes.length) {
        const cols = graphemeColumns(graphemes[fit]!)
        if (used + cols > width && fit > start) break
        used += cols
        fit += 1
      }

      if (fit === graphemes.length) {
        lines.push(graphemes.slice(start).map(capGrapheme).join(''))
        break
      }

      let splitAt = fit
      for (let i = fit; i > start; i--) {
        if (graphemes[i - 1] === ' ') {
          splitAt = i
          break
        }
      }

      lines.push(
        graphemes.slice(start, splitAt).map(capGrapheme).join('').trimEnd(),
      )
      start = splitAt
      while (start < graphemes.length && graphemes[start] === ' ') start += 1
    }
    if (omittedVisible) break
  }

  return {
    lines,
    truncated: omittedVisible || (cut && hasVisibleText(text, sliceEnd)),
  }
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
