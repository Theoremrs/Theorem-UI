// SOURCING: assistant-ui's default directive syntax (`:type[label]{name=id}`, or
// `:type{label="..." name="..."}` when a label holds `]`), which
// `defaultDirectiveFormatter` writes and `createDirectiveText` reads.
//
// The syntax alone, with no editor in it: the draft's provider projection
// needs to know which runs of a block are a directive (their text is sent
// verbatim, not escaped), and the composer plugin needs the same regex. Keeping
// it here is what lets the projection run without a ProseMirror in the module
// graph.

/** The directives the composer writes: a / tool, a + skill, an @ record or document. */
export const COMPOSER_DIRECTIVE_TYPES = [
  'tool',
  'skill',
  'record',
  'document',
] as const

const QUOTED = String.raw`"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4})){1,1024}"`

/** A composer directive in a run of text, as assistant-ui's formatter writes it. */
const DIRECTIVE = new RegExp(
  String.raw`:(${COMPOSER_DIRECTIVE_TYPES.join('|')})(?:\[([^\]\n]{1,1024})\](?:\{name=([^}\n]{1,1024})\})?|\{label=(${QUOTED})(?: name=(${QUOTED}))?\})`,
  'gu',
)

export type ComposerDirective = {
  from: number
  to: number
  type: string
  label: string
}

/** The directives in `text`, by offset into it. */
export function findDirectives(text: string): ComposerDirective[] {
  const found: ComposerDirective[] = []
  for (const match of text.matchAll(DIRECTIVE)) {
    let label = match[2]
    if (label === undefined) {
      try {
        label = JSON.parse(match[4]!) as string
      } catch {
        continue
      }
    }
    found.push({
      from: match.index,
      to: match.index + match[0].length,
      type: match[1]!,
      label,
    })
  }
  return found
}

/**
 * The directives in a slice of block text, masking inline `code` and `link`
 * marks so code examples and link labels stay ordinary text rather than chips.
 */
export function blockDirectives(
  text: string,
  marks: readonly { name: string; start: number; end: number }[] = [],
  offset = 0,
): ComposerDirective[] {
  if (marks.length === 0) return findDirectives(text)
  const literalMarks = marks.filter(
    (mark) => mark.name === 'code' || mark.name === 'link',
  )
  if (literalMarks.length === 0) return findDirectives(text)
  let masked = ''
  for (let index = 0; index < text.length; index += 1) {
    const at = offset + index
    const isLiteral = literalMarks.some(
      (mark) => mark.start <= at && at < mark.end,
    )
    masked += isLiteral ? '\n' : text[index]!
  }
  return findDirectives(masked)
}
