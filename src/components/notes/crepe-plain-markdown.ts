import type { Crepe } from '@milkdown/crepe'
import { editorViewCtx, serializerCtx } from '@milkdown/kit/core'
import type { Editor } from '@milkdown/kit/core'
import type { Serializer } from '@milkdown/kit/transformer'
import { getMarkdown, replaceAll } from '@milkdown/kit/utils'
import { useEditor } from '@milkdown/react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { CrepeMarkdown } from './crepe-markdown'

const asWritten = (markdown: string) => markdown

/**
 * Plain-markdown variant of `useCrepeMarkdown` (`keepSource = false`) for the
 * chat composer, avoiding Loro source-splicing imports on chat-only startup.
 */
export function useCrepePlainMarkdown({
  markdown,
  onChange,
  build,
  read = asWritten,
  reportEditsSynchronously = false,
}: {
  markdown: string
  onChange: (markdown: string) => void
  build: (root: HTMLElement, editor: CrepeMarkdown) => Crepe
  read?: (markdown: string) => string
  reportEditsSynchronously?: boolean
}) {
  const shown = useRef(markdown)
  const own = useRef(read(markdown))
  const replacing = useRef(false)
  const latest = useRef(onChange)
  useLayoutEffect(() => {
    latest.current = onChange
  })

  const report = (next: string) => {
    if (replacing.current || next === own.current) return
    own.current = next
    shown.current = next
    latest.current(next)
  }
  const running = useRef<() => Editor | undefined>(() => undefined)
  const flush = () => {
    const editor = running.current()
    if (editor) report(read(editor.action(getMarkdown())))
  }

  const { get } = useEditor((root) => {
    const crepe = build(root, { markdown, report, flush })
    crepe.on((listener) => {
      let serialize: Serializer | undefined
      listener.mounted((ctx) => {
        serialize = ctx.get(serializerCtx)
        own.current = read(crepe.getMarkdown())
      })
      if (reportEditsSynchronously) return
      listener.markdownUpdated((_ctx, next) => report(read(next)))
      listener.destroy((ctx) => {
        if (serialize) report(read(serialize(ctx.get(editorViewCtx).state.doc)))
      })
    })
    return crepe
  }, [])
  useLayoutEffect(() => {
    running.current = get
  })

  useEffect(() => {
    if (markdown === shown.current) return
    const editor = get()
    if (!editor) return
    replacing.current = true
    try {
      editor.action(replaceAll(markdown))
    } finally {
      replacing.current = false
    }
    shown.current = markdown
    own.current = read(editor.action(getMarkdown()))
  }, [get, markdown, read])

  return { get, flush }
}
