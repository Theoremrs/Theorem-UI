// SOURCING: @editorjs/editorjs 2.31.7, @theorem/automerge-editorjs (`PageSession`, `mountPage`,
// `pageCapabilities`, `blockView`), editorjs-cn (`createEditorJsController`, `Editorcn`, `BubbleMenu`,
// `InsertMenu`, `BlockHandle`, `KeyboardShortcuts`), `@/lib/pages/editorcn-owner` (`pageOwner`),
// `@/lib/pages/markdown-import` (the blocks a text is read as, with where each stood) and ./source-blocks
// (what is written back).
//
// Block editing over an in-memory Automerge `theorem.page` for a surface whose storage carries a Markdown
// string: a JSON Canvas 1.0 text node. The card offers the blocks Markdown can hold (the composer's kinds)
// and the marks it can write; what the page has no block for (a table, HTML, front matter, a nested list)
// is a block of its own source, edited as text. It writes only on the person's own edits (local, undo,
// redo), never on opening, and a block they did not change is written as the source it was read from.
import EditorJS from '@editorjs/editorjs'
import {
  PageSession,
  blockView,
  mountPage,
  pageCapabilities,
} from '@theorem/automerge-editorjs'
import type { PageBinding } from '@theorem/automerge-editorjs'
import { createEditorJsController } from 'editorjs-cn/controller'
import type { EditorJsController, EditorJsLike } from 'editorjs-cn/controller'
import {
  BlockHandle,
  BubbleMenu,
  Editorcn,
  InsertMenu,
  KeyboardShortcuts,
} from 'editorjs-cn/react'
import 'editorjs-cn/style.css'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { COMPOSER_KINDS } from '@/components/chat/composer-draft'
import { NOTE_ICONS } from '@/components/notes/page/block-icons'
import {
  NOTE_MARKS,
  noteVariants,
} from '@/components/notes/page/note-page-config'
import { noteValidateLink } from '@/components/notes/page/page-link-api'
import { pageOwner } from '@/lib/pages/editorcn-owner'
import type { PageOwner } from '@/lib/pages/editorcn-owner'
import { buildPage } from '@/lib/pages/markdown-blocks'
import {
  importMarkdownSpans,
  withDeclaredMarks,
} from '@/lib/pages/markdown-import'
import { flushTextFiles, onFlushTextFiles } from '@/lib/handlers/file-sync'
import { cn } from '@/lib/utils'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { markdownFromBlocks, pageBlocks, sourceMap } from './source-blocks'
import type { SourceMap } from './source-blocks'

/** The kinds a Markdown text can hold, from the roster's own registration. */
const CAPABILITIES = pageCapabilities({
  ...registrationJson,
  blocks: registrationJson.blocks.filter((block) =>
    (COMPOSER_KINDS as readonly string[]).includes(block.kind),
  ),
})

/** The marks the text can write and read back: what the composer's projection writes. */
const MARKS = NOTE_MARKS.filter((mark) =>
  ['bold', 'italic', 'strike', 'code', 'link'].includes(mark.name),
)

