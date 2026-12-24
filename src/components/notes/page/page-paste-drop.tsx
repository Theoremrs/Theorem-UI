// SOURCING: DOM ClipboardEvent & DragEvent over NotePageEditor's holder, uploadFile + retainUpload
// (lib/theorem/imports & lib/theorem/uploads), createWeblinkObject + embedPath (lib/theorem/notes-index/media),
// ./page-paste-plan (what a paste means) and ./page-paste-write (what it writes).
import { outline } from '@theorem/automerge-editorjs'
import { useCallback, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent, RefObject } from 'react'
import type { EditorJsController } from 'editorjs-cn/controller'
import { useActiveProject } from '@/components/shell/projects'
import { describeError } from '@/lib/theorem/client'
import { uploadFile } from '@/lib/theorem/imports'
import type { Note } from '@/lib/theorem/notes'
import { createWeblinkObject } from '@/lib/theorem/notes-index/media'
import type { MediaObject } from '@/lib/theorem/notes-index/media'
import { retainUpload } from '@/lib/theorem/uploads'
import type {
  EngineDocumentDeps,
  NoteEngineDocument as NotePageDocument,
} from '../engine/document'
import { editPageNote } from './page-edit'
import { copiedFrom, recallCopy, rememberCopy } from './page-paste-copy'
import {
  acrossOf,
  acrossSpecs,
  clipboardHasFiles,
  decidePaste,
  focusedBlockOf,
  placementOf,
  selectedSpan,
} from './page-paste-plan'
import {
  endOfText,
  pasteAcross,
  pasteBlocks,
  pasteInline,
  pasteRich,
  pasteLink,
  placeMarkdownFile,
  placeUploaded,
  writeUploaded,
} from './page-paste-write'
import type { Placed } from './page-paste-write'
import { usePasteUrlChoice } from './page-paste-url'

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

/** The blocks Editor.js marked as selected (a drag across blocks marks the first and the last). */
function markedBlocks(holder: HTMLElement | null): string[] {
  return Array.from(
    holder?.querySelectorAll<HTMLElement>('.ce-block--selected[data-id]') ?? [],
    (element) => element.dataset.id ?? '',
  ).filter((id) => id !== '')
}

