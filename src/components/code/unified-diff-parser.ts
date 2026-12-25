// SOURCING: diff (jsdiff, installed — LEDGER.md B10) for immutable before/after
// snapshot diffing, plus a deterministic unified-diff parser preserving Unicode,
// CRLF markers, and missing trailing newlines (CODE-05, CODE-06, AC-07, AC-08).
import { structuredPatch } from 'diff'

export type DiffLineKind = 'context' | 'add' | 'delete'

export interface ParsedDiffLine {
  readonly kind: DiffLineKind
  readonly oldLineNumber: number | null
  readonly newLineNumber: number | null
  readonly content: string
  readonly noNewline?: boolean
}

export interface ParsedDiffHunk {
  readonly header: string
  readonly oldStart: number
  readonly oldCount: number
  readonly newStart: number
  readonly newCount: number
  readonly lines: readonly ParsedDiffLine[]
}

export interface SplitDiffRow {
  readonly left: ParsedDiffLine | null
  readonly right: ParsedDiffLine | null
}

export interface ParsedDiffFile {
  readonly key: string
  readonly path: string
  readonly oldPath?: string
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed'
  readonly binary: boolean
  readonly additions: number
  readonly deletions: number
  readonly hunks: readonly ParsedDiffHunk[]
  readonly rawPatch: string
}

/** The lines a hunk changes, from its first to its last: what it added, or what
 *  it removed when it added nothing. */
export function changedRange(hunk: ParsedDiffHunk): {
  readonly side: 'additions' | 'deletions'
  readonly startLine: number
  readonly endLine: number
  readonly excerpt: string
} | null {
  const adds = hunk.lines.some((line) => line.kind === 'add')
  const kind = adds ? 'add' : 'delete'
  const number = (line: ParsedDiffLine | undefined) =>
    (adds ? line?.newLineNumber : line?.oldLineNumber) ?? null
  // One side of the diff, so the excerpt reads as that version of the file.
  const lines = hunk.lines.filter(
    (line) => line.kind === kind || line.kind === 'context',
  )
  const first = lines.findIndex((line) => line.kind === kind)
  const last = lines.findLastIndex((line) => line.kind === kind)
  const startLine = number(lines[first])
  const endLine = number(lines[last])
  if (startLine === null || endLine === null) return null
  return {
    side: adds ? 'additions' : 'deletions',
    startLine,
    endLine,
    excerpt: lines
      .slice(first, last + 1)
      .map((line) => line.content)
      .join('\n'),
  }
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

/** Parses a standard Git unified diff into structured per-file hunks and line stats. */
export function parseUnifiedDiff(
  text: string,
  fallbackPath?: string,
): ParsedDiffFile[] {
  if (!text.trim()) return []
  const rawLines = text.split('\n')
  const fileBlocks: string[][] = []
  let current: string[] | null = null

  for (const line of rawLines) {
    if (line.startsWith('diff --git ')) {
      if (current) fileBlocks.push(current)
      current = [line]
    } else if (current) {
      current.push(line)
    } else if (line.startsWith('--- ') || line.startsWith('@@ ')) {
      current = [line]
    }
  }
  if (current) fileBlocks.push(current)

  return fileBlocks
    .map((block, index) => parseFileBlock(block, fallbackPath, index))
    .filter((file): file is ParsedDiffFile => file !== null)
}

const UTF8_DECODER = new TextDecoder('utf-8')
const UTF8_ENCODER = new TextEncoder()

export function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) {
    return trimmed
  }
  const inner = trimmed.slice(1, -1)
  const bytes: number[] = []
  let idx = 0
  while (idx < inner.length) {
    const ch = inner[idx]!
    if (ch !== '\\' || idx + 1 >= inner.length) {
      for (const b of UTF8_ENCODER.encode(ch)) bytes.push(b)
      idx += 1
      continue
    }
    const next = inner[idx + 1]!
    if (next >= '0' && next <= '7') {
      let val = next.charCodeAt(0) - 48
      let consumed = 2
      for (let offset = 2; offset <= 3; offset += 1) {
        const digit = inner[idx + offset]
        if (digit !== undefined && digit >= '0' && digit <= '7') {
          val = (val << 3) | (digit.charCodeAt(0) - 48)
          consumed += 1
        } else {
          break
        }
      }
      bytes.push(val & 0xff)
      idx += consumed
    } else {
      switch (next) {
        case 'a':
          bytes.push(0x07)
          break
        case 'b':
          bytes.push(0x08)
          break
        case 't':
          bytes.push(0x09)
          break
        case 'n':
          bytes.push(0x0a)
          break
        case 'v':
          bytes.push(0x0b)
          break
        case 'f':
          bytes.push(0x0c)
          break
        case 'r':
          bytes.push(0x0d)
          break
        case '\\':
          bytes.push(0x5c)
          break
        case '"':
          bytes.push(0x22)
          break
        default:
          for (const b of UTF8_ENCODER.encode(next)) bytes.push(b)
          break
      }
      idx += 2
    }
  }
  return UTF8_DECODER.decode(new Uint8Array(bytes))
}

