// SOURCING: CDF 1.3 (C13-11, V14) complete speech projection with pre-strip
// UTF-16 source-to-spoken offset mapping and bounded queued segments.
// Preserves `sourceMarkdown` untouched, describes Mermaid diagrams structurally,
// summarizes or reads code blocks and tables cleanly, and never truncates long
// replies at 4,000 characters.

import { describeMermaidDiagram } from './mermaid-describe'

export type DiagramSpeechPolicy = 'explain' | 'skip'
export type CodeSpeechPolicy = 'summarize' | 'read'

export type SpokenBlockKind =
  | 'prose'
  | 'heading'
  | 'list'
  | 'blockquote'
  | 'table'
  | 'code'
  | 'mermaid'

export interface SpokenProjectionOptions {
  /** Soft upper bound on spoken characters per queued segment (default: 900). */
  maxSegmentChars?: number
  /** Whether Mermaid fences are structurally explained or skipped (default: 'explain'). */
  diagramPolicy?: DiagramSpeechPolicy
  /** Whether non-Mermaid fenced code blocks are summarized or read (default: 'summarize'). */
  codePolicy?: CodeSpeechPolicy
}

export interface SpokenCue {
  segmentIndex: number
  cueIndex: number
  kind: 'sentence' | 'word'
  /** Exact UTF-16 code-unit start offset in `sourceMarkdown`. */
  sourceStart: number
  /** Exact UTF-16 code-unit end offset in `sourceMarkdown`. */
  sourceEnd: number
  /** Exact UTF-16 code-unit start offset in `projection.fullSpokenText`. */
  spokenStart: number
  /** Exact UTF-16 code-unit end offset in `projection.fullSpokenText`. */
  spokenEnd: number
  spokenText: string
  visibleText: string
  blockKind: SpokenBlockKind
}

export interface SpokenSegment {
  segmentIndex: number
  text: string
  spokenStart: number
  spokenEnd: number
  sourceStart: number
  sourceEnd: number
  cues: SpokenCue[]
  wordCues: SpokenCue[]
}

export interface SpokenProjection {
  sourceMarkdown: string
  fullSpokenText: string
  segments: SpokenSegment[]
  cues: SpokenCue[]
  wordCues: SpokenCue[]
  totalSpokenChars: number
}

export const DEFAULT_MAX_SEGMENT_CHARS = 900

interface SourceAtom {
  text: string
  sourceStart: number
  sourceEnd: number
  /** When true, character i inside `text` maps 1:1 to `sourceStart + i`. */
  verbatim: boolean
}

interface RawSentenceUnit {
  spokenText: string
  sourceStart: number
  sourceEnd: number
  blockKind: SpokenBlockKind
  /** Paragraph group id so segment packing prefers paragraph boundaries. */
  paragraphId: number
  words: Array<{
    spokenText: string
    /** Offset relative to this sentence's `spokenText`. */
    relStart: number
    relEnd: number
    sourceStart: number
    sourceEnd: number
  }>
}

interface LineSpan {
  text: string
  start: number
  end: number
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff
}

/** Ensures a UTF-16 split index never cuts through a surrogate pair. */
function safeSplitIndex(str: string, index: number): number {
  if (index <= 0) return 0
  if (index >= str.length) return str.length
  const prev = str.charCodeAt(index - 1)
  const curr = str.charCodeAt(index)
  if (isHighSurrogate(prev) && isLowSurrogate(curr)) {
    return index + 1
  }
  return index
}

function splitLinesWithOffsets(source: string): LineSpan[] {
  const lines: LineSpan[] = []
  let pos = 0
  while (pos <= source.length) {
    const nl = source.indexOf('\n', pos)
    if (nl === -1) {
      const raw = source.slice(pos)
      const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
      lines.push({ text, start: pos, end: pos + text.length })
      break
    }
    const raw = source.slice(pos, nl)
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    lines.push({ text, start: pos, end: pos + text.length })
    pos = nl + 1
  }
  return lines
}

function isHorizontalRule(trimmed: string): boolean {
  return /^([-*_])([ \t]*\1){2,}$/.test(trimmed)
}

function isTableDelimiterLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('-')) return false
  return /^\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?$/.test(
    trimmed,
  )
}

function isLinkRefDefinition(line: string): boolean {
  return /^[ ]{0,3}\[[^\]]+\]:[ \t]*\S+/.test(line)
}

/**
 * Finds the matching closing delimiter for `openLen` backticks, or a balanced
 * `)` for a markdown link destination.
 */
function findClosingParen(str: string, from: number): number {
  let depth = 0
  for (let i = from; i < str.length; i++) {
    const ch = str[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '\n') return -1
    if (ch === '(') depth++
    else if (ch === ')') {
      if (depth === 0) return i
      depth--
    }
  }
  return -1
}

