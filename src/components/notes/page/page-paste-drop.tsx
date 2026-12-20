// SOURCING: DOM ClipboardEvent & DragEvent over NotePageEditor's holder, uploadFile + retainUpload
// (lib/theorem/imports & lib/theorem/uploads), createWeblinkObject + embedPath (lib/theorem/notes-index/media),
// and importNoteBlocks (lib/pages/note-markdown).
import { blockView, outline } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageSession,
} from '@theorem/automerge-editorjs'
import { useCallback, useEffect, useState } from 'react'
import type {
  ClipboardEvent,
  DragEvent,
  RefObject,
} from 'react'
import type { EditorJsController } from 'editorjs-cn/controller'
import { useActiveProject } from '@/components/shell/projects'
import { Button } from '@/components/ui/button'
import {
  linkHref,
  markExpand,
  newBlockId,
} from '@/lib/pages/markdown-blocks'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { importNoteBlocks } from '@/lib/pages/note-markdown'
import { describeError } from '@/lib/theorem/client'
import { EMBED_LANGUAGE } from '@/lib/theorem/embeds'
import { uploadFile } from '@/lib/theorem/imports'
import type { Note } from '@/lib/theorem/notes'
import {
  createWeblinkObject,
  embedPath,
} from '@/lib/theorem/notes-index/media'
import type { MediaObject } from '@/lib/theorem/notes-index/media'
import { retainUpload } from '@/lib/theorem/uploads'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'
import { noteHrefForTarget } from './page-link-api'

const BARE_URL = /^https?:\/\/[^\s]+$/i
const LITERAL_KINDS = new Set(['code', 'math', 'mermaid'])

function isEmptyTextLine(
  capabilities: PageCapabilities,
  view: { kind: string; text: string; trashed: boolean } | undefined,
): boolean {
  return (
    view !== undefined &&
    !view.trashed &&
    capabilities.kinds.get(view.kind)?.textBearing === true &&
    view.text.trim() === ''
  )
}

/** True when plain pasted text carries multi-block or block-level Markdown syntax. */
export function looksLikeStructuredMarkdown(text: string): boolean {
  if (text.includes('\n\n') || text.includes('\r\n\r\n')) return true
  return /^(#{1,6}\s|```|~~~|>\s|[-*+]\s|\d+\.\s|---\s*$|\|.+\||\$\$)/m.test(
    text,
  )
}

/**
 * Inserts `specs` (and any nested children + marks) into a live `PageSession` inside a batch,
 * optionally trashing an empty `replaceBlockId`. Returns the inserted top-level block IDs.
 */
export function insertBlockSpecsInSession(
  session: PageSession,
  specs: readonly BlockSpec[],
  capabilities: PageCapabilities,
  options: {
    parent: string | null
    after: string | null
    replace?: string | null
  },
): string[] {
  const insertedTop: string[] = []
  const writeList = (
    list: readonly BlockSpec[],
    parent: string | null,
    initialAfter: string | null,
  ) => {
    let prev = initialAfter
    for (const spec of list) {
      const id = newBlockId()
      session.createBlock(
        id,
        {
          kind: spec.kind,
          text: spec.text,
          ...(spec.attrs ? { attrs: { ...spec.attrs } } : {}),
        },
        parent,
        prev === null ? { at: 'first' } : { at: 'after', block: prev },
      )
      for (const mark of spec.marks ?? []) {
        const value =
          mark.mark === 'link' ? (linkHref(mark.value) ?? null) : true
        if (value === null || mark.end <= mark.start) continue
        session.setMark(
          id,
          mark.start,
          mark.end,
          mark.mark,
          value,
          markExpand(capabilities, spec.kind, mark.mark),
        )
      }
      if (spec.children?.length) {
        writeList(spec.children, id, null)
      }
      if (parent === options.parent) insertedTop.push(id)
      prev = id
    }
  }

  writeList(specs, options.parent, options.after)
  if (options.replace) {
    session.trashBlock(options.replace)
  }
  return insertedTop
}

export interface PastedUrlChoice {
  readonly blockId: string
  readonly url: string
  readonly from: number
  readonly to: number
  readonly rect: { left: number; bottom: number }
}

export interface PasteDropDeps {
  readonly projectId?: string
  readonly upload?: (projectId: string, file: File) => Promise<string>
  readonly createWeblink?: (url: string) => Promise<MediaObject>
}

