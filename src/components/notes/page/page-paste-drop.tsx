// SOURCING: DOM ClipboardEvent & DragEvent over NotePageEditor's holder, uploadFile + retainUpload
// (lib/theorem/imports & lib/theorem/uploads), createWeblinkObject + embedPath (lib/theorem/notes-index/media),
// ./page-paste-plan (what a paste means) and ./page-paste-write (what it writes).
import { outline } from '@theorem/automerge-editorjs'
import type { PageBinding } from '@theorem/automerge-editorjs'
import { useCallback, useEffect, useRef, useState } from 'react'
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
import { COPIED_TYPE, copiedFrom, decodeCopied, encodeCopied } from './page-paste-copy'
import {
  acrossOf,
  acrossSpecs,
  clipboardHasFiles,
  decidePaste,
  focusedBlockOf,
  placementOf,
} from './page-paste-plan'
import {
  deleteAcross,
  endOfText,
  pasteAcross,
  pasteBlocks,
  pasteInline,
  pasteRich,
  pasteLink,
  placeMarkdownFile,
  placeUploaded,
  specsEditorJs,
  specsHtml,
  specsPlainText,
  writeUploaded,
} from './page-paste-write'
import type { Placed } from './page-paste-write'
import { usePasteUrlChoice } from './page-paste-url'

export interface PasteDropDeps {
  readonly projectId?: string
  readonly upload?: (projectId: string, file: File) => Promise<string>
  readonly createWeblink?: (url: string) => Promise<MediaObject>
}

const EXCLUDED_SURFACE = 'input, textarea, select, [data-note-find-bar], [role="dialog"]'

function ownEditorOf(holder: HTMLElement): HTMLElement | null {
  return holder.querySelector<HTMLElement>(':scope > .codex-editor')
}

/** True when `node` belongs to `holder` itself and not to a nested transclusion or editor inside it. */
function inOwnHolder(holder: HTMLElement, node: Node | null): boolean {
  if (node === null || !holder.contains(node)) return false
  const el = node instanceof Element ? node : node.parentElement
  if (el === null) return false
  if ((el.closest('.note-engine__holder') ?? holder) !== holder) return false
  const ownEngine = holder.closest('[data-note-engine]')
  const nodeEngine = el.closest('[data-note-engine]')
  if (ownEngine !== null && nodeEngine !== null && nodeEngine !== ownEngine) return false
  const ownCodex = ownEditorOf(holder)
  if (ownCodex !== null && (el.closest('.codex-editor') ?? ownCodex) !== ownCodex) return false
  return true
}

function isExcludedElement(holder: HTMLElement, el: Element | null): boolean {
  if (el === null) return false
  if (el.closest(EXCLUDED_SURFACE) != null) return true
  const ownRoot = holder.closest('[data-note-engine]') ?? holder
  const elEngine = el.closest('[data-note-engine]')
  if (elEngine !== null && elEngine !== ownRoot) return true
  const elHolder = el.closest('.note-engine__holder')
  if (elHolder !== null && elHolder !== holder) return true
  const ownCodex = ownEditorOf(holder)
  const elCodex = el.closest('.codex-editor')
  if (ownCodex !== null && elCodex !== null && elCodex !== ownCodex) return true
  return false
}

function selectionInHolder(holder: HTMLElement): boolean {
  const domSel = holder.ownerDocument.getSelection()
  return (
    domSel !== null &&
    inOwnHolder(holder, domSel.anchorNode) &&
    inOwnHolder(holder, domSel.focusNode)
  )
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
    if (hit && inOwnHolder(holder, hit) && hit.dataset.id) return hit.dataset.id
  }
  const focused = controller?.getState().focusedBlockId
  if (focused) return focused
  const ordered = outline(doc.session.doc).ordered
  return ordered.at(-1)?.[0] ?? null
}

/** The blocks Editor.js marked as selected (a drag across blocks marks the first and the last). */
function markedBlocks(holder: HTMLElement | null): string[] {
  if (holder === null) return []
  return Array.from(
    holder.querySelectorAll<HTMLElement>('.ce-block--selected[data-id]'),
    (element) => (inOwnHolder(holder, element) ? (element.dataset.id ?? '') : ''),
  ).filter((id) => id !== '')
}

