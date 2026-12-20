// SOURCING: `mountPage` and the binding's session (packages/automerge-editorjs),
// the open page of ./document, and the Notes surface's own save status and
// leave-page flush (lib/theorem/notes).
//
// This is the Notes editor mounted on the Automerge page: a real note's blocks,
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
import { mountPage } from '@theorem/automerge-editorjs'
import type { PageBinding } from '@theorem/automerge-editorjs'
import { describeError } from '@/lib/theorem/client'
import {
  noteKey,
  noteLibraryKey,
  onLeavePage,
  useNoteStatus,
} from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { cn } from '@/lib/utils'
import { openEngineDocument } from './document'
import type { EngineDocumentDeps } from './document'

/** Where a pane's caret and scroll were, so opening the note again finds them. */
interface PanePlace {
  readonly block: string
  /** UTF-16 offset in the block's text. */
  readonly caret: number
  readonly scrollTop: number
}

const places = new Map<string, PanePlace>()

/** The scroll container a note is drawn in (note-panel.tsx). */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>('[data-note-scroll]')
}

/**
 * The caret the binding reports, with the page's scroll. Read through the
 * binding rather than the DOM: it knows which block and offset the page holds,
 * including a tool that draws its own surface.
 */
function placeOf(binding: PageBinding, holder: HTMLElement): PanePlace | null {
  const caret = binding.caret()
  if (caret === null) return null
  return {
    block: caret.block,
    caret: caret.index,
    scrollTop: scrollerOf(holder)?.scrollTop ?? 0,
  }
}

/** Put a pane's caret and scroll back, once the note is drawn. */
function restore(
  binding: PageBinding,
  holder: HTMLElement,
  place: PanePlace,
): void {
  binding.setCaret(place.block, place.caret)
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
  const [opening, setOpening] = useState<
    'loading' | 'ready' | { failure: string }
  >('loading')
  const failure = typeof opening === 'object' ? opening.failure : undefined
  const [attempt, setAttempt] = useState(0)
  const key = paneKey ?? note.documentId

  useEffect(() => {
    const element = holder.current
    if (element === null) return
    // Editor.js paints editable blocks before it binds Enter. During that
    // gap a browser line break would merge two paragraphs into one block.
    element.inert = true
    setOpening('loading')
    // Read through a call: the cleanup that sets it runs outside this closure,
    // so a narrowed local (or a narrowed property) would not describe it.
    const state = { cancelled: false }
    const abandoned = () => state.cancelled
    let binding: PageBinding | null = null
    let release: (() => void) | null = null
    let stopLeave: (() => void) | null = null
    let stopCommitted: (() => void) | null = null

    void (async () => {
      try {
        const document = await openEngineDocument(note.documentId, deps)
        if (abandoned()) return
        release = document.retain()
        binding = await mountPage({
          session: document.session,
          holder: element,
          EditorJS,
          editorConfig: { placeholder: 'Type / for blocks' },
          // A note is a tree: the binding draws a block's children as indented
          // rows of this same page (one document, one undo stack, one outbox).
          indent: 24,
        })
        if (abandoned()) {
          // The pane went away while Editor.js was mounting: this mount is
          // nobody's, so it must not stay on screen or keep the page open.
          binding.destroy()
          binding = null
          await release()
          release = null
          return
        }
        // Leaving the page asks the sync core for one cycle, as the note surface
        // does. The binding writes what the DOM still holds first (Editor.js
        // reports typing late), then the document's flush carries those
        // authored changes; a page that goes away loses nothing by not waiting
        // for the authority here.
        stopLeave = onLeavePage((reason) => {
          binding?.flush()
          return reason === 'settle' ? document.settle() : document.flush()
        }, note.documentId)
        element.inert = false
        const place = places.get(key)
        if (place !== undefined && onScreen(element))
          restore(binding, element, place)
        // The note's own projection and title follow the blocks now committed, and
        // so do the library's title, recent ordering and search rows.
        stopCommitted = document.onCommitted(() => {
          void queryClient.invalidateQueries({
            queryKey: noteKey(note.documentId),
          })
          void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
        })
        setOpening('ready')
      } catch (error) {
        if (abandoned()) return
        // A read-only projection is not a writable session. A failed first
        // load has no sync state to override the default Saved indicator.
        useNoteStatus.getState().set(note.documentId, 'error')
        setOpening({ failure: describeError(error, 'document') })
      }
    })()

    return () => {
      state.cancelled = true
      stopLeave?.()
      stopCommitted?.()
      if (binding !== null) {
        const place = placeOf(binding, element)
        if (place !== null) places.set(key, place)
        // The last keystrokes are the page's before the outbox is asked to
        // carry them: the binding writes what the DOM holds, then the release
        // below flushes the document those changes were appended to.
        binding.flush()
        binding.destroy()
      }
      void release?.()
    }
    // One editor per note per pane; a new note or pane mounts a new one.
  }, [key, note.documentId, deps, queryClient, attempt])

  return (
    <div
      className={cn('theorem-note note-engine', className)}
      data-note-engine=""
      aria-busy={opening === 'loading'}
    >
      <div
        ref={holder}
        className="note-engine__holder"
        hidden={failure !== undefined}
      />
      {failure !== undefined && (
        <div role="alert" className="px-3 py-1 text-xs text-error-ink">
          {failure} This note is read-only until the editor opens.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      )}
      {failure !== undefined && fallback}
    </div>
  )
}