function targetBlockForDrop(
  holder: HTMLElement | null,
  controller: EditorJsController | undefined,
  doc: NotePageDocument,
  clientX?: number,
  clientY?: number,
): string | null {
  if (
    holder &&
    typeof clientX === 'number' &&
    typeof clientY === 'number' &&
    typeof document.elementFromPoint === 'function'
  ) {
    const hit = document
      .elementFromPoint(clientX, clientY)
      ?.closest<HTMLElement>('.ce-block[data-id]')
    if (hit && holder.contains(hit) && hit.dataset.id) return hit.dataset.id
  }
  const focused = controller?.getState().focusedBlockId
  if (focused) return focused
  const ordered = outline(doc.session.doc).ordered
  return ordered.at(-1)?.[0] ?? null
}

export function usePagePasteDrop({
  note,
  holderRef,
  documentRef,
  controller,
  deps,
}: {
  note: Note
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  controller: EditorJsController | undefined
  deps?: PasteDropDeps
}) {
  const { project } = useActiveProject()
  const projectId = deps?.projectId ?? project?.projectId
  const [uploadingFile, setUploadingFile] = useState<string>()
  const [pasteError, setPasteError] = useState<string>()
  const [urlChoice, setUrlChoice] = useState<PastedUrlChoice>()
  const [savingWeblink, setSavingWeblink] = useState(false)

  const runUpload =
    deps?.upload ??
    (async (pid: string, file: File) => {
      const { uploadId } = await uploadFile(pid, file)
      await retainUpload(uploadId)
      return uploadId
    })

  const makeWeblink = deps?.createWeblink ?? createWeblinkObject

  // Typing or pressing Escape dismisses the pasted-URL choice and keeps the plain link.
  useEffect(() => {
    const holder = holderRef.current
    if (!urlChoice || !holder) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Shift' || event.key === 'Meta' || event.key === 'Control' || event.key === 'Alt')
        return
      setUrlChoice(undefined)
    }
    holder.addEventListener('keydown', onKey)
    return () => holder.removeEventListener('keydown', onKey)
  }, [holderRef, urlChoice])

  const handleFiles = useCallback(
    async (files: readonly File[], anchorBlockId: string | null) => {
      const doc = documentRef.current
      if (!doc || !note.editable) return
      setPasteError(undefined)
      let cursor = anchorBlockId

      for (const file of files) {
        const isMarkdown =
          file.name.toLowerCase().endsWith('.md') ||
          file.type === 'text/markdown'
        if (isMarkdown) {
          const markdown = await file.text()
          const specs = importNoteBlocks(markdown, doc.capabilities)
          if (specs.length === 0) continue
          let lastId = cursor
          doc.owner.edit('import markdown file', (session) => {
            const view = cursor ? blockView(session.doc, cursor) : undefined
            const replace =
              cursor && isEmptyTextLine(doc.capabilities, view) ? cursor : null
            const created = insertBlockSpecsInSession(
              session,
              specs,
              doc.capabilities,
              {
                parent: view?.parent ?? null,
                after: cursor,
                replace,
              },
            )
            lastId = created.at(-1) ?? cursor
          })
          cursor = lastId
          continue
        }

        if (!projectId) {
          setPasteError('Pick a project before adding files.')
          return
        }
        setUploadingFile(file.name)
        try {
          const upload_id = await runUpload(projectId, file)
          const isImage =
            file.type.startsWith('image/') &&
            doc.capabilities.kinds.has('image')
          const canAttach = doc.capabilities.kinds.has('attachment')
          const view = cursor ? blockView(doc.session.doc, cursor) : undefined
          const replace =
            cursor && isEmptyTextLine(doc.capabilities, view) ? cursor : null

          if (isImage || canAttach) {
            const inserted = doc.owner.insert(
              isImage ? 'image' : 'attachment',
              isImage ? { upload_id } : { upload_id, name: file.name },
              { after: cursor, replace },
            )
            if (inserted.status === 'accepted') {
              cursor = inserted.blockId
            }
          } else {
            const embedId = newBlockId()
            const embedJson = JSON.stringify({
              kind: 'file',
              id: upload_id,
              title: file.name,
              ...(file.type ? { mime: file.type } : {}),
            })
            const result = doc.owner.edit('insert uploaded file', (session) => {
              session.createBlock(
                embedId,
                {
                  kind: 'code',
                  text: embedJson,
                  attrs: { language: EMBED_LANGUAGE },
                },
                view?.parent ?? null,
                cursor === null
                  ? { at: 'first' }
                  : { at: 'after', block: cursor },
              )
              if (replace) session.trashBlock(replace)
            })
            if (result.status === 'accepted') {
              cursor = embedId
            }
          }
        } catch (cause) {
          setPasteError(`${file.name}: ${describeError(cause)}`)
        } finally {
          setUploadingFile(undefined)
        }
      }
    },
    [documentRef, note.editable, projectId, runUpload],
  )

  const onPasteCapture = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const doc = documentRef.current
      if (!doc || !note.editable) return
      const files = Array.from(event.clipboardData?.files ?? [])
      if (files.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        const anchor = targetBlockForDrop(
          holderRef.current,
          controller,
          doc,
        )
        void handleFiles(files, anchor)
        return
      }

      const plain = event.clipboardData?.getData('text/plain') ?? ''
      const html = event.clipboardData?.getData('text/html') ?? ''
      const trimmed = plain.trim()
      if (!trimmed) return

      const eventBlockId =
        (event.target as Element | null)?.closest<HTMLElement>(
          '.ce-block[data-id]',
        )?.dataset.id ?? null
      const selection = controller?.captureSelection()
      const focusedId =
        selection?.kind === 'caret'
          ? selection.at.blockId
          : selection?.kind === 'range'
            ? selection.start.blockId
            : (controller?.getState().focusedBlockId ?? eventBlockId)
      const focusedKind = focusedId
        ? blockView(doc.session.doc, focusedId).kind
        : 'paragraph'
      if (LITERAL_KINDS.has(focusedKind)) return

      // Bare URL paste: turn into a link immediately and offer Weblink / Bookmark choices.
      if (BARE_URL.test(trimmed) && focusedId) {
        if (
          selection?.kind === 'range' &&
          selection.start.blockId === selection.end.blockId &&
          selection.end.offset > selection.start.offset
        ) {
          event.preventDefault()
          event.stopPropagation()
          const start = selection.start.offset
          const end = selection.end.offset
          doc.owner.edit('paste link on selection', (session) => {
            const max = blockView(session.doc, focusedId).text.length
            const s = Math.min(start, max)
            const e = Math.min(end, max)
            if (e > s)
              session.setMark(focusedId, s, e, 'link', trimmed, 'none')
          })
          return
        }

        event.preventDefault()
        event.stopPropagation()
        const geom =
          (selection ? controller?.geometry(selection) : null) ??
          holderRef.current
            ?.querySelector(`.ce-block[data-id="${CSS.escape(focusedId)}"]`)
            ?.getBoundingClientRect()
        let pastedFrom = 0
        let pastedTo = trimmed.length
        const res = doc.owner.edit('paste link', (session) => {
          const text = blockView(session.doc, focusedId).text
          const caretOffset =
            selection?.kind === 'caret'
              ? Math.min(selection.at.offset, text.length)
              : text.length
          pastedFrom = caretOffset
          pastedTo = caretOffset + trimmed.length
          session.insertText(focusedId, caretOffset, trimmed)
          session.setMark(
            focusedId,
            pastedFrom,
            pastedTo,
            'link',
            trimmed,
            'none',
          )
        })
        if (res.status === 'accepted') {
          setUrlChoice({
            blockId: focusedId,
            url: trimmed,
            from: pastedFrom,
            to: pastedTo,
            rect: {
              left: geom?.left ?? 24,
              bottom: geom?.bottom ?? 24,
            },
          })
        }
        return
      }

      // Structured multi-block Markdown paste (when clipboard carries plain Markdown, not rich HTML).
      if (!html && looksLikeStructuredMarkdown(plain)) {
        const specs = importNoteBlocks(plain, doc.capabilities)
        if (
          specs.length > 1 ||
          (specs.length === 1 && specs[0]!.kind !== 'paragraph')
        ) {
          event.preventDefault()
          event.stopPropagation()
          const targetId =
            focusedId ?? targetBlockForDrop(holderRef.current, controller, doc)
          doc.owner.edit('paste markdown', (session) => {
            const view = targetId
              ? blockView(session.doc, targetId)
              : undefined
            const replace =
              targetId && isEmptyTextLine(doc.capabilities, view)
                ? targetId
                : null
            insertBlockSpecsInSession(
              session,
              specs,
              doc.capabilities,
              {
                parent: view?.parent ?? null,
                after: targetId,
                replace,
              },
            )
          })
        }
      }
    },
    [controller, documentRef, handleFiles, holderRef, note.editable],
  )

  const onDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!note.editable) return
      const types = Array.from(event.dataTransfer?.types ?? [])
      if (types.includes('Files')) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }
    },
    [note.editable],
  )

  const onDropCapture = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      const doc = documentRef.current
      if (!doc || !note.editable) return
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (files.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      const anchor = targetBlockForDrop(
        holderRef.current,
        controller,
        doc,
        event.clientX,
        event.clientY,
      )
      void handleFiles(files, anchor)
    },
    [controller, documentRef, handleFiles, holderRef, note.editable],
  )

  const convertUrlToBookmark = useCallback(() => {
    const doc = documentRef.current
    const current = urlChoice
    if (!doc || !current || !doc.capabilities.kinds.has('bookmark')) return
    setUrlChoice(undefined)
    const view = blockView(doc.session.doc, current.blockId)
    const onlyUrl = view.text.trim() === current.url
    if (onlyUrl) {
      doc.owner.insert(
        'bookmark',
        { url: current.url },
        { after: current.blockId, replace: current.blockId },
      )
    } else {
      doc.owner.edit('convert pasted link to bookmark', (session) => {
        const now = blockView(session.doc, current.blockId)
        if (now.text.slice(current.from, current.to) === current.url) {
          session.deleteText(
            current.blockId,
            current.from,
            current.to - current.from,
          )
        }
        const bookmarkId = newBlockId()
        session.createBlock(
          bookmarkId,
          { kind: 'bookmark', text: '', attrs: { url: current.url } },
          now.parent,
          { at: 'after', block: current.blockId },
        )
      })
    }
  }, [documentRef, urlChoice])

  const convertUrlToWeblink = useCallback(async () => {
    const doc = documentRef.current
    const current = urlChoice
    if (!doc || !current) return
    setSavingWeblink(true)
    setPasteError(undefined)
    try {
      const created = await makeWeblink(current.url)
      const targetPath =
        embedPath(created.embed)?.replace(/\.md$/, '') ??
        created.embed.replace(/^!\[\[|\]\]$/g, '')
      const display = targetPath.split('/').at(-1) || current.url
      const href = noteHrefForTarget(targetPath)
      doc.owner.edit('save pasted link as Weblink', (session) => {
        const now = blockView(session.doc, current.blockId)
        const stands = now.text.slice(current.from, current.to) === current.url
        const at = stands ? current.from : now.text.length
        if (stands) {
          session.deleteText(
            current.blockId,
            current.from,
            current.to - current.from,
          )
        }
        session.insertText(current.blockId, at, display)
        session.setMark(
          current.blockId,
          at,
          at + display.length,
          'link',
          href,
          'none',
        )
      })
      setUrlChoice(undefined)
    } catch (cause) {
      setPasteError(describeError(cause))
    } finally {
      setSavingWeblink(false)
    }
  }, [documentRef, makeWeblink, urlChoice])

  const canBookmark =
    documentRef.current?.capabilities.kinds.has('bookmark') ?? false

  const element = (
    <>
      {uploadingFile !== undefined && (
        <p role="status" className="text-xs text-muted-foreground">
          Uploading {uploadingFile}…
        </p>
      )}
      {pasteError !== undefined && (
        <p role="alert" className="text-xs text-error-ink">
          {pasteError}
        </p>
      )}
      {urlChoice !== undefined && (
        <div
          role="group"
          aria-label="Pasted link"
          data-url-choice=""
          data-editorcn-chrome=""
          className="ec-popover fixed z-50 flex items-center gap-1 p-1 text-xs"
          style={{
            left: Math.max(8, urlChoice.rect.left),
            top: Math.max(8, urlChoice.rect.bottom + 6),
          }}
        >
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setUrlChoice(undefined)}
          >
            Link
          </Button>
          {canBookmark && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={convertUrlToBookmark}
            >
              Bookmark
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={savingWeblink}
            onClick={() => void convertUrlToWeblink()}
          >
            {savingWeblink ? 'Saving…' : 'Weblink'}
          </Button>
        </div>
      )}
    </>
  )

  return {
    onPasteCapture,
    onDragOver,
    onDropCapture,
    element,
  }
}
