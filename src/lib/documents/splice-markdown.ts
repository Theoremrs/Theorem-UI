// SOURCING: lib/blocks/format's parseMarkdown (mdast-util-from-markdown with
// GFM, frontmatter and wikilinks, the workspace index's parse) for each
// top-level block's source offsets; jsdiff's diffArrays (`diff`, already a
// dependency) for which blocks an edit changed; loro-crdt's LoroText.update
// and import (the merge lib/theorem/note-canonical's mergeNote uses) to carry
// an edit onto a block as it was written. Splicing blocks into the original
// bytes is hand-rolled: it is the source-aware save the W02 gate
// (docs/plans/notes-redesign/W02-EDITOR-GATE.md) extends Milkdown with, and no
// Markdown library keeps unedited source while an editor that rewrites
// Markdown on load does the editing.
import { diffArrays } from 'diff'
import { LoroDoc } from 'loro-crdt/base64'
import type { RootContent } from 'mdast'
import { parseMarkdown } from '@/lib/blocks/format'

type Block = { node: RootContent; start: number; end: number }

function blocksOf(markdown: string): Block[] {
  return parseMarkdown(markdown).children.flatMap((node) => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    return start === undefined || end === undefined
      ? []
      : [{ node, start, end }]
  })
}

/**
 * Blocks the editor never shows: Milkdown reads a reference definition into
 * the links that use it and writes none back. Left where they are, they keep
 * their bytes, and the links an edit rewrites inline still read the same.
 */
const unseen = (block: Block) => block.node.type === 'definition'

/**
 * `ours` and `theirs` are two changes of `base`: the edit, and the block as it
 * was written. The merge is the edit made to the written block, so a bare URL,
 * a fence's info string or an unescaped `#tag` it did not touch stay.
 */
function mergeText(base: string, ours: string, theirs: string) {
  const edited = new LoroDoc()
  edited.setPeerId(1n)
  edited.getText('t').insert(0, base)
  edited.commit()
  const written = LoroDoc.fromSnapshot(edited.export({ mode: 'snapshot' }))
  written.setPeerId(2n)
  edited.getText('t').update(ours)
  edited.commit()
  written.getText('t').update(theirs)
  written.commit()
  edited.import(written.export({ mode: 'update' }))
  return edited.getText('t').toString()
}

const lf = (text: string) => text.replace(/\r\n/g, '\n')

type Edit = { start: number; end: number; text: string }

function applyEdits(source: string, edits: readonly Edit[]) {
  let out = ''
  let at = 0
  for (const edit of edits) {
    out += source.slice(at, edit.start) + edit.text
    at = edit.end
  }
  return out + source.slice(at)
}

/**
 * The text to save after an edit in an editor that rewrites Markdown as it
 * reads it (Milkdown). `source` is the text the editor was given, `own` the
 * editor's writing of it, `next` its writing now. Blocks the edit left alone
 * keep their bytes from `source`: line endings, spacing, list markers, fence
 * style, escapes, reference definitions, HTML. A changed block takes the edit
 * on its own spelling where that merges cleanly, else the editor's text, as
 * added blocks do. `normalize` is the editor's read-then-write; a result is
 * kept only when it reads back as `next`, so the document the editor shows is
 * always what is saved. Otherwise `next` itself is saved.
 */
export function spliceMarkdown({
  source,
  own,
  next,
  normalize,
}: {
  source: string
  own: string
  next: string
  normalize: (markdown: string) => string
}): string {
  if (next === own) return source
  const all = blocksOf(source)
  const shown = all.filter((block) => !unseen(block))
  const before = blocksOf(own)
  const after = blocksOf(next)
  // Each block the editor shows is one block of its own writing; when they do
  // not line up, nothing in `source` can be said to be untouched.
  if (
    !shown.length ||
    shown.length !== before.length ||
    shown.some((block, i) => block.node.type !== before[i]!.node.type)
  )
    return next

  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const gap = eol + eol
  const written = (text: string) =>
    eol === '\n' ? text : text.replace(/\r?\n/g, eol)
  const slice = (text: string, block: Block) =>
    text.slice(block.start, block.end)
  const changes = diffArrays(
    before.map((block) => slice(own, block)),
    after.map((block) => slice(next, block)),
  )

  /** Definitions inside a span that is rewritten, kept with the new text. */
  const keptWithin = (start: number, end: number) =>
    all
      .filter(
        (block) => unseen(block) && block.start >= start && block.end <= end,
      )
      .map((block) => slice(source, block))

  /** The edit for one run of removed and added blocks between unchanged ones. */
  const editFor = (
    k: number,
    removed: number,
    j: number,
    added: number,
    merge: boolean,
  ): Edit => {
    const gone = shown.slice(k, k + removed)
    const come = after.slice(j, j + added)
    const previous = shown[k - 1]
    const following = shown[k + removed]
    // Blocks changed in place, one for one, take the edit on their spelling
    // and keep the space between them as written.
    if (
      merge &&
      gone.length &&
      gone.length === come.length &&
      gone.every((block, i) => block.node.type === come[i]!.node.type)
    ) {
      const text = gone
        .map(
          (block, i) =>
            (i ? source.slice(gone[i - 1]!.end, block.start) : '') +
            written(
              mergeText(
                slice(own, before[k + i]!),
                slice(next, come[i]!),
                slice(source, block),
              ),
            ),
        )
        .join('')
      return { start: gone[0]!.start, end: gone.at(-1)!.end, text }
    }
    const text = come.length
      ? written(next.slice(come[0]!.start, come.at(-1)!.end))
      : ''
    if (!gone.length) {
      // Added blocks go after the unchanged one before them, or first.
      return previous
        ? { start: previous.end, end: previous.end, text: gap + text }
        : { start: following!.start, end: following!.start, text: text + gap }
    }
    const start = gone[0]!.start
    const end = gone.at(-1)!.end
    const kept = keptWithin(start, end)
    if (text) return { start, end, text: [text, ...kept].join(gap) }
    // Removed blocks take the space before them with them, or the space after.
    if (previous)
      return {
        start: previous.end,
        end,
        text: kept.map((block) => gap + block).join(''),
      }
    if (following)
      return {
        start,
        end: following.start,
        text: kept.map((block) => block + gap).join(''),
      }
    return { start, end, text: kept.join(gap) }
  }

  const build = (merge: boolean) => {
    const edits: Edit[] = []
    let k = 0
    let j = 0
    let removed = 0
    let added = 0
    const close = () => {
      if (removed || added) edits.push(editFor(k, removed, j, added, merge))
      k += removed
      j += added
      removed = added = 0
    }
    for (const change of changes) {
      if (change.removed) removed += change.count
      else if (change.added) added += change.count
      else {
        close()
        k += change.count
        j += change.count
      }
    }
    close()
    return applyEdits(source, edits)
  }

  for (const merge of [true, false]) {
    const spliced = build(merge)
    // Line endings are the file's own; the editor reads either.
    if (lf(normalize(spliced)) === lf(next)) return spliced
  }
  return next
}