export function usePagePasteDrop({
  note,
  holderRef,
  documentRef,
  bindingRef,
  controller,
  deps,
  pageDeps,
}: {
  note: Note
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  bindingRef?: RefObject<PageBinding | null>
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

  /** Places the caret cleanly after a cross-block mutation and clears any Editor.js block selection state. */
  const focusPlaced = useCallback(
    (doc: NotePageDocument, anchor: string | null, explicitOffset?: number) => {
      const place = () => {
        const holder = holderRef.current
        if (holder !== null && !holder.isConnected) return
        if (bindingRef !== undefined) {
          const binding = bindingRef.current
          if (binding === null) return
          const blocks = (
            binding.editor as
              | {
                  blocks?: {
                    getBlocksCount?: () => number
                    getBlockByIndex?: (index: number) => { id: string } | undefined
                  }
                }
              | undefined
          )?.blocks
          if (typeof blocks?.getBlocksCount !== 'function' || typeof blocks.getBlockByIndex !== 'function') {
            return
          }
          if (anchor === null) {
            if (blocks.getBlocksCount() > 0) binding.editor.caret?.setToBlock(0)
            return
          }
          // Calling Editor.js's setToBlock clears BlockSelection's cached selected state before setting caret.
          const count = blocks.getBlocksCount()
          let index = -1
          for (let i = 0; i < count; i += 1) {
            if (blocks.getBlockByIndex(i)?.id === anchor) {
              index = i
              break
            }
          }
          if (index >= 0) binding.editor.caret?.setToBlock(index)
          const offset = explicitOffset ?? endOfText(doc, anchor) ?? 0
          binding.setCaret(anchor, offset)
          return
        }
        const offset = explicitOffset ?? endOfText(doc, anchor)
        if (controller && anchor && offset !== null) {
          controller.focus({
            kind: 'caret',
            documentId: note.documentId,
            revision: controller.getState().revision,
            unit: 'utf16',
            at: { blockId: anchor, offset },
          })
        }
      }
      place()
      // If Editor.js finishes drawing asynchronously (e.g. mocked/deferred redraws), ensure caret still lands.
      setTimeout(place, 0)
    },
    [bindingRef, controller, holderRef, note.documentId],
  )

  const handlePasteData = useCallback(
    (
      clipboardData: DataTransfer,
      target: EventTarget | null,
      stop: () => void,
    ) => {
      const doc = documentRef.current
      if (!doc || !note.editable) return
      // A paste into a field of the page (a table cell, a caption, an address box) or nested editor belongs to it.
      const holder = holderRef.current
      const into = target instanceof Element ? target : (target instanceof Node ? target.parentElement : null)
      if (holder ? isExcludedElement(holder, into) : into?.closest(EXCLUDED_SURFACE) != null) return
      const plain = clipboardData.getData('text/plain')
      const html = clipboardData.getData('text/html')
      const files = Array.from(clipboardData.files)
      // Excel, Word and PowerPoint put a picture of the copy beside its text: the text is what was meant.
      if (files.length > 0 && clipboardHasFiles({ files: files.length, plain, html })) {
        stop()
        void handleFiles(
          files,
          targetBlockForDrop(holderRef.current, controller, doc),
        )
        return
      }
      const selection = controller?.captureSelection()
      const eventBlockId = into?.closest<HTMLElement>('.ce-block[data-id]')?.dataset.id ?? null
      const focusedId =
        focusedBlockOf(selection) ??
        controller?.getState().focusedBlockId ??
        eventBlockId
      const types = Array.from(clipboardData.types as readonly string[] | undefined ?? [])
      let vscodeMode: string | undefined
      if (types.includes('vscode-editor-data')) {
        try {
          const mode = (JSON.parse(clipboardData.getData('vscode-editor-data')) as { mode?: unknown }).mode
          vscodeMode = typeof mode === 'string' ? mode : ''
        } catch {
          vscodeMode = ''
        }
      }
      const own = types.includes('application/x-editor-js')
      // What the page itself copied is pasted back as it was (kinds, ticks, cells, marks), not as the clipboard's markup;
      // what is in that type is checked first, for any page may have put it there.
      const copied = types.includes(COPIED_TYPE)
        ? (decodeCopied(clipboardData.getData(COPIED_TYPE), doc.capabilities) ?? undefined)
        : undefined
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
      const caretAfter = (last: string | null, explicitOffset?: number) => {
        const offset = explicitOffset ?? endOfText(doc, last)
        if (controller && last && offset !== null && selection) {
          // The blocks are drawn first; the caret goes into the last one once it is.
          setTimeout(() => {
            if (holderRef.current !== null && !holderRef.current.isConnected) return
            controller.focus({
              kind: 'caret',
              documentId: selection.documentId,
              revision: controller.getState().revision,
              unit: 'utf16',
              at: { blockId: last, offset },
            })
          }, 0)
        } else if (last !== null) {
          focusPlaced(doc, last, explicitOffset)
        }
      }
      if (across !== null) {
        if (decision.kind === 'noop') {
          stop()
          return
        }
        const specs = acrossSpecs(decision, plain)
        if (specs.length === 0) return
        stop()
        setPasteError(undefined)
        const placed = pasteAcross(doc, across, specs)
        settled(placed, null)
        if ('anchor' in placed) focusPlaced(doc, placed.anchor, placed.offset)
        return
      }
      if (decision.kind === 'noop') {
        stop()
        return
      }
      if (decision.kind === 'native') return
      stop()
      setPasteError(undefined)
      if (decision.kind === 'blocks') {
        const after =
          decision.after ??
          targetBlockForDrop(holderRef.current, controller, doc)
        const placed = pasteBlocks(doc, decision.specs, after, decision.over)
        settled(placed, after)
        if ('anchor' in placed && selection?.kind === 'caret') caretAfter(placed.anchor, placed.offset)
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
    [controller, documentRef, focusPlaced, handleFiles, holderRef, note.editable],
  )

  const onPasteCapture = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const holder = holderRef.current
      if (holder && event.target instanceof Node && !inOwnHolder(holder, event.target)) return
      handlePasteData(event.clipboardData, event.target, () => {
        event.preventDefault()
        event.stopPropagation()
      })
    },
    [handlePasteData, holderRef],
  )

  /**
   * A copy or a cut over blocks: what it holds is read before the editor acts on it (a cut takes the blocks away), and
   * put on the clipboard in a type of our own beside what the editor puts there, which the next paste reads back.
   */
  const copying = useRef<string | null>(null)
  const onCopyCapture = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const doc = documentRef.current
      const holder = holderRef.current
      copying.current = null
      if (!doc || !holder) return
      if (event.target instanceof Node && !inOwnHolder(holder, event.target)) return
      const into = event.target instanceof Element ? event.target : (event.target instanceof Node ? event.target.parentElement : null)
      if (isExcludedElement(holder, into)) return
      bindingRef?.current?.flush()
      const specs = copiedFrom(
        doc.session.doc,
        doc.capabilities,
        acrossOf(controller?.captureSelection(), markedBlocks(holder)),
      )
      copying.current = specs === null ? null : encodeCopied(specs)
    },
    [bindingRef, controller, documentRef, holderRef],
  )
  const onCopy = useCallback((event: ClipboardEvent<HTMLDivElement>) => {
    const copied = copying.current
    copying.current = null
    if (copied !== null) event.clipboardData.setData(COPIED_TYPE, copied)
  }, [])

  /**
   * Handles cross-block cut (`Cmd+X`) directly through `PageSession`: puts our typed blocks + plain/HTML
   * onto the clipboard, removes only what was selected while preserving unselected nested children, and
   * stops Editor.js's async `handleCommandX` (which duplicates empty paragraphs when cutting all blocks).
   */
  const runAcrossCut = useCallback(
    (clipboardData: DataTransfer | null, target: EventTarget | null, stop: () => void): boolean => {
      const doc = documentRef.current
      const holder = holderRef.current
      if (!doc || !holder || !note.editable) return false
      const into = target instanceof Element ? target : (target instanceof Node ? target.parentElement : null)
      if (isExcludedElement(holder, into)) return false
      const marked = markedBlocks(holder)
      const selInHolder = selectionInHolder(holder)
      const selection = selInHolder ? controller?.captureSelection() : null
      const across = acrossOf(selection, marked)
      if (across === null) return false
      bindingRef?.current?.flush()
      const specs = copiedFrom(doc.session.doc, doc.capabilities, across, {
        includeTailSubtree: false,
      })
      if (clipboardData !== null && specs !== null) {
        const encoded = encodeCopied(specs)
        if (encoded !== null) clipboardData.setData(COPIED_TYPE, encoded)
        clipboardData.setData('text/plain', specsPlainText(specs))
        clipboardData.setData('text/html', specsHtml(specs))
        clipboardData.setData('application/x-editor-js', specsEditorJs(specs))
      }
      stop()
      setPasteError(undefined)
      const placed = deleteAcross(doc, across)
      settled(placed, null)
      if ('anchor' in placed) focusPlaced(doc, placed.anchor, placed.offset)
      return true
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bindingRef, controller, documentRef, focusPlaced, holderRef, note.editable],
  )

  const onCutCapture = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const holder = holderRef.current
      if (holder && event.target instanceof Node && !inOwnHolder(holder, event.target)) return
      const handled = runAcrossCut(event.clipboardData, event.target, () => {
        event.preventDefault()
        event.stopPropagation()
        event.nativeEvent.stopPropagation()
      })
      if (!handled) onCopyCapture(event)
    },
    [holderRef, onCopyCapture, runAcrossCut],
  )

  // Editor.js binds `keydown`, `copy`, and `cut` on `document` (and clears DOM ranges when selecting whole
  // blocks, leaving `event.target === document.body`). Capturing on `window` lets us handle cross-block Cut,
  // Backspace, Delete, typing, and body-targeted Copy/Paste over `.ce-block--selected` in one atomic undo step
  // before Editor.js can delete nested children or synthesize duplicate empty blocks.
  useEffect(() => {
    const holder = holderRef.current
    const win = holder?.ownerDocument.defaultView
    if (!holder || !win) return

    const belongsToHolder = (target: EventTarget | null): boolean => {
      if (holder.closest('[inert]') !== null || holder.getClientRects().length === 0) return false
      const el = target instanceof Element ? target : (target instanceof Node ? target.parentElement : null)
      if (isExcludedElement(holder, el)) return false
      const doc = holder.ownerDocument
      const active = doc.activeElement
      if (active !== null && isExcludedElement(holder, active)) return false
      const ownRoot = holder.closest('[data-note-engine]') ?? holder
      if (target instanceof Node && ownRoot.contains(target)) {
        return active === null || ownRoot.contains(active) || active.contains(ownRoot)
      }
      if (target === win || (target instanceof Node && target.contains(ownRoot))) {
        return active === null || ownRoot.contains(active) || active.contains(ownRoot)
      }
      return false
    }

    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!note.editable || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const isDelete = event.key === 'Backspace' || event.key === 'Delete'
      const isChar = event.key.length === 1
      if (!isDelete && !isChar) return
      const doc = documentRef.current
      if (!doc || !belongsToHolder(event.target)) return
      const marked = markedBlocks(holder)
      const selInHolder = selectionInHolder(holder)
      const selection = selInHolder ? controller?.captureSelection() : null
      const across = acrossOf(selection, marked)
      if (across === null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      bindingRef?.current?.flush()
      setPasteError(undefined)
      const placed = isDelete
        ? deleteAcross(doc, across)
        : pasteAcross(doc, across, [{ kind: 'paragraph', text: event.key }])
      settled(placed, null)
      if ('anchor' in placed) focusPlaced(doc, placed.anchor, placed.offset)
    }

    const onWindowCut = (event: globalThis.ClipboardEvent) => {
      if (!belongsToHolder(event.target)) return
      runAcrossCut(event.clipboardData, event.target, () => {
        event.preventDefault()
        event.stopImmediatePropagation()
      })
    }

    const onWindowCopy = (event: globalThis.ClipboardEvent) => {
      // Events inside `holder` are already handled by React's `onCopyCapture`/`onCopy`.
      if (event.target instanceof Node && inOwnHolder(holder, event.target)) return
      if (!belongsToHolder(event.target)) return
      const doc = documentRef.current
      const marked = markedBlocks(holder)
      if (!doc || marked.length === 0) return
      bindingRef?.current?.flush()
      const specs = copiedFrom(doc.session.doc, doc.capabilities, { kind: 'blocks', ids: marked })
      const encoded = specs === null ? null : encodeCopied(specs)
      if (encoded !== null) event.clipboardData?.setData(COPIED_TYPE, encoded)
    }

    const onWindowPaste = (event: globalThis.ClipboardEvent) => {
      if (event.target instanceof Node && inOwnHolder(holder, event.target)) return
      if (!belongsToHolder(event.target) || !event.clipboardData) return
      if (markedBlocks(holder).length === 0) return
      handlePasteData(event.clipboardData, event.target, () => {
        event.preventDefault()
        event.stopImmediatePropagation()
      })
    }

    win.addEventListener('keydown', onWindowKeyDown, true)
    win.addEventListener('cut', onWindowCut, true)
    win.addEventListener('copy', onWindowCopy, true)
    win.addEventListener('paste', onWindowPaste, true)
    return () => {
      win.removeEventListener('keydown', onWindowKeyDown, true)
      win.removeEventListener('cut', onWindowCut, true)
      win.removeEventListener('copy', onWindowCopy, true)
      win.removeEventListener('paste', onWindowPaste, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bindingRef, controller, documentRef, focusPlaced, handlePasteData, holderRef, note.editable, runAcrossCut])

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
    onCutCapture,
    onCopy,
    onDragOver,
    onDropCapture,
    element,
  }
}
