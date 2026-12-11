// SOURCING: micromark-util-decode-string (direct dependency in package.json)
// provides WHATWG HTML5 named character references across Bun, Node, Workers
// and browsers without requiring a DOM. Markup cleanup uses a bounded linear
// scan so untrusted HTML metadata and search-provider snippets normalize into
// readable plain text without executing HTML or corrupting literal code.
import { decodeString } from 'micromark-util-decode-string'

/** WHATWG HTML5 §13.2.5.73 numeric character reference replacements (0x80–0x9F). */
const HTML5_NUMERIC_REPLACEMENTS: Record<number, number> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
}

const XML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&nbsp;': '\u00a0',
}

const CODE_SPAN_NAMED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
}

const CODE_SPAN_NUMERIC_POINTS = new Set([34, 38, 39, 47, 60, 62])

const HTML_ENTITY_RE = /&(?:#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]{1,31});/g
const CODE_SPAN_ENTITY_RE =
  /&(?:amp|lt|gt|quot|apos|#[xX]0*(?:22|26|27|2[fF]|3[cCeE])|#0*(?:34|38|39|47|60|62));/g

function decodeNumericEntity(digits: string, radix: number): string {
  const point = parseInt(digits, radix)
  if (
    !Number.isFinite(point) ||
    point <= 0 ||
    point > 0x10ffff ||
    (point >= 0xd800 && point <= 0xdfff)
  ) {
    return '\uFFFD'
  }
  const mapped = HTML5_NUMERIC_REPLACEMENTS[point]
  return String.fromCodePoint(mapped ?? point)
}

/**
 * Decode HTML5 named and numeric character references in a single pass.
 * Decoded ampersands never start a second pass, so intentionally escaped
 * entity syntax such as `&amp;lt;Report&amp;gt;` decodes once to `&lt;Report&gt;`.
 */
export function decodeHtmlEntities(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(HTML_ENTITY_RE, (match) => {
    const fast = XML_ENTITIES[match]
    if (fast !== undefined) return fast
    if (match.charAt(1) === '#') {
      const hex = match.charAt(2) === 'x' || match.charAt(2) === 'X'
      return decodeNumericEntity(match.slice(hex ? 3 : 2, -1), hex ? 16 : 10)
    }
    // `match` contains no backslashes, so decodeString only resolves HTML5
    // named character references and returns unknown spellings unchanged.
    return decodeString(match)
  })
}

/** Decode only HTML transport escapes inside Markdown backtick code spans so
 *  `&lt;em&gt;` becomes `<em>` and `&amp;mdash;` becomes `&mdash;`, while a
 *  literal `&mdash;` inside backticks remains `&mdash;`. */
function decodeCodeSpanTransportEntities(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(CODE_SPAN_ENTITY_RE, (match) => {
    const named = CODE_SPAN_NAMED_ENTITIES[match]
    if (named !== undefined) return named
    const hex = match.charAt(2) === 'x' || match.charAt(2) === 'X'
    const point = parseInt(match.slice(hex ? 3 : 2, -1), hex ? 16 : 10)
    return CODE_SPAN_NUMERIC_POINTS.has(point)
      ? String.fromCodePoint(point)
      : match
  })
}

/** Truncate by Unicode scalar value (code point) so astral characters such as
 *  emoji or math symbols are never split into broken UTF-16 lone surrogates. */
export function truncateCodePoints(
  text: string,
  maxCodePoints: number,
  suffix = '',
): string {
  if (text.length <= maxCodePoints) return text
  const points = Array.from(text)
  if (points.length <= maxCodePoints) return text
  return `${points.slice(0, maxCodePoints).join('')}${suffix}`
}

/** Paired inline formatting/highlight and transport container tags whose inner
 *  text stays readable once the transport wrapper is removed. */
const FORMATTING_TAGS = new Set([
  'em',
  'strong',
  'b',
  'i',
  'mark',
  'u',
  's',
  'del',
  'ins',
  'sub',
  'sup',
  'small',
  'span',
  'a',
  'font',
  'abbr',
  'cite',
  'q',
  'time',
  'p',
  'div',
])

const BLOCK_WRAPPER_TAGS = new Set(['p', 'div'])

/** HTML code elements whose interior is intentional literal code. */
const CODE_TAGS = new Set(['code', 'pre', 'kbd', 'samp'])

/** Active or non-prose elements whose contents are discarded outside code. */
const DROP_CONTENT_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'iframe',
  'svg',
  'object',
  'audio',
  'video',
])