/** The page a text is read as, and the map of where each of its blocks stood. */
function open(markdown: string): { session: PageSession; map: SourceMap } {
  const spans = importMarkdownSpans(markdown)
  const session = new PageSession(
    buildPage(
      'structured-surface',
      withDeclaredMarks(
        spans.map((span) => span.spec),
        CAPABILITIES,
      ),
      CAPABILITIES,
    ),
  )
  return { session, map: sourceMap(markdown, spans, pageBlocks(session.doc)) }
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

export function StructuredBlocksEditor({
  body,
  readOnly = false,
  onBody,
  className,
}: {
  body: string
  readOnly?: boolean
  onBody: (next: string) => void
  className?: string
}) {
  const holderRef = useRef<HTMLDivElement>(null)
  const bindingRef = useRef<PageBinding | null>(null)
  const ownerRef = useRef<PageOwner | null>(null)
  const lastBodyRef = useRef(body)
  const onBodyRef = useRef(onBody)
  useLayoutEffect(() => {
    onBodyRef.current = onBody
  })

  const [externalEpoch, setExternalEpoch] = useState(0)
  const [controller, setController] = useState<EditorJsController>()
  // Why the card could not be opened as blocks: said, with its text, rather than drawn as nothing.
  const [failure, setFailure] = useState<string>()

  // Rebuild the in-memory page only when `body` changes externally (e.g. disk edit), never on our own echo.
  useEffect(() => {
    if (body !== lastBodyRef.current) {
      lastBodyRef.current = body
      setExternalEpoch((value) => value + 1)
    }
  }, [body])

  useEffect(() => {
    const element = holderRef.current
    if (!element) return
    const abort = new AbortController()
    let binding: PageBinding | null = null
    let made: EditorJsController | null = null
    let stopChange: (() => void) | null = null
    let stopLeaving: (() => void) | null = null

    let opened: ReturnType<typeof open>
    try {
      opened = open(lastBodyRef.current)
    } catch (error) {
      queueMicrotask(() => setFailure(messageOf(error)))
      return
    }
    const { session, map } = opened
    const localOwner = pageOwner({
      session,
      capabilities: CAPABILITIES,
      ...(readOnly ? { readOnly: 'This document is read-only.' } : {}),
    })
    ownerRef.current = localOwner

    void (async () => {
      const mounted = await mountPage({
        session,
        holder: element,
        EditorJS: EditorJS,
        readOnly: readOnly,
        capabilities: CAPABILITIES,
        editorConfig: {
          placeholder: readOnly ? '' : 'Type / for blocks',
          inlineToolbar: false,
        },
      })
      if (abort.signal.aborted) {
        mounted.destroy()
        localOwner.dispose()
        return
      }
      setFailure(undefined)
      binding = mounted
      bindingRef.current = mounted
      localOwner.bind(mounted)
      const unregister = onFlushTextFiles(() => mounted.flush())
      // A closing tab does not blur the editor first.
      window.addEventListener('pagehide', flushTextFiles)
      stopLeaving = () => {
        unregister()
        window.removeEventListener('pagehide', flushTextFiles)
      }

      stopChange = session.onChange((change) => {
        if (
          change.origin !== 'local' &&
          change.origin !== 'undo' &&
          change.origin !== 'redo'
        ) {
          return
        }
        const projected = markdownFromBlocks(map, pageBlocks(session.doc))
        if (projected !== lastBodyRef.current) {
          lastBodyRef.current = projected
          onBodyRef.current(projected)
        }
      })

      made = createEditorJsController({
        editor: mounted.editor as unknown as EditorJsLike,
        holder: element,
        documentId: 'structured-surface',
        marks: MARKS,
        validateLink: noteValidateLink,
        variants: noteVariants(CAPABILITIES),
        owner: localOwner.owner,
        capabilities: localOwner.capabilities,
        history: localOwner.history,
        convertBlock: (id, kind, data) =>
          localOwner.changeKind(id, kind, { ...(data ?? {}) }),
        insertBlock: (kind, data, at) => {
          const replace =
            at.replace !== null &&
            blockView(session.doc, at.replace).text === ''
              ? at.replace
              : null
          const after =
            at.replace !== null && replace === null ? at.replace : at.after
          return Promise.resolve(
            localOwner.insert(kind, { ...(data ?? {}) }, { after, replace }),
          )
        },
      })
      setController(made)
    })().catch((error: unknown) => {
      // Not opened: the person is told, and the card keeps its text as it is.
      if (!abort.signal.aborted) setFailure(messageOf(error))
    })

    return () => {
      abort.abort()
      // What was typed since the last blur is written into the page first, while the change is still heard:
      // the edit reaches the text before the editor is taken down.
      binding?.flush()
      stopLeaving?.()
      stopChange?.()
      made?.dispose()
      setController(undefined)
      if (binding !== null) {
        localOwner.bind(null)
        binding.destroy()
      }
      bindingRef.current = null
      ownerRef.current = null
      localOwner.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // A change of read-only state is a new editor: the owner and the page binding both state it.
  }, [externalEpoch, readOnly])

  return (
    <div
      data-structured-blocks=""
      className={cn('theorem-note note-engine relative', className)}
      onBlurCapture={() => bindingRef.current?.flush()}
    >
      <div ref={holderRef} />
      {failure !== undefined && (
        <div role="alert" className="text-xs">
          <p className="text-error-ink">
            This card could not be opened as blocks: {failure}. Its text is kept
            as it is.
          </p>
          <pre className="mt-2 whitespace-pre-wrap text-ink-muted">{body}</pre>
        </div>
      )}
      {controller && !readOnly && (
        <Editorcn controller={controller} icons={NOTE_ICONS}>
          <BubbleMenu />
          <InsertMenu />
          <BlockHandle />
          <KeyboardShortcuts />
        </Editorcn>
      )}
    </div>
  )
}
