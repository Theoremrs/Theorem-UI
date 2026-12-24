// SOURCING: mdast-util-to-markdown's text handler escapes literal Markdown
// punctuation according to the surrounding document. Theorem's tool picker
// uses assistant-ui's :tool[name] directive protocol inside that document, the
// + menu's Skills its :skill[title]{name=id}, and the @ list its
// :record[title]{name=id} and :document[title]{name=id}. A thing pointed at is
// :pick[label]{name=id}, and only the words of a pick that was made are one.
import { Fragment } from '@milkdown/kit/prose/model'
import type { Node } from '@milkdown/kit/prose/model'
import type { Serializer } from '@milkdown/kit/transformer'
import type { Text } from 'mdast'
import { defaultHandlers } from 'mdast-util-to-markdown'
import type { Handle } from 'mdast-util-to-markdown'
import { isPickWords, unescaped } from './composer-directive-text'

/**
 * Preserve the document's meaning when it is sent or reopened for editing.
 * Tool, skill and @ mention directives are the intentional exceptions: assistant-ui and
 * the turn's model read their bracket syntax directly from the payload. Keep the serializer's escaping of
 * surrounding punctuation (including a following parenthesis) intact.
 */
export const serializeComposerText: Handle = (
  node: Text,
  parent,
  state,
  info,
) => {
  // The slash picker inserts a final space and locates its caret in this text.
  // A paragraph's synthetic following newline must not turn that space into
  // an entity. A real hard break is a following node and keeps its context.
  const atParagraphEnd =
    parent?.type === 'paragraph' && parent.children.at(-1) === node
  const context =
    atParagraphEnd && info.after === '\n' ? { ...info, after: '' } : info
  // A skill from the + menu is `:skill[title]`, with `{name=id}` when its id
  // differs from its title, the same shape user-markdown reads as a chip.
  return (
    defaultHandlers
      .text(node, parent, state, context)
      .replace(/:tool\\\[([\p{L}\p{N}_.:/-]{1,1024})\]/gu, ':tool[$1]')
      .replace(/:skill\\\[([^\]\n]{1,256})\]/gu, ':skill[$1]')
      // An @ pick is `:record[title]{name=id}` or `:document[title]{name=id}`.
      .replace(/:(record|document)\\\[([^\]\n]{1,1024})\]/gu, ':$1[$2]')
      // Typed text in the same shape names no pick, so it keeps its escape.
      .replace(/:pick\\\[[^\]\n]{1,1024}\]\{name=([^}\n]{1,64})\}/gu, (typed, id: string) =>
        isPickWords(unescaped(typed), id) ? typed.replace('\\[', '[') : typed,
      )
  )
}

/**
 * Milkdown writes adjacent paragraphs with a blank line between them. While
 * typing in a final plain paragraph, reuse the exact prefix we already wrote.
 * ProseMirror preserves node identity for untouched blocks. The same cache
 * serves the temporary cursor-marker document used by / and @ positioning.
 * Never guess at formatting boundaries: verify the split against a full write
 * and fall back for marks, empty paragraphs, structural changes and lists.
 */
export function composerSerializer(write: Serializer): Serializer {
  let cached: { doc: Node; prefix: string } | undefined
  return (doc) => {
    const last = doc.lastChild
    const count = doc.childCount
    if (
      count < 2 ||
      last?.type.name !== 'paragraph' ||
      doc.child(count - 2).type !== last.type ||
      last.childCount !== 1 ||
      !last.firstChild?.isText ||
      last.firstChild.marks.length
    ) {
      cached = undefined
      return write(doc)
    }

    const tail = write(doc.copy(Fragment.from(last)))
    if (cached && cached.doc.childCount === count) {
      let i = 0
      while (i < count - 1 && doc.child(i) === cached.doc.child(i)) i++
      if (i === count - 1) return cached.prefix + tail
    }

    const full = write(doc)
    cached = full.endsWith('\n\n' + tail)
      ? { doc, prefix: full.slice(0, -tail.length) }
      : undefined
    return full
  }
}