/** Raw-text non-prose elements whose body ends at the first matching end tag. */
const RAW_DROP_TAGS = new Set(['script', 'style'])

/** Void active/embedded elements discarded when carrying attributes or
 *  self-closing, while bare prose mentions such as `<img>` remain text. */
const DROP_VOID_TAGS = new Set(['img', 'embed', 'input', 'source'])

const RECOGNIZED_TAGS = new Set([
  ...FORMATTING_TAGS,
  ...CODE_TAGS,
  ...DROP_CONTENT_TAGS,
  ...DROP_VOID_TAGS,
  'br',
  'wbr',
])

const MAX_TAG_HEAD_LENGTH = 2048

const isAsciiSpace = (ch: string): boolean =>
  ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'

const isAsciiAlpha = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122)

const isAsciiTagNameChar = (code: number): boolean =>
  isAsciiAlpha(code) || (code >= 48 && code <= 57) || code === 45

const isAsciiAttrNameChar = (code: number): boolean =>
  isAsciiTagNameChar(code) || code === 95 || code === 58

function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

/**
 * Forward-only attribute scan for a recognized HTML tag head. Rejects code or
 * math expressions like `a<b && <em>hi</em>` where operators or another `<`
 * appear before `>`, and caps tag head length so pathological inputs stay O(n).
 */
function scanRecognizedTagEnd(
  text: string,
  start: number,
  closing: boolean,
): { end: number; hasAttrs: boolean; selfClosing: boolean } | null {
  const limit = Math.min(text.length, start + MAX_TAG_HEAD_LENGTH)
  let cursor = start
  if (closing) {
    while (cursor < limit && isAsciiSpace(text.charAt(cursor))) cursor++
    return cursor < limit && text.charAt(cursor) === '>'
      ? { end: cursor, hasAttrs: false, selfClosing: false }
      : null
  }
  let state: 'beforeName' | 'name' | 'afterName' | 'beforeValue' | 'value' =
    'beforeName'
  let quote = ''
  let hasAttrs = false
  let selfClosing = false
  while (cursor < limit) {
    const ch = text.charAt(cursor)
    if (quote) {
      if (ch === quote) {
        quote = ''
        state = 'beforeName'
      }
      cursor++
      continue
    }
    if (ch === '>') {
      return { end: cursor, hasAttrs, selfClosing }
    }
    if (ch === '<') return null
    if (state === 'value') {
      if (isAsciiSpace(ch)) state = 'beforeName'
      else if (ch === '"' || ch === "'" || ch === '`') return null
      else selfClosing = false
    } else if (state === 'beforeValue') {
      if (ch === '"' || ch === "'") {
        quote = ch
        selfClosing = false
      } else if (!isAsciiSpace(ch)) {
        if (ch === '`') return null
        state = 'value'
        selfClosing = false
      }
    } else if (isAsciiSpace(ch)) {
      if (state === 'name') state = 'afterName'
    } else if (ch === '/') {
      state = 'beforeName'
      selfClosing = true
    } else if (ch === '=' && state !== 'beforeName') {
      state = 'beforeValue'
      selfClosing = false
    } else if (isAsciiAttrNameChar(ch.charCodeAt(0))) {
      hasAttrs = true
      selfClosing = false
      state = 'name'
    } else {
      return null
    }
    cursor++
  }
  return null
}

/** Pre-index maximal backtick runs by length so matching inline code spans is
 *  O(1) per run and guaranteed linear overall. */
