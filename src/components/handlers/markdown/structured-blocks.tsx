// SOURCING: @editorjs/editorjs 2.31.7, @theorem/automerge-editorjs (`PageSession`, `mountPage`,
// `pageCapabilities`, `blockView`, `marksOf`, `outline`, `checkedFlags`), editorjs-cn
// (`createEditorJsController`, `Editorcn`, `BubbleMenu`, `InsertMenu`, `BlockHandle`, `KeyboardShortcuts`),
// `@/lib/pages/editorcn-owner` (`pageOwner`), `@/lib/pages/note-markdown` (`pageFromMarkdown`), and
// `@/components/chat/composer-projection` (`projectComposerBlock`).
//
// Native React block editing over an in-memory Automerge `theorem.page` for surfaces whose storage contract
// carries a Markdown string (JSON Canvas 1.0 inline `text` nodes and Theorem-backed workspace document views).
// Real `.md` files use the terminal IDE (`edamame`); this surface edits structured blocks and projects through
// the Markdown adapter only on authored local/undo/redo edits, never writing on initial mount or disk sync.
import EditorJS from '@editorjs/editorjs'
import {
  PageSession,
  blockView,
  checkedFlags,
  createBlock,
  marksOf,
  mountPage,
  outline,
  pageCapabilities,
} from '@theorem/automerge-editorjs'
import type { PageBinding, PageDocument } from '@theorem/automerge-editorjs'
import * as A from '@automerge/automerge'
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
import {
  BLOCK_SEPARATOR,
  projectComposerBlock,
} from '@/components/chat/composer-projection'
import { NOTE_ICONS } from '@/components/notes/page/block-icons'
import {
  NOTE_MARKS,
  noteVariants,
} from '@/components/notes/page/note-page-editor'
import { noteValidateLink } from '@/components/notes/page/page-link-api'
import { pageOwner } from '@/lib/pages/editorcn-owner'
import type { PageOwner } from '@/lib/pages/editorcn-owner'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import { pageFromMarkdown } from '@/lib/pages/note-markdown'
import { cn } from '@/lib/utils'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'

const CAPABILITIES = pageCapabilities(
  registrationJson,
)

/** Projects a structured `PageDocument` back through the provider/canvas Markdown adapter. */
export function markdownFromStructuredPage(doc: PageDocument): string {
  const ordered = outline(doc).ordered
  const parts: string[] = []
  for (const [id] of ordered) {
    const view = blockView(doc, id)
    if (view.trashed) continue
    const marks = marksOf(doc, id).map((m) => ({
      start: m.start,
      end: m.end,
      mark: m.name,
      value: m.value,
    }))
    if (view.kind === 'callout') {
      const tone = String(view.attrs.tone ?? 'note').toUpperCase()
      const inner = projectComposerBlock({
        kind: 'paragraph',
        text: view.text,
        marks,
        attrs: {},
      }).text
      const lines = inner ? inner.split('\n').map((l) => `> ${l}`) : ['>']
      parts.push([`> [!${tone}]`, ...lines].join('\n'))
      continue
    }
    if (view.kind === 'toggle') {
      const summary = projectComposerBlock({
        kind: 'paragraph',
        text: view.text,
        marks,
        attrs: {},
      }).text
      parts.push(`> [!toggle]- ${summary}`)
      continue
    }
    if (view.kind === 'math') {
      parts.push(`$$\n${view.text}\n$$`)
      continue
    }
    if (view.kind === 'mermaid') {
      parts.push(`\`\`\`mermaid\n${view.text}\n\`\`\``)
      continue
    }
    if (view.kind === 'checklist') {
      const flags = checkedFlags(view)
      const lines = view.text.split('\n')
      parts.push(
        lines
          .map((line, i) => `- [${flags[i] ? 'x' : ' '}] ${line}`)
          .join('\n'),
      )
      continue
    }
    parts.push(
      projectComposerBlock({
        kind: view.kind,
        text: view.text,
        marks,
        attrs: view.attrs,
      }).text,
    )
  }
  return parts.join(BLOCK_SEPARATOR)
}

function hydrateStructuredPage(markdown: string): PageDocument {
  let doc = pageFromMarkdown('structured-surface', markdown, CAPABILITIES)
  if (outline(doc).ordered.length === 0) {
    doc = A.change(doc, (draft) => {
      createBlock(
        draft,
        newBlockId(),
        { kind: 'paragraph', text: '' },
        null,
        { at: 'last' },
      )
    })
  }
  return doc
}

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
  const readOnlyRef = useRef(readOnly)
  useLayoutEffect(() => {
    onBodyRef.current = onBody
    readOnlyRef.current = readOnly
  })

  const [externalEpoch, setExternalEpoch] = useState(0)
  const [controller, setController] = useState<EditorJsController>()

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

    const session = new PageSession(hydrateStructuredPage(lastBodyRef.current))
    const localOwner = pageOwner({
      session,
      capabilities: CAPABILITIES,
      ...(readOnlyRef.current ? { readOnly: 'This document is read-only.' } : {}),
    })
    ownerRef.current = localOwner

    void (async () => {
      const mounted = await mountPage({
        session,
        holder: element,
        EditorJS: EditorJS,
        readOnly: readOnlyRef.current,
        capabilities: CAPABILITIES,
        editorConfig: {
          placeholder: readOnlyRef.current ? '' : 'Type / for blocks',
          inlineToolbar: false,
        },
      })
      if (abort.signal.aborted) {
        mounted.destroy()
        localOwner.dispose()
        return
      }
      binding = mounted
      bindingRef.current = mounted
      localOwner.bind(mounted)
      // Sync readOnly if it changed while Editor.js was booting.
      if (readOnlyRef.current !== readOnly) {
        await mounted.setReadOnly(readOnlyRef.current)
      }

      stopChange = session.onChange((change) => {
        if (
          change.origin !== 'local' &&
          change.origin !== 'undo' &&
          change.origin !== 'redo'
        ) {
          return
        }
        const projected = markdownFromStructuredPage(session.doc)
        if (projected !== lastBodyRef.current) {
          lastBodyRef.current = projected
          onBodyRef.current(projected)
        }
      })

      made = createEditorJsController({
        editor: mounted.editor as unknown as EditorJsLike,
        holder: element,
        documentId: 'structured-surface',
        marks: NOTE_MARKS,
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
            localOwner.insert(
              kind,
              { ...(data ?? {}) },
              { after, replace },
            ),
          )
        },
      })
      setController(made)
    })()

    return () => {
      abort.abort()
      stopChange?.()
      made?.dispose()
      setController(undefined)
      if (binding !== null) {
        binding.flush()
        localOwner.bind(null)
        binding.destroy()
      }
      bindingRef.current = null
      ownerRef.current = null
      localOwner.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalEpoch])

  useEffect(() => {
    const active = bindingRef.current
    if (!active) return
    void active.setReadOnly(readOnly)
  }, [readOnly])

  return (
    <div
      data-structured-blocks=""
      className={cn('theorem-note note-engine relative', className)}
      onBlurCapture={() => bindingRef.current?.flush()}
    >
      <div ref={holderRef} />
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