function stripDiffPrefix(raw: string): string {
  const unquoted = unquoteGitPath(raw)
  if (unquoted === '/dev/null') return '/dev/null'
  if (unquoted.startsWith('a/') || unquoted.startsWith('b/')) {
    return unquoted.slice(2)
  }
  return unquoted
}

function parseFileBlock(
  lines: readonly string[],
  fallbackPath: string | undefined,
  index: number,
): ParsedDiffFile | null {
  let oldPath: string | undefined
  let newPath: string | undefined
  let status: ParsedDiffFile['status'] = 'modified'
  let binary = false
  const hunks: ParsedDiffHunk[] = []
  let activeHunk: {
    header: string
    oldStart: number
    oldCount: number
    newStart: number
    newCount: number
    oldLine: number
    newLine: number
    lines: ParsedDiffLine[]
  } | null = null
  let additions = 0
  let deletions = 0

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const match = /^diff --git ("(?:\\.|[^"\\])*"|\S+) ("(?:\\.|[^"\\])*"|\S+)$/.exec(line)
      if (match) {
        oldPath = stripDiffPrefix(match[1]!)
        newPath = stripDiffPrefix(match[2]!)
      }
      continue
    }
    if (line.startsWith('new file mode')) {
      status = 'added'
      continue
    }
    if (line.startsWith('deleted file mode')) {
      status = 'deleted'
      continue
    }
    if (line.startsWith('rename from ')) {
      status = 'renamed'
      oldPath = unquoteGitPath(line.slice('rename from '.length))
      continue
    }
    if (line.startsWith('rename to ')) {
      status = 'renamed'
      newPath = unquoteGitPath(line.slice('rename to '.length))
      continue
    }
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      binary = true
      continue
    }
    if (line.startsWith('--- ')) {
      const candidate = stripDiffPrefix(line.slice(4))
      if (candidate === '/dev/null') status = 'added'
      else oldPath = candidate
      continue
    }
    if (line.startsWith('+++ ')) {
      const candidate = stripDiffPrefix(line.slice(4))
      if (candidate === '/dev/null') status = 'deleted'
      else newPath = candidate
      continue
    }
    const hunkMatch = HUNK_HEADER_RE.exec(line)
    if (hunkMatch) {
      if (activeHunk) {
        hunks.push({
          header: activeHunk.header,
          oldStart: activeHunk.oldStart,
          oldCount: activeHunk.oldCount,
          newStart: activeHunk.newStart,
          newCount: activeHunk.newCount,
          lines: activeHunk.lines,
        })
      }
      const oldStart = Number.parseInt(hunkMatch[1]!, 10)
      const oldCount = hunkMatch[2] ? Number.parseInt(hunkMatch[2], 10) : 1
      const newStart = Number.parseInt(hunkMatch[3]!, 10)
      const newCount = hunkMatch[4] ? Number.parseInt(hunkMatch[4], 10) : 1
      activeHunk = {
        header: line,
        oldStart,
        oldCount,
        newStart,
        newCount,
        oldLine: oldStart,
        newLine: newStart,
        lines: [],
      }
      continue
    }
    if (!activeHunk) continue
    if (line.startsWith('+')) {
      additions += 1
      activeHunk.lines.push({
        kind: 'add',
        oldLineNumber: null,
        newLineNumber: activeHunk.newLine,
        content: line.slice(1),
      })
      activeHunk.newLine += 1
    } else if (line.startsWith('-')) {
      deletions += 1
      activeHunk.lines.push({
        kind: 'delete',
        oldLineNumber: activeHunk.oldLine,
        newLineNumber: null,
        content: line.slice(1),
      })
      activeHunk.oldLine += 1
    } else if (line.startsWith(' ')) {
      activeHunk.lines.push({
        kind: 'context',
        oldLineNumber: activeHunk.oldLine,
        newLineNumber: activeHunk.newLine,
        content: line.slice(1),
      })
      activeHunk.oldLine += 1
      activeHunk.newLine += 1
    } else if (line.startsWith('\\ No newline at end of file')) {
      const last = activeHunk.lines.at(-1)
      if (last) {
        activeHunk.lines[activeHunk.lines.length - 1] = {
          ...last,
          noNewline: true,
        }
      }
    }
  }

  if (activeHunk) {
    hunks.push({
      header: activeHunk.header,
      oldStart: activeHunk.oldStart,
      oldCount: activeHunk.oldCount,
      newStart: activeHunk.newStart,
      newCount: activeHunk.newCount,
      lines: activeHunk.lines,
    })
  }

  const path =
    (status === 'deleted' ? oldPath : newPath) ??
    newPath ??
    oldPath ??
    fallbackPath
  if (!path) return null

  return {
    key: `${status}:${oldPath ?? path}->${path}:${index}`,
    path,
    ...(oldPath && oldPath !== path ? { oldPath } : {}),
    status,
    binary,
    additions,
    deletions,
    hunks,
    rawPatch: lines.join('\n'),
  }
}