function findMatchingBracket(str: string, openIdx: number): number {
  let depth = 0
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '\n') return -1
    if (ch === '[') depth++
    else if (ch === ']') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/**
 * Projects an inline Markdown slice `[start, end)` of `source` into spoken
 * atoms BEFORE stripping Markdown syntax, retaining exact UTF-16 source
 * offsets for every character/token.
 */
function projectInline(
  source: string,
  start: number,
  end: number,
  out: SourceAtom[],
): void {
  let i = start
  let plainStart = -1

  const flushPlain = (until: number) => {
    if (plainStart !== -1 && until > plainStart) {
      out.push({
        text: source.slice(plainStart, until),
        sourceStart: plainStart,
        sourceEnd: until,
        verbatim: true,
      })
    }
    plainStart = -1
  }

  while (i < end) {
    const ch = source[i]

    // HTML comment <!-- ... -->
    if (ch === '<' && source.startsWith('<!--', i)) {
      const close = source.indexOf('-->', i + 4)
      if (close !== -1 && close + 3 <= end) {
        flushPlain(i)
        out.push({
          text: ' ',
          sourceStart: i,
          sourceEnd: close + 3,
          verbatim: false,
        })
        i = close + 3
        continue
      }
    }

    // Inline HTML tag <tag ...> or </tag>
    if (ch === '<') {
      const slice = source.slice(i, end)
      const tagMatch = /^<\/?[a-zA-Z][^>\n]*>/.exec(slice)
      if (tagMatch) {
        flushPlain(i)
        out.push({
          text: ' ',
          sourceStart: i,
          sourceEnd: i + tagMatch[0].length,
          verbatim: false,
        })
        i += tagMatch[0].length
        continue
      }
    }

    // Inline code `...`
    if (ch === '`') {
      let tickEnd = i + 1
      while (tickEnd < end && source[tickEnd] === '`') tickEnd++
      const ticks = source.slice(i, tickEnd)
      const close = source.indexOf(ticks, tickEnd)
      if (close !== -1 && close + ticks.length <= end) {
        const inner = source.slice(tickEnd, close)
        if (!inner.includes('\n')) {
          flushPlain(i)
          if (close > tickEnd) {
            out.push({
              text: inner,
              sourceStart: tickEnd,
              sourceEnd: close,
              verbatim: true,
            })
          }
          i = close + ticks.length
          continue
        }
      }
    }

    // Image ![alt](url)
    if (ch === '!' && i + 1 < end && source[i + 1] === '[') {
      const closeBracket = findMatchingBracket(source.slice(0, end), i + 1)
      if (
        closeBracket !== -1 &&
        closeBracket + 1 < end &&
        source[closeBracket + 1] === '('
      ) {
        const closeParen = findClosingParen(
          source.slice(0, end),
          closeBracket + 2,
        )
        if (closeParen !== -1) {
          flushPlain(i)
          if (closeBracket > i + 2) {
            projectInline(source, i + 2, closeBracket, out)
          }
          i = closeParen + 1
          continue
        }
      }
    }

    // Footnote citation marker [^1]
    if (ch === '[' && i + 1 < end && source[i + 1] === '^') {
      const closeBracket = source.indexOf(']', i + 2)
      if (closeBracket !== -1 && closeBracket < end) {
        const inner = source.slice(i + 2, closeBracket)
        if (inner.length > 0 && !/\s/.test(inner)) {
          flushPlain(i)
          i = closeBracket + 1
          continue
        }
      }
    }

    // Link [label](url) or reference link [label][ref]
    if (ch === '[') {
      const closeBracket = findMatchingBracket(source.slice(0, end), i)
      if (closeBracket !== -1 && closeBracket > i + 1) {
        // Inline link [label](url)
        if (closeBracket + 1 < end && source[closeBracket + 1] === '(') {
          const closeParen = findClosingParen(
            source.slice(0, end),
            closeBracket + 2,
          )
          if (closeParen !== -1) {
            flushPlain(i)
            projectInline(source, i + 1, closeBracket, out)
            i = closeParen + 1
            continue
          }
        }
        // Reference link [label][ref]
        if (closeBracket + 1 < end && source[closeBracket + 1] === '[') {
          const closeRef = source.indexOf(']', closeBracket + 2)
          if (closeRef !== -1 && closeRef < end && !source.slice(closeBracket + 2, closeRef).includes('\n')) {
            flushPlain(i)
            projectInline(source, i + 1, closeBracket, out)
            i = closeRef + 1
            continue
          }
        }
      }
    }

    // Bare URL https://... or http://...
    if (
      (ch === 'h' || ch === 'H') &&
      (source.startsWith('https://', i) || source.startsWith('http://', i))
    ) {
      const slice = source.slice(i, end)
      const urlMatch = /^https?:\/\/[^\s)>\]]*[^\s)>\].,;:!?'"]/.exec(slice)
      if (urlMatch) {
        flushPlain(i)
        out.push({
          text: 'a link',
          sourceStart: i,
          sourceEnd: i + urlMatch[0].length,
          verbatim: false,
        })
        i += urlMatch[0].length
        continue
      }
    }

    // Double emphasis **...** or __...__ or ~~...~~
    if (
      (ch === '*' && source[i + 1] === '*') ||
      (ch === '_' && source[i + 1] === '_') ||
      (ch === '~' && source[i + 1] === '~')
    ) {
      const delim = source.slice(i, i + 2)
      const prevChar = i > start ? source[i - 1] ?? '' : ''
      const nextChar = i + 2 < end ? source[i + 2] ?? '' : ''
      // Don't strip double underscore inside snake_case_identifiers
      const blockedByWord =
        ch === '_' && /\w/.test(prevChar)
      if (!blockedByWord && nextChar && !/\s/.test(nextChar)) {
        const close = source.indexOf(delim, i + 2)
        if (
          close !== -1 &&
          close + 2 <= end &&
          close > i + 2 &&
          !/\s/.test(source[close - 1] ?? '')
        ) {
          flushPlain(i)
          projectInline(source, i + 2, close, out)
          i = close + 2
          continue
        }
      }
    }

    // Single emphasis *...* or _..._ (preserving snake_case and 2 * 3 * 4)
    if (ch === '*' || ch === '_') {
      const prevChar = i > start ? source[i - 1] ?? '' : ''
      const nextChar = i + 1 < end ? source[i + 1] ?? '' : ''
      const wordBefore = /\w/.test(prevChar)
      if (!wordBefore && nextChar && !/\s/.test(nextChar) && nextChar !== ch) {
        let close = source.indexOf(ch, i + 1)
        while (close !== -1 && close < end) {
          const beforeClose = source[close - 1] ?? ''
          const afterClose = close + 1 < end ? source[close + 1] ?? '' : ''
          if (!/\s/.test(beforeClose) && !/\w/.test(afterClose)) {
            break
          }
          close = source.indexOf(ch, close + 1)
        }
        if (close !== -1 && close < end && close > i + 1) {
          flushPlain(i)
          projectInline(source, i + 1, close, out)
          i = close + 1
          continue
        }
      }
    }

    // Regular character (keep surrogate pairs together)
    if (plainStart === -1) plainStart = i
    if (
      i + 1 < end &&
      isHighSurrogate(source.charCodeAt(i)) &&
      isLowSurrogate(source.charCodeAt(i + 1))
    ) {
      i += 2
    } else {
      i += 1
    }
  }

  flushPlain(end)
}

