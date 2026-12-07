// SOURCING: `mountEditorJs` and the binding's session (packages/loro-editorjs),
// the registry-derived tools of ./tools, the open document of ./document, and
// the Notes surface's own save status and leave-page flush (lib/theorem/notes).
//
// This is the Notes editor mounted on the Document Engine: a real note's blocks,
// edited through the binding and committed as incremental bytes. It draws in the
// same place and with the same classes the Markdown editor did (`theorem-note`,
// the page's own className), so the Notes port's layout is preserved -- the
// reading column, the margins and the type come from the sheet's
// `[data-note-engine]` rules, which mirror the prose rules beside them.
//
// A pane keeps its place: the block the caret was in, its offset and the page's
// scroll are remembered per pane key and put back when the note is opened again.
import EditorJS from '@editorjs/editorjs'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { EditorBridge } from '@theorem/loro-editorjs'
import {
  caretOffsets,
  mountEditorJs,
  setCaretOffset,
} from '@theorem/loro-editorjs'
import { noteKey, onLeavePage } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { cn } from '@/lib/utils'
import { openEngineDocument } from './document'
import type { EngineDocumentDeps } from './document'
import { nativeProjectionHost } from './native-tools'
import { useReferenceLookup } from './reference-lookup'
import { nativeToolsFor } from './tools'

/** Where a pane's caret and scroll were, so opening the note again finds them. */
interface PanePlace {
  readonly block: string
  readonly caret: number
  readonly scrollTop: number
}

const places = new Map<string, PanePlace>()

/** The scroll container a note is drawn in (note-panel.tsx). */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>('[data-note-scroll]')
}

/**
 * The caret inside `holder`, as the block it is in and its offset.
 *
 * Read from the selection rather than the focused element: the caret is what a
 * person returns to, and a block can hold it while the document's focus sits
 * elsewhere (a menu just closed, a pane was refocused).
 */
function placeOf(holder: HTMLElement): PanePlace | null {
  const selection = holder.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const anchor = selection.getRangeAt(0).startContainer
  const start = anchor.nodeType === 1 ? anchor : anchor.parentElement
  if (start === null) return null
  const element = (start as Element).closest<HTMLElement>('[data-block-id]')
  if (element === null || !holder.contains(element)) return null
  const block = element.dataset.blockId
  if (block === undefined) return null
  const offsets = caretOffsets(element)
  return {
    block,
    caret: offsets?.start ?? 0,
    scrollTop: scrollerOf(holder)?.scrollTop ?? 0,
  }
}

/** Put a pane's caret and scroll back, once the note is drawn. */
function restore(holder: HTMLElement, place: PanePlace): void {
  const element = holder.querySelector<HTMLElement>(
    `[data-block-id="${place.block}"]`,
  )
  if (element !== null) {
    element.focus()
    setCaretOffset(element, place.caret)
  }
  const scroller = scrollerOf(holder)
  if (scroller !== null) scroller.scrollTop = place.scrollTop
}

/**
 * Whether this pane is the one on screen.
 *
 * The notes workspace and the shell's dock both render every open pane and hide
 * the ones that are not in front (dockview's `defaultRenderer`), so a pane can
 * mount while nobody is looking at it. The document has one selection, so a
 * pane that is not on screen must not put the caret in itself: it would take the
 * caret from the note the person is typing in. It keeps its place for when it is
 * shown (the dock keeps these panes mounted, so nothing re-reads it on the way
 * back).
 */
export function paneOnScreen(
  style: { readonly visibility: string; readonly display: string },
  rects: number,
): boolean {
  return style.visibility !== 'hidden' && style.display !== 'none' && rects > 0
}

function onScreen(element: HTMLElement): boolean {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  if (style === undefined) return true
  return paneOnScreen(style, element.getClientRects().length)
}

/**
 * A note's blocks, in Editor.js, over the Document Engine.
 *
 * `paneKey` names the workspace pane it is in, so one note open in two panes
 * keeps two places. `deps` supplies the Documents v2 routes; the app's own are
 * used unless a caller (a component test) supplies them.
 *
 * `fallback` is drawn in the editor's place when the document cannot be opened
 * here: a Theorem deployed without the Document Engine routes answers the
 * block registration and update reads with a 404, and the note's text must
 * still be readable then, as it was before the engine.
 */