/**
 * Builds a structured diff from immutable `before` and `after` snapshot texts
 * (used for exact agent run / delegation changes — CODE-05, AC-07).
 * Never normalizes CRLF or trailing newlines.
 */
export function diffSnapshotTexts(input: {
  path: string
  status: ParsedDiffFile['status']
  before: string
  after: string
  binary?: boolean
}): ParsedDiffFile {
  if (input.binary) {
    return {
      key: `snapshot:${input.path}`,
      path: input.path,
      status: input.status,
      binary: true,
      additions: 0,
      deletions: 0,
      hunks: [],
      rawPatch: '',
    }
  }
  const patch = structuredPatch(
    `a/${input.path}`,
    `b/${input.path}`,
    input.before,
    input.after,
    '',
    '',
    { context: 3 },
  )
  let additions = 0
  let deletions = 0
  const hunks: ParsedDiffHunk[] = patch.hunks.map((hunk) => {
    let oldLine = hunk.oldStart
    let newLine = hunk.newStart
    const lines: ParsedDiffLine[] = []
    for (const raw of hunk.lines) {
      if (raw.startsWith('+')) {
        additions += 1
        lines.push({
          kind: 'add',
          oldLineNumber: null,
          newLineNumber: newLine,
          content: raw.slice(1),
        })
        newLine += 1
      } else if (raw.startsWith('-')) {
        deletions += 1
        lines.push({
          kind: 'delete',
          oldLineNumber: oldLine,
          newLineNumber: null,
          content: raw.slice(1),
        })
        oldLine += 1
      } else if (raw.startsWith(' ')) {
        lines.push({
          kind: 'context',
          oldLineNumber: oldLine,
          newLineNumber: newLine,
          content: raw.slice(1),
        })
        oldLine += 1
        newLine += 1
      } else if (raw.startsWith('\\')) {
        const last = lines.at(-1)
        if (last) lines[lines.length - 1] = { ...last, noNewline: true }
      }
    }
    return {
      header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      oldStart: hunk.oldStart,
      oldCount: hunk.oldLines,
      newStart: hunk.newStart,
      newCount: hunk.newLines,
      lines,
    }
  })

  return {
    key: `snapshot:${input.path}`,
    path: input.path,
    status: input.status,
    binary: false,
    additions,
    deletions,
    hunks,
    rawPatch: hunks
      .map((h) => [
        h.header,
        ...h.lines.map(
          (l) =>
            `${l.kind === 'add' ? '+' : l.kind === 'delete' ? '-' : ' '}${l.content}`,
        ),
      ].join('\n'))
      .join('\n'),
  }
}

/** Pairs deletions and additions inside a hunk for side-by-side split diff rendering. */
export function buildSplitRows(lines: readonly ParsedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]!
    if (line.kind === 'context') {
      rows.push({ left: line, right: line })
      index += 1
      continue
    }
    const dels: ParsedDiffLine[] = []
    const adds: ParsedDiffLine[] = []
    while (index < lines.length && lines[index]!.kind === 'delete') {
      dels.push(lines[index]!)
      index += 1
    }
    while (index < lines.length && lines[index]!.kind === 'add') {
      adds.push(lines[index]!)
      index += 1
    }
    const count = Math.max(dels.length, adds.length)
    for (let i = 0; i < count; i += 1) {
      rows.push({ left: dels[i] ?? null, right: adds[i] ?? null })
    }
  }
  return rows
}