interface NormalizedSpokenBuffer {
  text: string
  /** For each UTF-16 index `k` in `text`, exact `[sourceStart, sourceEnd)` in `sourceMarkdown`. */
  charStarts: number[]
  charEnds: number[]
}

/**
 * Collapses whitespace in projected atoms into a clean spoken string while
 * preserving exact per-character UTF-16 source spans.
 */
function normalizeAtoms(
  atoms: SourceAtom[],
  ensurePeriod: boolean,
): NormalizedSpokenBuffer | null {
  let text = ''
  const charStarts: number[] = []
  const charEnds: number[] = []
  let pendingSpaceStart = -1
  let pendingSpaceEnd = -1

  const appendChar = (ch: string, sStart: number, sEnd: number) => {
    text += ch
    charStarts.push(sStart)
    charEnds.push(sEnd)
  }

  for (const atom of atoms) {
    let idx = 0
    while (idx < atom.text.length) {
      const code = atom.text.charCodeAt(idx)
      const isPair =
        idx + 1 < atom.text.length &&
        isHighSurrogate(code) &&
        isLowSurrogate(atom.text.charCodeAt(idx + 1))
      const step = isPair ? 2 : 1
      const token = atom.text.slice(idx, idx + step)
      const cStart = atom.verbatim ? atom.sourceStart + idx : atom.sourceStart
      const cEnd = atom.verbatim
        ? atom.sourceStart + idx + step
        : atom.sourceEnd

      if (/^\s$/.test(token)) {
        if (text.length > 0) {
          if (pendingSpaceStart === -1) pendingSpaceStart = cStart
          pendingSpaceEnd = cEnd
        }
      } else {
        if (pendingSpaceStart !== -1) {
          // Do not insert space before closing punctuation like `.`, `,`, `;`, `:`, `!`, `?`
          if (!/^[.,;:!?]$/.test(token)) {
            appendChar(' ', pendingSpaceStart, pendingSpaceEnd)
          }
          pendingSpaceStart = -1
          pendingSpaceEnd = -1
        }
        for (let k = 0; k < step; k++) {
          appendChar(token[k] ?? '', cStart, cEnd)
        }
      }
      idx += step
    }
  }

  // Strip leading/trailing whitespace if any remained
  let trimStart = 0
  while (trimStart < text.length && /\s/.test(text[trimStart] ?? '')) {
    trimStart++
  }
  let trimEnd = text.length
  while (trimEnd > trimStart && /\s/.test(text[trimEnd - 1] ?? '')) {
    trimEnd--
  }
  if (trimEnd <= trimStart) return null

  const trimmedText = text.slice(trimStart, trimEnd)
  const trimmedStarts = charStarts.slice(trimStart, trimEnd)
  const trimmedEnds = charEnds.slice(trimStart, trimEnd)

  if (ensurePeriod && !/[.!?:;,]$/.test(trimmedText)) {
    const lastStart = trimmedStarts[trimmedStarts.length - 1] ?? 0
    const lastEnd = trimmedEnds[trimmedEnds.length - 1] ?? lastStart
    return {
      text: `${trimmedText}.`,
      charStarts: [...trimmedStarts, lastStart],
      charEnds: [...trimmedEnds, lastEnd],
    }
  }

  return {
    text: trimmedText,
    charStarts: trimmedStarts,
    charEnds: trimmedEnds,
  }
}