function indexBacktickRuns(text: string): Map<number, number[]> {
  const runs = new Map<number, number[]>()
  let cursor = 0
  while (cursor < text.length) {
    if (text.charAt(cursor) !== '`') {
      cursor++
      continue
    }
    const start = cursor
    while (cursor < text.length && text.charAt(cursor) === '`') cursor++
    const length = cursor - start
    let list = runs.get(length)
    if (!list) {
      list = []
      runs.set(length, list)
    }
    list.push(start)
  }
  return runs
}

type Segment = { code: boolean; text: string }

/** Split `text` into alternating plain and matched Markdown backtick spans. */
function splitBacktickSpans(text: string): Segment[] {
  if (!text.includes('`')) return [{ code: false, text }]
  const runs = indexBacktickRuns(text)
  const runCursor = new Map<number, number>()
  const segments: Segment[] = []
  let plainStart = 0
  let cursor = 0
  while (cursor < text.length) {
    if (text.charAt(cursor) !== '`') {
      cursor++
      continue
    }
    const start = cursor
    while (cursor < text.length && text.charAt(cursor) === '`') cursor++
    const length = cursor - start
    const positions = runs.get(length)
    let index = runCursor.get(length) ?? 0
    while (positions && index < positions.length && positions[index]! <= start) {
      index++
    }
    runCursor.set(length, index)
    const closeStart = positions?.[index]
    if (closeStart !== undefined) {
      if (start > plainStart) {
        segments.push({ code: false, text: text.slice(plainStart, start) })
      }
      const closeEnd = closeStart + length
      segments.push({ code: true, text: text.slice(start, closeEnd) })
      runCursor.set(length, index + 1)
      cursor = closeEnd
      plainStart = closeEnd
    }
  }
  if (plainStart < text.length) {
    segments.push({ code: false, text: text.slice(plainStart) })
  }
  return segments
}

type Token =
  | { kind: 'text'; value: string }
  | { kind: 'code'; value: string }
  | { kind: 'comment'; raw: string }
  | { kind: 'br'; raw: string }
  | { kind: 'wbr'; raw: string }
  | {
      kind: 'open'
      name: string
      raw: string
      hasAttrs: boolean
      selfClosing: boolean
    }
  | { kind: 'close'; name: string; raw: string }

function tokenizeSegments(segments: Segment[]): Token[] {
  const tokens: Token[] = []
  for (const segment of segments) {
    if (segment.code) {
      tokens.push({ kind: 'code', value: segment.text })
      continue
    }
    const text = segment.text
    let textStart = 0
    let cursor = 0
    let noMoreComments = false
    const flushText = (end: number) => {
      if (end > textStart) {
        tokens.push({ kind: 'text', value: text.slice(textStart, end) })
      }
    }
    while (cursor < text.length) {
      const open = text.indexOf('<', cursor)
      if (open === -1) break
      if (!noMoreComments && text.startsWith('<!--', open)) {
        const close = text.indexOf('-->', open + 4)
        if (close !== -1) {
          flushText(open)
          tokens.push({ kind: 'comment', raw: text.slice(open, close + 3) })
          cursor = close + 3
          textStart = cursor
          continue
        }
        noMoreComments = true
      }
      let pos = open + 1
      const closing = text.charAt(pos) === '/'
      if (closing) pos++
      if (pos >= text.length || !isAsciiAlpha(text.charCodeAt(pos))) {
        cursor = open + 1
        continue
      }
      const nameStart = pos
      while (pos < text.length && isAsciiTagNameChar(text.charCodeAt(pos))) {
        pos++
      }
      const boundary = text.charAt(pos)
      if (
        boundary !== '>' &&
        boundary !== '/' &&
        !isAsciiSpace(boundary)
      ) {
        cursor = open + 1
        continue
      }
      const name = asciiLower(text.slice(nameStart, pos))
      if (!RECOGNIZED_TAGS.has(name)) {
        cursor = open + 1
        continue
      }
      const scanned = scanRecognizedTagEnd(text, pos, closing)
      if (!scanned) {
        cursor = open + 1
        continue
      }
      const raw = text.slice(open, scanned.end + 1)
      flushText(open)
      if (name === 'br') {
        tokens.push(
          closing ? { kind: 'text', value: raw } : { kind: 'br', raw },
        )
      } else if (name === 'wbr') {
        tokens.push(
          closing ? { kind: 'text', value: raw } : { kind: 'wbr', raw },
        )
      } else if (closing) {
        tokens.push({ kind: 'close', name, raw })
      } else {
        tokens.push({
          kind: 'open',
          name,
          raw,
          hasAttrs: scanned.hasAttrs,
          selfClosing: scanned.selfClosing,
        })
      }
      cursor = scanned.end + 1
      textStart = cursor
    }
    flushText(text.length)
  }
  return tokens
}

