// SOURCING: the contract's link DOM (`a.note-link`, `a[href^="/notes/"]`) read with event delegation on the pane's wrapper, so the editor lane's files stay theirs; useNotesWorkspace.openFrom for where a modifier opens a note, usePeek for the hover card and the modal, and the person's peek settings (commands/notes-prefs)
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useAnchors } from '../commands/anchors'
import { useNotesPrefs } from '../commands/notes-prefs'
import { useNotesWorkspace } from '../notes-workspace-state'
import { linkTargetOf } from './link-target'
import { keepCard, releaseCard, usePeek } from './peek-state'

/** How long a press must last to open the modal, and how far it may drift. */
const LONG_PRESS_MS = 500
const DRIFT_PX = 8

/**
 * A pane's wrapper: marks the pane (`data-note-pane`) and gives the note
 * links inside it their behaviour: a click opens where its modifiers say
 * (Mod a tab, Mod+Alt a split, Mod+Alt+Shift a window; a pinned pane's own
 * click opens a tab), resting on one shows the peek card, and a long press
 * opens the editable modal.
 */
export function NoteLinks({
  paneId,
  children,
}: {
  paneId?: string
  children: ReactNode
}) {
  const hovered = useRef<HTMLElement | undefined>(undefined)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  )
  const press = useRef<{
    timer: ReturnType<typeof setTimeout>
    x: number
    y: number
    fired: boolean
  }>(undefined)

  // A pending hover or long press ends with the pane.
  useEffect(
    () => () => {
      clearTimeout(hoverTimer.current)
      clearTimeout(press.current?.timer)
    },
    [],
  )

  const stopHover = () => {
    clearTimeout(hoverTimer.current)
    hovered.current = undefined
  }
  const endPress = () => {
    if (press.current) clearTimeout(press.current.timer)
  }

  return (
    <div
      data-note-pane={paneId}
      className="relative h-full"
      onClickCapture={(event) => {
        if (press.current?.fired) {
          press.current = undefined
          event.preventDefault()
          event.stopPropagation()
          return
        }
        const link = linkTargetOf(event.target as Element)
        if (!link || event.button !== 0) return
        // A link to nothing yet, or to several things, is the editor's to handle.
        if (link.resolved !== 'true') return
        event.preventDefault()
        event.stopPropagation()
        stopHover()
        usePeek.getState().hideCard()
        if (link.fragment)
          useAnchors.getState().request(link.documentId, link.fragment)
        useNotesWorkspace.getState().openFrom(link.documentId, event, paneId)
      }}
      onPointerOver={(event) => {
        const link = linkTargetOf(event.target as Element)
        if (!link || link.resolved !== 'true' || event.pointerType === 'touch')
          return
        keepCard()
        if (hovered.current === link.anchor) return
        stopHover()
        const { peekOnHover, peekDelayMs } = useNotesPrefs.getState()
        if (!peekOnHover) return
        hovered.current = link.anchor
        hoverTimer.current = setTimeout(
          () =>
            usePeek
              .getState()
              .showCard(
                { documentId: link.documentId, fragment: link.fragment },
                link.anchor,
              ),
          peekDelayMs,
        )
      }}
      onPointerOut={(event) => {
        const leaving = hovered.current
        if (!leaving || leaving.contains(event.relatedTarget as Node | null))
          return
        stopHover()
        releaseCard()
      }}
      onPointerDown={(event) => {
        const link = linkTargetOf(event.target as Element)
        if (!link || event.button !== 0 || link.resolved !== 'true') return
        endPress()
        press.current = {
          x: event.clientX,
          y: event.clientY,
          fired: false,
          timer: setTimeout(() => {
            if (!press.current) return
            press.current.fired = true
            stopHover()
            usePeek
              .getState()
              .openModal(
                { documentId: link.documentId, fragment: link.fragment },
                link.anchor,
              )
          }, LONG_PRESS_MS),
        }
      }}
      onPointerMove={(event) => {
        const held = press.current
        if (
          held &&
          !held.fired &&
          Math.hypot(event.clientX - held.x, event.clientY - held.y) > DRIFT_PX
        ) {
          endPress()
          press.current = undefined
        }
      }}
      onPointerUp={() => {
        endPress()
        // A fired press leaves its flag for the click that follows it.
        if (press.current && !press.current.fired) press.current = undefined
      }}
      onPointerCancel={() => {
        endPress()
        press.current = undefined
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') usePeek.getState().hideCard()
      }}
    >
      {children}
    </div>
  )
}

/** Opens the modal on the note link the cursor or focus is in; false when there is none. */
export function peekFocusedLink() {
  const selection = window.getSelection()?.anchorNode
  const link = linkTargetOf(
    document.activeElement instanceof HTMLAnchorElement
      ? document.activeElement
      : (selection?.parentElement ?? null),
  )
  if (!link || link.resolved !== 'true') return false
  usePeek
    .getState()
    .openModal(
      { documentId: link.documentId, fragment: link.fragment },
      link.anchor,
    )
  return true
}