/**
 * Extracts per-word spans inside a sentence buffer with exact source offsets.
 */
function extractWordsFromBuffer(
  buffer: NormalizedSpokenBuffer,
  sliceStart: number,
  sliceEnd: number,
): RawSentenceUnit['words'] {
  const words: RawSentenceUnit['words'] = []
  const sentenceText = buffer.text.slice(sliceStart, sliceEnd)
  const wordRe = /\S+/g
  for (let m = wordRe.exec(sentenceText); m !== null; m = wordRe.exec(sentenceText)) {
    const relStart = m.index
    const relEnd = m.index + m[0].length
    const absStart = sliceStart + relStart
    const absEnd = sliceStart + relEnd
    let srcStart = Number.POSITIVE_INFINITY
    let srcEnd = 0
    for (let k = absStart; k < absEnd; k++) {
      const cs = buffer.charStarts[k]
      const ce = buffer.charEnds[k]
      if (cs !== undefined && cs < srcStart) srcStart = cs
      if (ce !== undefined && ce > srcEnd) srcEnd = ce
    }
    if (!Number.isFinite(srcStart)) {
      srcStart = 0
      srcEnd = 0
    }
    words.push({
      spokenText: m[0],
      relStart,
      relEnd,
      sourceStart: srcStart,
      sourceEnd: Math.max(srcStart, srcEnd),
    })
  }
  return words
}

/**
 * Splits a normalized block buffer into sentence units, preserving exact
 * UTF-16 source start/end offsets for every sentence and word.
 */