function collapseAsciiSpaces(text: string): string {
  return text.replace(/[\t\r\n ]+/g, ' ')
}

function stripTransportMarkup(segments: Segment[]): string {
  const tokens = tokenizeSegments(segments)
  // Pre-index closing tag token positions per tag name for O(1) matching.
  const closeIndices = new Map<string, number[]>()
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token.kind === 'close') {
      let list = closeIndices.get(token.name)
      if (!list) {
        list = []
        closeIndices.set(token.name, list)
      }
      list.push(i)
    }
  }
  const closeCursor = new Map<string, number>()
  const nextCloseAfter = (name: string, afterIndex: number): number | undefined => {
    const list = closeIndices.get(name)
    if (!list) return undefined
    let cursor = closeCursor.get(name) ?? 0
    while (cursor < list.length && list[cursor]! <= afterIndex) cursor++
    closeCursor.set(name, cursor)
    return list[cursor]
  }

  // Precompute balanced close indices for code and nestable drop elements in
  // O(n) so nested examples like `<code>&lt;code&gt;x&lt;/code&gt;</code>`
  // and `<svg><svg></svg>after</svg>` pair accurately without quadratic scans.
  const codePairClose = new Map<number, number>()
  const codeStacks = new Map<string, number[]>()
  const dropPairClose = new Map<number, number>()
  const dropStacks = new Map<string, number[]>()
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token.kind === 'open' && !token.selfClosing) {
      if (CODE_TAGS.has(token.name)) {
        let stack = codeStacks.get(token.name)
        if (!stack) {
          stack = []
          codeStacks.set(token.name, stack)
        }
        stack.push(i)
      } else if (
        DROP_CONTENT_TAGS.has(token.name) &&
        !RAW_DROP_TAGS.has(token.name)
      ) {
        let stack = dropStacks.get(token.name)
        if (!stack) {
          stack = []
          dropStacks.set(token.name, stack)
        }
        stack.push(i)
      }
    } else if (token.kind === 'close') {
      if (CODE_TAGS.has(token.name)) {
        const openIndex = codeStacks.get(token.name)?.pop()
        if (openIndex !== undefined) codePairClose.set(openIndex, i)
      } else if (
        DROP_CONTENT_TAGS.has(token.name) &&
        !RAW_DROP_TAGS.has(token.name)
      ) {
        const openIndex = dropStacks.get(token.name)?.pop()
        if (openIndex !== undefined) dropPairClose.set(openIndex, i)
      }
    }
  }

  // Pass 2a: protect HTML code elements and discard active/non-prose bodies.
  const reduced: Token[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token.kind === 'open' && CODE_TAGS.has(token.name)) {
      if (token.selfClosing) continue
      const closeIndex = codePairClose.get(i)
      if (closeIndex !== undefined) {
        let start = i + 1
        let end = closeIndex
        // Standard `<pre><code>...</code></pre>` wraps one code element.
        const firstChild = tokens[start]
        if (
          token.name === 'pre' &&
          end - start >= 2 &&
          firstChild?.kind === 'open' &&
          firstChild.name === 'code' &&
          codePairClose.get(start) === end - 1
        ) {
          start += 1
          end -= 1
        }
        let inner = ''
        for (let k = start; k < end; k++) {
          const child = tokens[k]!
          if (child.kind === 'text' || child.kind === 'code')
            inner += child.value
          else inner += child.raw
        }
        reduced.push({ kind: 'code', value: inner })
        i = closeIndex
        continue
      }
      reduced.push({ kind: 'text', value: token.raw })
      continue
    }
    if (token.kind === 'open' && DROP_CONTENT_TAGS.has(token.name)) {
      if (token.selfClosing) continue
      const closeIndex = RAW_DROP_TAGS.has(token.name)
        ? nextCloseAfter(token.name, i)
        : dropPairClose.get(i)
      if (closeIndex !== undefined) {
        i = closeIndex
        continue
      }
      if (RAW_DROP_TAGS.has(token.name)) {
        break
      }
      if (token.hasAttrs) continue
      reduced.push({ kind: 'text', value: token.raw })
      continue
    }
    reduced.push(token)
  }

  // Pass 2b: pair inline formatting/highlight tags with a stack per tag name.
  const stripped = new Set<number>()
  const openStacks = new Map<string, number[]>()
  for (let i = 0; i < reduced.length; i++) {
    const token = reduced[i]!
    if (token.kind === 'open' && FORMATTING_TAGS.has(token.name)) {
      if (token.selfClosing) {
        stripped.add(i)
        continue
      }
      let stack = openStacks.get(token.name)
      if (!stack) {
        stack = []
        openStacks.set(token.name, stack)
      }
      stack.push(i)
    } else if (token.kind === 'close' && FORMATTING_TAGS.has(token.name)) {
      const stack = openStacks.get(token.name)
      const openIndex = stack?.pop()
      if (openIndex !== undefined) {
        stripped.add(openIndex)
        stripped.add(i)
      }
    }
  }

  // Emit normalized readable text while preserving code spans verbatim.
  let out = ''
  const appendSeparator = () => {
    if (out.length > 0 && !isAsciiSpace(out.charAt(out.length - 1))) {
      out += ' '
    }
  }
  for (let i = 0; i < reduced.length; i++) {
    const token = reduced[i]!
    if (token.kind === 'code') {
      out += token.value
    } else if (token.kind === 'text') {
      const collapsed = collapseAsciiSpaces(token.value)
      if (
        collapsed.startsWith(' ') &&
        out.length > 0 &&
        isAsciiSpace(out.charAt(out.length - 1))
      ) {
        out += collapsed.slice(1)
      } else {
        out += collapsed
      }
    } else if (token.kind === 'br') {
      appendSeparator()
    } else if (token.kind === 'comment' || token.kind === 'wbr') {
      continue
    } else if (token.kind === 'open' && DROP_VOID_TAGS.has(token.name)) {
      if (token.hasAttrs || token.selfClosing) continue
      out += token.raw
    } else if (stripped.has(i)) {
      if (BLOCK_WRAPPER_TAGS.has(token.name)) {
        appendSeparator()
      }
    } else {
      out += token.raw
    }
  }
  return out.trim()
}

/**
 * Normalize HTML `<meta>` / `<title>` display text once at extraction time:
 * decodes HTML5 entities in a single pass, strips transport formatting tags
 * and active HTML outside code spans, and preserves literal code and unpaired
 * tag mentions (such as `Literal <meta> title`).
 */
export function normalizeHtmlMetadataText(raw: string): string {
  const decoded = decodeHtmlEntities(raw)
  if (!decoded.trim()) return ''
  return stripTransportMarkup(splitBacktickSpans(decoded))
}

/**
 * Normalize search-provider discovery titles and snippets (`web_search`) for
 * human-readable display without mutating raw evidence: decodes HTML entities
 * (preserving literal entity/tag code inside backtick spans and `<code>`),
 * unwraps paired emphasis/highlight markup, and removes active HTML tags.
 */
export function normalizeSearchSnippetText(raw: string): string {
  if (!raw.trim()) return ''
  const decodedSegments = splitBacktickSpans(raw).map((segment) =>
    segment.code
      ? { code: true, text: decodeCodeSpanTransportEntities(segment.text) }
      : { code: false, text: decodeHtmlEntities(segment.text) },
  )
  return stripTransportMarkup(decodedSegments)
}
