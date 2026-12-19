import { parsePatch } from 'diff'

export const DIFF = /^(diff --git |@@ -\d|--- \S|\+\+\+ \S)/m

export function resultText(result: unknown) {
  if (typeof result === 'string') return { text: result, structured: false }
  const content =
    typeof result === 'object' && result !== null && 'content' in result
      ? result.content
      : undefined
  const texts = Array.isArray(content)
    ? content.flatMap((item: unknown) =>
        item &&
        typeof item === 'object' &&
        'text' in item &&
        typeof item.text === 'string'
          ? [item.text]
          : [],
      )
    : []
  return texts.length
    ? { text: texts.join('\n'), structured: false }
    : { text: JSON.stringify(result, null, 2), structured: true }
}

/** Where a tool's file opens in the editor: one-based lines, both ends included. */
export type Open = { path: string; start?: number; end?: number }

export const stringArg = (value: unknown) =>
  typeof value === 'string' ? value : undefined

/** The file a tool's arguments name, under any of the names tools give it. */
export function pathOf(args: Record<string, unknown>) {
  return (
    stringArg(args.path) ?? stringArg(args.file_path) ?? stringArg(args.file)
  )
}

const lineArg = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : undefined

/** An edit's first hunk; a diff whose counts disagree with its lines has none. */
function firstHunk(text: string) {
  try {
    return parsePatch(text)
      .flatMap((patch) => patch.hunks)
      .at(0)
  } catch {
    return undefined
  }
}

/**
 * The file a tool worked on and the lines it touched: the first hunk an edit
 * returned as a diff, else the lines it was asked to read.
 */
export function openOf(
  path: string | undefined,
  args: Record<string, unknown>,
  result: unknown,
): Open | undefined {
  if (!path) return
  if (result !== undefined && result !== null && result !== '') {
    const { text } = resultText(result)
    if (DIFF.test(text)) {
      const hunk = firstHunk(text)
      if (hunk)
        return {
          path,
          start: hunk.newStart,
          end: hunk.newStart + Math.max(hunk.newLines, 1) - 1,
        }
    }
  }
  const start =
    lineArg(args.start_line) ?? lineArg(args.line) ?? lineArg(args.offset)
  const limit = lineArg(args.limit)
  const end =
    lineArg(args.end_line) ??
    (start !== undefined && limit !== undefined ? start + limit - 1 : undefined)
  return { path, start, end: end ?? start }
}