function splitBufferIntoSentences(
  buffer: NormalizedSpokenBuffer,
  blockKind: SpokenBlockKind,
  paragraphId: number,
  keepWholeBlock: boolean,
): RawSentenceUnit[] {
  const units: RawSentenceUnit[] = []
  const text = buffer.text

  const pushSlice = (start: number, end: number) => {
    let s = start
    let e = end
    while (s < e && /\s/.test(text[s] ?? '')) s++
    while (e > s && /\s/.test(text[e - 1] ?? '')) e--
    if (e <= s) return
    let srcStart = Number.POSITIVE_INFINITY
    let srcEnd = 0
    for (let k = s; k < e; k++) {
      const cs = buffer.charStarts[k]
      const ce = buffer.charEnds[k]
      if (cs !== undefined && cs < srcStart) srcStart = cs
      if (ce !== undefined && ce > srcEnd) srcEnd = ce
    }
    if (!Number.isFinite(srcStart)) {
      srcStart = 0
      srcEnd = 0
    }
    units.push({
      spokenText: text.slice(s, e),
      sourceStart: srcStart,
      sourceEnd: Math.max(srcStart, srcEnd),
      blockKind,
      paragraphId,
      words: extractWordsFromBuffer(buffer, s, e),
    })
  }

  if (keepWholeBlock) {
    pushSlice(0, text.length)
    return units
  }

  const boundaryRe = /([.!?]["')\]]?)(?=\s+|$)/g
  let cursor = 0
  for (let m = boundaryRe.exec(text); m !== null; m = boundaryRe.exec(text)) {
    const end = m.index + m[0].length
    pushSlice(cursor, end)
    cursor = end
    while (cursor < text.length && /\s/.test(text[cursor] ?? '')) cursor++
    boundaryRe.lastIndex = cursor
  }
  if (cursor < text.length) {
    pushSlice(cursor, text.length)
  }
  return units
}

function summarizeCodeFence(lang: string, codeBody: string): string {
  const nonEmptyLines = codeBody
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
  const lineCount = nonEmptyLines.length
  if (lineCount === 0) return 'A block of code.'
  const cleanLang = lang.trim().split(/\s+/)[0] ?? ''
  const lineWord = lineCount === 1 ? 'line' : 'lines'
  return cleanLang
    ? `A ${cleanLang} code block with ${lineCount} ${lineWord}.`
    : `A code block with ${lineCount} ${lineWord}.`
}

function projectTableRow(
  source: string,
  line: LineSpan,
): NormalizedSpokenBuffer | null {
  const raw = line.text
  const cells: Array<{ start: number; end: number }> = []
  let i = 0
  // Skip leading whitespace and optional leading pipe
  while (i < raw.length && /[ \t]/.test(raw[i] ?? '')) i++
  if (raw[i] === '|') i++

  let cellStart = i
  while (i < raw.length) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      i += 2
      continue
    }
    if (raw[i] === '|') {
      cells.push({ start: line.start + cellStart, end: line.start + i })
      i++
      cellStart = i
      continue
    }
    i++
  }
  // Trailing segment after last pipe (only if non-empty)
  if (raw.slice(cellStart).trim().length > 0) {
    cells.push({ start: line.start + cellStart, end: line.end })
  }

  const atoms: SourceAtom[] = []
  let emittedCells = 0
  for (const cell of cells) {
    let cs = cell.start
    let ce = cell.end
    while (cs < ce && /[ \t]/.test(source[cs] ?? '')) cs++
    while (ce > cs && /[ \t]/.test(source[ce - 1] ?? '')) ce--
    if (ce <= cs) continue
    if (emittedCells > 0) {
      atoms.push({
        text: ', ',
        sourceStart: cs,
        sourceEnd: cs,
        verbatim: false,
      })
    }
    projectInline(source, cs, ce, atoms)
    emittedCells++
  }
  if (emittedCells === 0) return null
  return normalizeAtoms(atoms, true)
}

/**
 * Splits a single oversized sentence (> maxSegmentChars) on whitespace
 * boundaries without cutting through UTF-16 surrogate pairs.
 */
function splitOversizedUnit(
  unit: RawSentenceUnit,
  maxChars: number,
): RawSentenceUnit[] {
  if (unit.spokenText.length <= maxChars) return [unit]

  const parts: RawSentenceUnit[] = []
  let cursor = 0
  while (cursor < unit.spokenText.length) {
    let end = Math.min(cursor + maxChars, unit.spokenText.length)
    end = safeSplitIndex(unit.spokenText, end)
    if (end < unit.spokenText.length) {
      const spaceIdx = unit.spokenText.lastIndexOf(' ', end)
      if (spaceIdx > cursor + Math.floor(maxChars * 0.4)) {
        end = spaceIdx
      }
    }
    const pieceText = unit.spokenText.slice(cursor, end).trim()
    if (pieceText) {
      const pieceWords = unit.words
        .filter((w) => w.relStart >= cursor && w.relEnd <= end)
        .map((w) => ({
          ...w,
          relStart: Math.max(0, w.relStart - cursor),
          relEnd: Math.max(0, w.relEnd - cursor),
        }))
      const srcStart = pieceWords[0]?.sourceStart ?? unit.sourceStart
      const srcEnd =
        pieceWords[pieceWords.length - 1]?.sourceEnd ?? unit.sourceEnd
      parts.push({
        spokenText: pieceText,
        sourceStart: srcStart,
        sourceEnd: Math.max(srcStart, srcEnd),
        blockKind: unit.blockKind,
        paragraphId: unit.paragraphId,
        words: pieceWords,
      })
    }
    cursor = end
    while (cursor < unit.spokenText.length && /\s/.test(unit.spokenText[cursor] ?? '')) {
      cursor++
    }
  }
  return parts
}

/**
 * Projects a complete Markdown reply into bounded queued speech segments with
 * exact pre-strip UTF-16 visible-to-spoken offset cues. Never truncates long
 * replies.
 */