export function NoteEngineEditor({
  note,
  className,
  paneKey,
  deps,
  fallback,
}: {
  note: Note
  className?: string
  /** The workspace pane this editor answers to, for its place and its session. */
  paneKey?: string
  /** The document routes to open over; the app's own by default. */
  deps?: EngineDocumentDeps
  /** What is shown, with the failure, when the document cannot be opened. */
  fallback?: ReactNode
}) {
  const holder = useRef<HTMLDivElement>(null)
  const queryClient = useQueryClient()
  // The objects `@` offers: the same search the Notes surface reads.
  const references = useReferenceLookup()
  const [failure, setFailure] = useState<string>()
  const key = paneKey ?? note.documentId

  useEffect(() => {
    const element = holder.current
    if (element === null) return
    // Read through a call: the cleanup that sets it runs outside this closure,
    // so a narrowed local (or a narrowed property) would not describe it.
    const state = { cancelled: false }
    const abandoned = () => state.cancelled
    let bridge: EditorBridge | null = null
    let release: (() => void) | null = null
    let stopLeave: (() => void) | null = null
    let stopCommitted: (() => void) | null = null

    void (async () => {
      try {
        const document = await openEngineDocument(note.documentId, deps)
        if (abandoned()) return
        release = document.retain()
        bridge = await mountEditorJs({
          session: document.session.editor,
          holder: element,
          EditorJS: EditorJS as never,
          nativeTools: nativeToolsFor(document.session.adapter.registration, {
            references,
            // A projection block reads its source through the generated native
            // route. The revision is the sync core's accepted pointer (exact
            // decimal text, or no pin before the first record), and the
            // document's own commit event retries an answer the route could not
            // give yet. Both are read per call, never captured here: a commit
            // moves them.
            projections: nativeProjectionHost({
              documentId: document.documentId,
              revision: () => document.state().revision?.position,
              subscribe: (listener) => document.onCommitted(listener),
            }),
          }),
          editorConfig: { placeholder: 'Type / for blocks' },
          // A note is a tree: a block's children are drawn as a scoped view of
          // this same session (one document, one undo stack, one outbox), and
          // Tab/Shift+Tab move the focused block in and out of that tree.
          children: true,
          indent: true,
        })
        if (abandoned()) return
        setFailure(undefined)
        // Leaving the page asks the sync core for one cycle, as the note surface
        // does. An authored edit is already in the document's outbox (the
        // document subscribes to its own session's local commits), so a page
        // that goes away loses nothing by not waiting for the authority here.
        stopLeave = onLeavePage(() => void document.flush())
        const place = places.get(key)
        if (place !== undefined && onScreen(element)) restore(element, place)
        // The note's own projection and title follow the blocks now committed.
        stopCommitted = document.onCommitted(() => {
          void queryClient.invalidateQueries({
            queryKey: noteKey(note.documentId),
          })
        })
      } catch (error) {
        if (abandoned()) return
        setFailure(
          error instanceof Error
            ? error.message
            : 'This note could not be opened.',
        )
      }
    })()

    return () => {
      state.cancelled = true
      stopLeave?.()
      stopCommitted?.()
      if (bridge !== null) {
        const place = placeOf(element)
        if (place !== null) places.set(key, place)
        bridge.dispose()
        ;(bridge.editor as unknown as { destroy?: () => void }).destroy?.()
      }
      release?.()
    }
    // One editor per note per pane; a new note or pane mounts a new one.
  }, [key, note.documentId, deps, queryClient, references])

  return (
    <div
      className={cn('theorem-note note-engine', className)}
      data-note-engine=""
    >
      <div
        ref={holder}
        className="note-engine__holder"
        hidden={failure !== undefined && fallback !== undefined}
      />
      {failure !== undefined && (
        <p role="alert" className="px-3 py-1 text-xs text-error-ink">
          {failure}
        </p>
      )}
      {failure !== undefined && fallback}
    </div>
  )
}
