// SOURCING: @milkdown/crepe mounted through @milkdown/react's useEditor, its listener plugin (mounted, markdownUpdated, destroy) and @milkdown/kit/utils (getMarkdown, replaceAll); lib/documents/splice-markdown keeps the blocks an edit left alone as they were written, and the Markdown handler's splitFrontmatter the frontmatter Milkdown cannot read
//
// One Markdown string in and out of a Crepe editor, for the note editor and the
// chat composer. The editor's own edits go out through onChange; a change that
// arrives from elsewhere replaces the document. Two strings tell the two apart,
// since Milkdown's markdownUpdated listener is debounced: what the owner holds,
// and the editor's own writing of its document, which can differ from text it
// was handed (a list marker, a trailing line) without that being an edit.
// With `keepSource`, an edit hands on the owner's text with only the blocks it
// changed rewritten, and the editor shows the text after any frontmatter, which
// Milkdown would read as a rule and a heading; the frontmatter is handed on as
// it was written.
import type { Crepe } from '@milkdown/crepe'
import { editorViewCtx, parserCtx, serializerCtx } from '@milkdown/kit/core'
import type { Editor } from '@milkdown/kit/core'
import type { Serializer } from '@milkdown/kit/transformer'
import { getMarkdown, replaceAll } from '@milkdown/kit/utils'
import { useEditor } from '@milkdown/react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { splitFrontmatter } from '@/components/handlers/markdown/frontmatter'
import { spliceMarkdown } from '@/lib/documents/splice-markdown'

export type CrepeMarkdown = {
  /** The Markdown the editor opens with. */
  markdown: string
  /** Hands the editor's text on when it is a new edit. */
  report: (markdown: string) => void
  /** Reports the editor's text now, ahead of the debounced listener. */
  flush: () => void
}

const asWritten = (markdown: string) => markdown

/** What the editor shows of `text`, and the frontmatter before it it does not. */
const partsOf = (text: string, keepSource: boolean) =>
  keepSource ? splitFrontmatter(text) : { head: '', body: text }

/**
 * Mounts the Crepe `build` makes (inside a MilkdownProvider, rendered by
 * `<Milkdown />`) and keeps it and `markdown` the same text. `read` is applied
 * to everything the editor serializes before it is compared or handed on.
 */
export function useCrepeMarkdown({
  markdown,
  onChange,
  build,
  read = asWritten,
  reportEditsSynchronously = false,
  keepSource = false,
}: {
  markdown: string
  onChange: (markdown: string) => void
  build: (root: HTMLElement, editor: CrepeMarkdown) => Crepe
  read?: (markdown: string) => string
  /** The caller already reports every document transaction in its own plugin. */
  reportEditsSynchronously?: boolean
  /**
   * The text is Markdown kept as written: an edit leaves the blocks it did not
   * change as the owner holds them, instead of in the editor's writing.
   */
  keepSource?: boolean
}) {
  const parts = (text: string) => partsOf(text, keepSource)
  /** The Markdown the owner holds: what it last passed in or was handed. */
  const shown = useRef(markdown)
  /** The editor's own writing of the document it shows. */
  const own = useRef(read(parts(markdown).body))
  /** An outside change is being put in the editor, which is not an edit. */
  const replacing = useRef(false)
  const latest = useRef(onChange)
  useLayoutEffect(() => {
    latest.current = onChange
  })

  /** The editor's read-then-write of Markdown, once it is mounted. */
  const normalize = useRef<(markdown: string) => string>(undefined)
  const report = (next: string) => {
    if (replacing.current || next === own.current) return
    const { head, body } = parts(shown.current)
    const saved =
      head +
      (keepSource && normalize.current
        ? spliceMarkdown({
            source: body,
            own: own.current,
            next,
            normalize: normalize.current,
          })
        : next)
    own.current = next
    shown.current = saved
    latest.current(saved)
  }
  const running = useRef<() => Editor | undefined>(() => undefined)
  const flush = () => {
    const editor = running.current()
    if (editor) report(read(editor.action(getMarkdown())))
  }

  const { get } = useEditor((root) => {
    const crepe = build(root, { markdown: parts(markdown).body, report, flush })
    crepe.on((listener) => {
      // Milkdown removes the serializer before it closes the view, so the
      // destroy handler below keeps its own.
      let serialize: Serializer | undefined
      // Normalization on load is not an edit; remember the editor's own form.
      listener.mounted((ctx) => {
        serialize = ctx.get(serializerCtx)
        const parse = ctx.get(parserCtx)
        const write = serialize
        normalize.current = (text) => read(write(parse(text)))
        own.current = read(crepe.getMarkdown())
      })
      if (reportEditsSynchronously) return
      listener.markdownUpdated((_ctx, next) => report(read(next)))
      // markdownUpdated waits 200ms and is dropped when the editor closes, so
      // a closing editor hands over its last text itself.
      listener.destroy((ctx) => {
        if (serialize) report(read(serialize(ctx.get(editorViewCtx).state.doc)))
      })
    })
    return crepe
  }, [])
  useLayoutEffect(() => {
    running.current = get
  })

  // A change from elsewhere replaces the document.
  useEffect(() => {
    if (markdown === shown.current) return
    const editor = get()
    if (!editor) return
    replacing.current = true
    try {
      editor.action(replaceAll(partsOf(markdown, keepSource).body))
    } finally {
      replacing.current = false
    }
    shown.current = markdown
    own.current = read(editor.action(getMarkdown()))
  }, [get, markdown, read, keepSource])

  return { get, flush }
}