export function buildSpokenProjection(
  sourceMarkdown: string,
  options: SpokenProjectionOptions = {},
): SpokenProjection {
  const maxSegmentChars = Math.max(
    64,
    options.maxSegmentChars ?? DEFAULT_MAX_SEGMENT_CHARS,
  )
  const diagramPolicy = options.diagramPolicy ?? 'explain'
  const codePolicy = options.codePolicy ?? 'summarize'

  if (!sourceMarkdown || !sourceMarkdown.trim()) {
    return {
      sourceMarkdown,
      fullSpokenText: '',
      segments: [],
      cues: [],
      wordCues: [],
      totalSpokenChars: 0,
    }
  }

  const lines = splitLinesWithOffsets(sourceMarkdown)
  const rawUnits: RawSentenceUnit[] = []
  let paragraphId = 0

  let idx = 0
  while (idx < lines.length) {
    const line = lines[idx]
    if (!line) break
    const trimmed = line.text.trim()

    // Blank line
    if (!trimmed) {
      idx++
      continue
    }

    // Horizontal rule
    if (isHorizontalRule(trimmed)) {
      idx++
      continue
    }

    // Link reference definition `[id]: https://...`
    if (isLinkRefDefinition(line.text)) {
      idx++
      continue
    }

    // Full-line HTML comment block `<!-- ... -->`
    if (trimmed.startsWith('<!--')) {
      let endIdx = idx
      while (endIdx < lines.length && !(lines[endIdx]?.text.includes('-->'))) {
        endIdx++
      }
      idx = endIdx + 1
      continue
    }

    // Fenced code block (``` or ~~~)
    const fenceOpen = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line.text)
    if (fenceOpen?.[1]) {
      const marker = fenceOpen[1]
      const fenceChar = marker[0] ?? '`'
      const fenceLen = marker.length
      const info = (fenceOpen[2] ?? '').trim()
      if (!(fenceChar === '`' && info.includes('`'))) {
        const blockStart = line.start
        const closeRe =
          fenceChar === '`'
            ? new RegExp(`^[ ]{0,3}\`{${fenceLen},}[ \\t]*$`)
            : new RegExp(`^[ ]{0,3}~{${fenceLen},}[ \\t]*$`)

        const bodyLines: LineSpan[] = []
        let endIdx = idx + 1
        while (endIdx < lines.length) {
          const candidate = lines[endIdx]
          if (!candidate) break
          if (closeRe.test(candidate.text)) {
            break
          }
          bodyLines.push(candidate)
          endIdx++
        }
        const closingLine = endIdx < lines.length ? lines[endIdx] : lines[lines.length - 1]
        const blockEnd = closingLine ? closingLine.end : sourceMarkdown.length
        const codeBody = bodyLines.map((l) => l.text).join('\n')
        const lang = info.split(/\s+/)[0]?.toLowerCase() ?? ''

        paragraphId++
        if (lang === 'mermaid') {
          if (diagramPolicy !== 'skip') {
            const described = describeMermaidDiagram(codeBody)
            const spoken = described.spokenText.trim()
            if (spoken) {
              const buffer = normalizeAtoms(
                [
                  {
                    text: spoken,
                    sourceStart: blockStart,
                    sourceEnd: blockEnd,
                    verbatim: false,
                  },
                ],
                true,
              )
              if (buffer) {
                rawUnits.push(
                  ...splitBufferIntoSentences(
                    buffer,
                    'mermaid',
                    paragraphId,
                    true,
                  ),
                )
              }
            }
          }
        } else if (codePolicy === 'read') {
          for (const codeLine of bodyLines) {
            if (!codeLine.text.trim()) continue
            const buffer = normalizeAtoms(
              [
                {
                  text: codeLine.text,
                  sourceStart: codeLine.start,
                  sourceEnd: codeLine.end,
                  verbatim: true,
                },
              ],
              false,
            )
            if (buffer) {
              rawUnits.push(
                ...splitBufferIntoSentences(buffer, 'code', paragraphId, true),
              )
            }
          }
        } else {
          const summary = summarizeCodeFence(lang, codeBody)
          const buffer = normalizeAtoms(
            [
              {
                text: summary,
                sourceStart: blockStart,
                sourceEnd: blockEnd,
                verbatim: false,
              },
            ],
            true,
          )
          if (buffer) {
            rawUnits.push(
              ...splitBufferIntoSentences(buffer, 'code', paragraphId, true),
            )
          }
        }

        idx = endIdx < lines.length ? endIdx + 1 : lines.length
        continue
      }
    }

    // Markdown table (header row + delimiter row + optional body rows)
    const nextLine = lines[idx + 1]
    if (
      line.text.includes('|') &&
      nextLine &&
      isTableDelimiterLine(nextLine.text)
    ) {
      paragraphId++
      const headerBuffer = projectTableRow(sourceMarkdown, line)
      if (headerBuffer) {
        rawUnits.push(
          ...splitBufferIntoSentences(headerBuffer, 'table', paragraphId, true),
        )
      }
      idx += 2
      while (idx < lines.length) {
        const rowLine = lines[idx]
        if (!rowLine || !rowLine.text.trim() || !rowLine.text.includes('|')) {
          break
        }
        if (isTableDelimiterLine(rowLine.text)) {
          idx++
          continue
        }
        const rowBuffer = projectTableRow(sourceMarkdown, rowLine)
        if (rowBuffer) {
          rawUnits.push(
            ...splitBufferIntoSentences(rowBuffer, 'table', paragraphId, true),
          )
        }
        idx++
      }
      continue
    }

    // ATX Heading `# ...`
    const headingMatch = /^([ \t]{0,3}#{1,6}[ \t]+)(.*?)(?:[ \t]+#+[ \t]*)?$/.exec(
      line.text,
    )
    if (headingMatch?.[1] !== undefined) {
      paragraphId++
      const contentStart = line.start + headingMatch[1].length
      const contentEnd = contentStart + (headingMatch[2]?.length ?? 0)
      const atoms: SourceAtom[] = []
      projectInline(sourceMarkdown, contentStart, contentEnd, atoms)
      const buffer = normalizeAtoms(atoms, true)
      if (buffer) {
        rawUnits.push(
          ...splitBufferIntoSentences(buffer, 'heading', paragraphId, false),
        )
      }
      idx++
      continue
    }

    // Blockquote `> ...`
    const quoteMatch = /^([ \t]*>[ \t]?)/.exec(line.text)
    if (quoteMatch) {
      paragraphId++
      const atoms: SourceAtom[] = []
      let firstQuote = true
      while (idx < lines.length) {
        const qLine = lines[idx]
        if (!qLine) break
        const qm = /^([ \t]*>[ \t]?)/.exec(qLine.text)
        if (!qm) break
        const qStart = qLine.start + qm[0].length
        const qEnd = qLine.end
        if (qEnd > qStart) {
          if (!firstQuote) {
            atoms.push({
              text: ' ',
              sourceStart: qStart,
              sourceEnd: qStart,
              verbatim: false,
            })
          }
          projectInline(sourceMarkdown, qStart, qEnd, atoms)
          firstQuote = false
        }
        idx++
      }
      const buffer = normalizeAtoms(atoms, false)
      if (buffer) {
        rawUnits.push(
          ...splitBufferIntoSentences(buffer, 'blockquote', paragraphId, false),
        )
      }
      continue
    }

    // List item (`- `, `* `, `+ `, `1. `, `- [x] `)
    const listMatch =
      /^([ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/.exec(line.text)
    if (listMatch) {
      paragraphId++
      const itemStart = line.start + listMatch[0].length
      const atoms: SourceAtom[] = []
      projectInline(sourceMarkdown, itemStart, line.end, atoms)
      idx++
      // Include indented continuation lines of the same list item
      while (idx < lines.length) {
        const cont = lines[idx]
        if (!cont) break
        const contTrim = cont.text.trim()
        if (
          !contTrim ||
          /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+/.test(cont.text) ||
          /^[ ]{0,3}(`{3,}|~{3,})/.test(cont.text) ||
          /^[ \t]{0,3}#{1,6}[ \t]+/.test(cont.text)
        ) {
          break
        }
        if (/^[ \t]{2,}/.test(cont.text)) {
          const leadSpaces = cont.text.length - cont.text.trimStart().length
          atoms.push({
            text: ' ',
            sourceStart: cont.start + leadSpaces,
            sourceEnd: cont.start + leadSpaces,
            verbatim: false,
          })
          projectInline(
            sourceMarkdown,
            cont.start + leadSpaces,
            cont.end,
            atoms,
          )
          idx++
        } else {
          break
        }
      }
      const buffer = normalizeAtoms(atoms, true)
      if (buffer) {
        rawUnits.push(
          ...splitBufferIntoSentences(buffer, 'list', paragraphId, false),
        )
      }
      continue
    }

    // Prose paragraph (accumulate contiguous regular lines)
    paragraphId++
    const atoms: SourceAtom[] = []
    let firstLine = true
    while (idx < lines.length) {
      const pLine = lines[idx]
      if (!pLine) break
      const pTrim = pLine.text.trim()
      if (
        !pTrim ||
        isHorizontalRule(pTrim) ||
        isLinkRefDefinition(pLine.text) ||
        pTrim.startsWith('<!--') ||
        /^[ ]{0,3}(`{3,}|~{3,})/.test(pLine.text) ||
        /^[ \t]{0,3}#{1,6}[ \t]+/.test(pLine.text) ||
        /^[ \t]*>[ \t]?/.test(pLine.text) ||
        /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+/.test(pLine.text) ||
        (pLine.text.includes('|') &&
          lines[idx + 1] !== undefined &&
          isTableDelimiterLine(lines[idx + 1]?.text ?? ''))
      ) {
        break
      }
      if (!firstLine) {
        atoms.push({
          text: ' ',
          sourceStart: pLine.start,
          sourceEnd: pLine.start,
          verbatim: false,
        })
      }
      projectInline(sourceMarkdown, pLine.start, pLine.end, atoms)
      firstLine = false
      idx++
    }
    const buffer = normalizeAtoms(atoms, false)
    if (buffer) {
      rawUnits.push(
        ...splitBufferIntoSentences(buffer, 'prose', paragraphId, false),
      )
    }
  }

  // Expand any oversized individual unit so no segment exceeds `maxSegmentChars`
  const boundedUnits: RawSentenceUnit[] = []
  for (const unit of rawUnits) {
    boundedUnits.push(...splitOversizedUnit(unit, maxSegmentChars))
  }

  if (boundedUnits.length === 0) {
    return {
      sourceMarkdown,
      fullSpokenText: '',
      segments: [],
      cues: [],
      wordCues: [],
      totalSpokenChars: 0,
    }
  }

  // Pack units into bounded segments, preferring paragraph boundaries when possible.
  const groupedUnits: RawSentenceUnit[][] = []
  let currentGroup: RawSentenceUnit[] = []
  let currentLen = 0

  for (const unit of boundedUnits) {
    const prevUnit = currentGroup[currentGroup.length - 1]
    const joiner = prevUnit
      ? prevUnit.paragraphId === unit.paragraphId
        ? ' '
        : '\n'
      : ''
    const nextLen = currentLen + joiner.length + unit.spokenText.length

    if (currentGroup.length > 0 && nextLen > maxSegmentChars) {
      groupedUnits.push(currentGroup)
      currentGroup = [unit]
      currentLen = unit.spokenText.length
    } else {
      currentGroup.push(unit)
      currentLen = nextLen
    }
  }
  if (currentGroup.length > 0) {
    groupedUnits.push(currentGroup)
  }

  // Materialize segments and global cues with exact spokenStart/spokenEnd offsets.
  const segments: SpokenSegment[] = []
  const allCues: SpokenCue[] = []
  const allWordCues: SpokenCue[] = []
  let fullSpokenText = ''
  let globalCueIndex = 0
  let globalWordCueIndex = 0

  for (let segIdx = 0; segIdx < groupedUnits.length; segIdx++) {
    const units = groupedUnits[segIdx] ?? []
    if (segIdx > 0) {
      fullSpokenText += '\n'
    }
    const segSpokenStart = fullSpokenText.length
    let segText = ''
    const segCues: SpokenCue[] = []
    const segWordCues: SpokenCue[] = []

    for (let uIdx = 0; uIdx < units.length; uIdx++) {
      const unit = units[uIdx]
      if (!unit) continue
      const prevUnit = uIdx > 0 ? units[uIdx - 1] : undefined
      if (prevUnit) {
        segText += prevUnit.paragraphId === unit.paragraphId ? ' ' : '\n'
      }
      const cueSpokenStart = segSpokenStart + segText.length
      segText += unit.spokenText
      const cueSpokenEnd = segSpokenStart + segText.length

      const visibleText = sourceMarkdown.slice(unit.sourceStart, unit.sourceEnd)
      const sentenceCue: SpokenCue = {
        segmentIndex: segIdx,
        cueIndex: globalCueIndex++,
        kind: 'sentence',
        sourceStart: unit.sourceStart,
        sourceEnd: unit.sourceEnd,
        spokenStart: cueSpokenStart,
        spokenEnd: cueSpokenEnd,
        spokenText: unit.spokenText,
        visibleText,
        blockKind: unit.blockKind,
      }
      segCues.push(sentenceCue)
      allCues.push(sentenceCue)

      for (const word of unit.words) {
        const wordSpokenStart = cueSpokenStart + word.relStart
        const wordSpokenEnd = cueSpokenStart + word.relEnd
        const wordCue: SpokenCue = {
          segmentIndex: segIdx,
          cueIndex: globalWordCueIndex++,
          kind: 'word',
          sourceStart: word.sourceStart,
          sourceEnd: word.sourceEnd,
          spokenStart: wordSpokenStart,
          spokenEnd: wordSpokenEnd,
          spokenText: word.spokenText,
          visibleText: sourceMarkdown.slice(word.sourceStart, word.sourceEnd),
          blockKind: unit.blockKind,
        }
        segWordCues.push(wordCue)
        allWordCues.push(wordCue)
      }
    }

    fullSpokenText += segText
    const segSpokenEnd = fullSpokenText.length
    const segSourceStart = segCues[0]?.sourceStart ?? 0
    const segSourceEnd = segCues[segCues.length - 1]?.sourceEnd ?? segSourceStart

    segments.push({
      segmentIndex: segIdx,
      text: segText,
      spokenStart: segSpokenStart,
      spokenEnd: segSpokenEnd,
      sourceStart: segSourceStart,
      sourceEnd: segSourceEnd,
      cues: segCues,
      wordCues: segWordCues,
    })
  }

  return {
    sourceMarkdown,
    fullSpokenText,
    segments,
    cues: allCues,
    wordCues: allWordCues,
    totalSpokenChars: fullSpokenText.length,
  }
}
