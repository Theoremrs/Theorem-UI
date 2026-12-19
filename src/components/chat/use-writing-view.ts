// SOURCING: React (useReducer, useLayoutEffect, ResizeObserver) over the writing-view state machine (./writing-view); assistant-ui's composer text and composer.send event. CDF 1.3 C13-10: the same live editor throughout, so the caret, selection, undo stack, IME session and attachments survive every switch.
import { useAuiEvent, useAuiState } from '@assistant-ui/react'
import { useCallback, useLayoutEffect, useReducer, useRef, useState } from 'react'
import type { RefObject } from 'react'
import {
  INITIAL_WRITING_VIEW,
  compactLineBudget,
  writingViewReducer,
} from './writing-view'

/** The editable surface inside the editor track, either composer engine. */
const EDITABLE = '.ProseMirror, .theorem-composer-engine'

function focusEditor(track: HTMLElement | null) {
  requestAnimationFrame(() => {
    track
      ?.querySelector<HTMLElement>('[contenteditable="true"], textarea, input')
      ?.focus({ preventScroll: true })
  })
}

/**
 * Drives the composer between compact, writing view and excerpt. `lines` is
 * the draft's visual line count, kept for the header and the excerpt.
 */
export function useWritingView({
  shellRef,
  trackRef,
  lineBudget,
}: {
  shellRef: RefObject<HTMLElement | null>
  trackRef: RefObject<HTMLElement | null>
  lineBudget: number
}) {
  const [state, dispatch] = useReducer(writingViewReducer, INITIAL_WRITING_VIEW)
  const [lines, setLines] = useState(0)
  const [budget, setBudget] = useState(lineBudget)
  const composingRef = useRef(false)
  const draftText = useAuiState((s) => s.composer.text)
  const empty = draftText.trim().length === 0

  // Measure before paint, so a draft past its budget is never shown clipped
  // or with a scrollbar of its own: it becomes the writing view instead.
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      if (state.view === 'excerpt') return
      const editable = track.querySelector<HTMLElement>(EDITABLE) ?? track
      const style = window.getComputedStyle(editable)
      const lineHeight = Number.parseFloat(style.lineHeight) || 24
      const padding =
        (Number.parseFloat(style.paddingTop) || 0) +
        (Number.parseFloat(style.paddingBottom) || 0)
      const contentLines = Math.max(
        1,
        Math.round(
          (Array.from(editable.children).reduce(
            (sum, child) => sum + (child as HTMLElement).offsetHeight,
            0,
          ) || editable.scrollHeight - padding) / lineHeight,
        ),
      )
      const viewport = shellRef.current?.closest<HTMLElement>(
        '.appearance-thread-viewport',
      )
      const nextBudget = compactLineBudget(
        lineBudget,
        viewport?.clientHeight ?? window.innerHeight,
        lineHeight,
      )
      setLines(contentLines)
      setBudget(nextBudget)
      dispatch({
        type: 'measured',
        overBudget: contentLines > nextBudget,
        empty,
        composing: composingRef.current,
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    const editable = track.querySelector(EDITABLE)
    if (editable) observer.observe(editable)
    return () => observer.disconnect()
  }, [trackRef, shellRef, lineBudget, empty, draftText, state.view])

  useAuiEvent('composer.send', () => dispatch({ type: 'sent' }))

  // Entering the writing view lays the draft at the top of the page, the
  // caret where it was; leaving it docks the composer at the foot again.
  const previousView = useRef(state.view)
  useLayoutEffect(() => {
    const was = previousView.current
    previousView.current = state.view
    if (was === state.view) return
    const shell = shellRef.current
    if (state.view === 'full') {
      shell?.scrollIntoView({ block: 'start', behavior: 'instant' })
      focusEditor(trackRef.current)
    } else if (was === 'full') {
      const viewport = shell?.closest<HTMLElement>('.appearance-thread-viewport')
      if (viewport) viewport.scrollTop = viewport.scrollHeight
      if (state.view === 'compact') focusEditor(trackRef.current)
      // Focus moves to the way back in, never to the page.
      else
        requestAnimationFrame(() =>
          trackRef.current
            ?.querySelector<HTMLElement>('[data-composer-long-draft-excerpt] button')
            ?.focus({ preventScroll: true }),
        )
    }
  }, [state.view, shellRef, trackRef])

  const expand = useCallback(
    () => dispatch({ type: 'expand', composing: composingRef.current }),
    [],
  )
  const returnToChat = useCallback(
    () =>
      dispatch({
        type: 'return',
        overBudget: lines > budget,
        composing: composingRef.current,
      }),
    [lines, budget],
  )

  return {
    view: state.view,
    lines,
    draftText,
    expand,
    returnToChat,
    toggle: state.view === 'full' ? returnToChat : expand,
    compositionHandlers: {
      onCompositionStart: () => {
        composingRef.current = true
      },
      onCompositionEnd: () => {
        composingRef.current = false
        dispatch({ type: 'compositionEnd' })
      },
    },
  }
}