export function usePagePasteDrop({
  note,
  holderRef,
  documentRef,
  controller,
  deps,
  pageDeps,
}: {
  note: Note
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  controller: EditorJsController | undefined
  deps?: PasteDropDeps
  /** How the note's page is opened when it must be written to without an editor (`editPageNote`). */
  pageDeps?: EngineDocumentDeps
}) {
  const { project } = useActiveProject()
  const projectId = deps?.projectId ?? project?.projectId
  // Every file still uploading, so the status names all of them, not only the last one started.
  const [uploading, setUploading] = useState<readonly string[]>([])
  const [pasteError, setPasteError] = useState<string>()
  const runUpload =
    deps?.upload ??
    (async (pid: string, file: File) => {
      const { uploadId } = await uploadFile(pid, file)
      await retainUpload(uploadId)
      return uploadId
    })

  const url = usePasteUrlChoice({
    holderRef,
    documentRef,
    createWeblink: deps?.createWeblink ?? createWeblinkObject,
    report: setPasteError,
  })

  /** The anchor a result leaves, showing its refusal when it has one. */
  const settled = (placed: Placed, then: string | null): string | null => {
    if ('error' in placed) {
      setPasteError(placed.error)
      return then
    }
    return placed.anchor
  }

  /** The upload of a note no editor shows now, written to the note itself; the person is told if it cannot be. */
  const placeInClosedNote = async (file: File, uploadId: string, cursor: string | null) => {
    try {
      return await editPageNote(
        note.documentId,
        'insert uploaded file',
        (session, capabilities) => writeUploaded(session, capabilities, file, uploadId, cursor),
        pageDeps,
      )
    } catch (cause) {
      setPasteError(`${file.name}: ${describeError(cause)}`)
      return cursor
    }
  }

  const handleFiles = useCallback(
    async (files: readonly File[], anchorBlockId: string | null) => {
      const doc = documentRef.current
      if (!doc || !note.editable) return
      setPasteError(undefined)
      let cursor = anchorBlockId
      for (const file of files) {
        if (placementOf(file, doc.capabilities) === 'markdown') {
          cursor = settled(await placeMarkdownFile(doc, file, cursor), cursor)
          continue
        }
        if (!projectId) {
          setPasteError('Pick a project before adding files.')
          return
        }
        setUploading((names) => [...names, file.name])
        try {
          const uploadId = await runUpload(projectId, file)
          // The page may have changed while the file travelled: it goes where the line now is. When the note
          // was closed meanwhile it is written to without the editor, so the file is never lost.
          cursor =
            documentRef.current === doc
              ? settled(placeUploaded(doc, file, uploadId, cursor), cursor)
              : await placeInClosedNote(file, uploadId, cursor)
        } catch (cause) {
          setPasteError(`${file.name}: ${describeError(cause)}`)
        } finally {
          setUploading((names) => {
            const at = names.indexOf(file.name)
            return at < 0
              ? names
              : [...names.slice(0, at), ...names.slice(at + 1)]
          })
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documentRef, note.editable, projectId, runUpload],
  )

  const onPasteCapture = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const doc = documentRef.current
      if (!doc || !note.editable) return
      // A paste into a field of the page (a table cell, a caption, an address box) belongs to the field.
      const into = event.target instanceof Element ? event.target : null
      if (into?.closest('input, textarea, select') != null) return
      const plain = event.clipboardData.getData('text/plain')
      const html = event.clipboardData.getData('text/html')
      const files = Array.from(event.clipboardData.files)
      // Excel, Word and PowerPoint put a picture of the copy beside its text: the text is what was meant.
      if (files.length > 0 && clipboardHasFiles({ files: files.length, plain, html })) {
        event.preventDefault()
        event.stopPropagation()
        void handleFiles(
          files,
          targetBlockForDrop(holderRef.current, controller, doc),
        )
        return
      }
      const selection = controller?.captureSelection()
      const eventBlockId =
        (event.target as Element | null)?.closest<HTMLElement>(
          '.ce-block[data-id]',
        )?.dataset.id ?? null
      const focusedId =
        focusedBlockOf(selection) ??
        controller?.getState().focusedBlockId ??
        eventBlockId
      const types = Array.from(event.clipboardData.types as readonly string[] | undefined ?? [])
      let vscodeMode: string | undefined
      if (types.includes('vscode-editor-data')) {
        try {
          const mode = (JSON.parse(event.clipboardData.getData('vscode-editor-data')) as { mode?: unknown }).mode
          vscodeMode = typeof mode === 'string' ? mode : ''
        } catch {
          vscodeMode = ''
        }
      }
      const own = types.includes('application/x-editor-js')
      // What the page itself copied is pasted back as it was (kinds, ticks, cells, marks), not as the clipboard's markup.
      const copied = recallCopy(own ? event.clipboardData.getData('application/x-editor-js') : plain) ?? undefined
      // A selection that spans blocks (dragged across them) is replaced by what is pasted, as one step.
      const marked = markedBlocks(holderRef.current)
      const across = own && copied === undefined ? null : acrossOf(selection, marked)
      const decision = decidePaste({
        plain,
        html,
        ...(vscodeMode === undefined ? {} : { vscodeMode }),
        own,
        ...(copied === undefined ? {} : { copied }),
        selection: across === null ? selection : null,
        focusedId:
          across === null
            ? focusedId
            : across.kind === 'range'
              ? across.from.blockId
              : (across.ids[0] ?? focusedId),
        page: doc.session.doc,
        capabilities: doc.capabilities,
      })
      // The caret belongs after what was pasted, so typing goes on from there.
      const caretAfter = (last: string | null) => {
        const offset = endOfText(doc, last)
        if (controller && last && offset !== null && selection) {
          // The blocks are drawn first; the caret goes into the last one once it is.
          setTimeout(() => {
            controller.focus({
              kind: 'caret',
              documentId: selection.documentId,
              revision: controller.getState().revision,
              unit: 'utf16',
              at: { blockId: last, offset },
            })
          }, 0)
        }
      }
      if (across !== null) {
        const specs = acrossSpecs(decision, plain)
        if (specs.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        setPasteError(undefined)
        const placed = pasteAcross(doc, across, specs)
        settled(placed, null)
        if ('anchor' in placed) caretAfter(placed.anchor)
        return
      }
      if (decision.kind === 'native') return
      event.preventDefault()
      event.stopPropagation()
      setPasteError(undefined)
      if (decision.kind === 'blocks') {
        const after =
          decision.after ??
          targetBlockForDrop(holderRef.current, controller, doc)
        const placed = pasteBlocks(doc, decision.specs, after, decision.over)
        settled(placed, after)
        if ('anchor' in placed && selection?.kind === 'caret') caretAfter(placed.anchor)
        return
      }
      const caretAt = selection?.kind === 'caret' ? selection.at.offset : null
      if (decision.kind === 'inline') {
        setPasteError(pasteInline(doc, decision, caretAt))
        return
      }
      if (decision.kind === 'rich') {
        setPasteError(pasteRich(doc, decision, caretAt))
        return
      }
      const geom =
        decision.kind === 'link'
          ? ((selection ? controller?.geometry(selection) : null) ??
            holderRef.current
              ?.querySelector(
                `.ce-block[data-id="${CSS.escape(decision.blockId)}"]`,
              )
              ?.getBoundingClientRect())
          : undefined
      const outcome = pasteLink(doc, decision, caretAt)
      if (outcome.error !== undefined) setPasteError(outcome.error)
      else if (outcome.choice) {
        url.offer({
          ...outcome.choice,
          rect: { left: geom?.left ?? 24, bottom: geom?.bottom ?? 24 },
        })
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, documentRef, handleFiles, holderRef, note.editable],
  )

  /**
   * A copy or a cut: what it holds is read before the editor acts on it (a cut takes the blocks away), and kept as
   * blocks once the clipboard says what it holds, to be found again by that.
   */
  const copying = useRef<ReturnType<typeof copiedFrom>>(null)
  const onCopyCapture = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const doc = documentRef.current
      copying.current = null
      if (!doc) return
      const into = event.target instanceof Element ? event.target : null
      if (into?.closest('input, textarea, select') != null) return
      const selection = controller?.captureSelection()
      copying.current = copiedFrom(
        doc.session.doc,
        acrossOf(selection, markedBlocks(holderRef.current)),
        selectedSpan(selection),
      )
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, documentRef, holderRef],
  )
  const onCopy = useCallback((event: ClipboardEvent<HTMLDivElement>) => {
    const copied = copying.current
    copying.current = null
    if (copied === null) return
    // The editor puts its own data on the clipboard after this handler (it listens on the document): what the
    // clipboard says is read once it has, by the listener that follows its own.
    const type = event.nativeEvent.type
    const finish = (after: Event) => {
      const data = (after as globalThis.ClipboardEvent).clipboardData
      const own = data?.getData('application/x-editor-js') ?? ''
      rememberCopy(own || data?.getData('text/plain') || window.getSelection()?.toString() || '', copied)
    }
    document.addEventListener(type, finish, { once: true })
    setTimeout(() => document.removeEventListener(type, finish), 0)
  }, [])

  const onDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!note.editable) return
      const types = Array.from(event.dataTransfer.types)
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
      const files = Array.from(event.dataTransfer.files)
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

  const element = (
    <>
      {uploading.length > 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          Uploading {uploading.join(', ')}…
        </p>
      )}
      {pasteError !== undefined && (
        <p role="alert" className="text-xs text-error-ink">
          {pasteError}
        </p>
      )}
      {url.element}
    </>
  )

  return {
    onPasteCapture,
    onCopyCapture,
    onCopy,
    onDragOver,
    onDropCapture,
    element,
  }
}
