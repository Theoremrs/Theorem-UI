// SOURCING: React (useReducer, useLayoutEffect, ResizeObserver) over the writing-view state machine (./writing-view); assistant-ui's composer text and composer.send event. CDF 1.3 C13-10: the same live editor throughout, so the caret, selection, undo stack, IME session and attachments survive every switch.
import { useAuiEvent, useAuiState } from '@assistant-ui/react'
import {
  useCallback,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { caretRect } from '@/lib/caret-rect'
import type { RefObject } from 'react'
import {
  INITIAL_WRITING_VIEW,
  compactLineBudget,
  writingViewReducer,
} from './writing-view'

const EDITOR = '.theorem-composer-engine'
const REDACTOR = '.codex-editor__redactor'

function focusEditor(track: HTMLElement | null, then?: () => void) {
  requestAnimationFrame(() => {
    const editor = track?.querySelector<HTMLElement>(EDITOR)
    if (editor && !editor.contains(editor.ownerDocument.activeElement)) {
      // The draft's tab stop follows its last prose or CodeMirror selection.
      const target =
        editor.querySelector<HTMLElement>(
          '[contenteditable="true"][tabindex="0"]',
        ) ?? editor
      target.focus({ preventScroll: true })
    }
    then?.()
  })
}

/** A page scrollbar coming or going, and no more, may pass for the same width. */
const SAME_WIDTH_PX = 24

type Reading = { text: string; width: number }

/**
 * Whether the draft grew because someone wrote in it. A window, sidebar or
 * pane changing size rewraps the same words, often through widths no one sees,
 * and must never take a person from their conversation into the writing view.
 */
export function grewByWriting(last: Reading | null, now: Reading): boolean {
  if (!last) return true
  return (
    now.text !== last.text && Math.abs(now.width - last.width) <= SAME_WIDTH_PX
  )
}

/**
 * How far to scroll so the caret sits between the pinned header and toolbar:
 * 0 while it already does, so a short draft stays at the top of the page.
 */
export function caretScrollDelta(
  caret: { top: number; bottom: number },
  visible: { top: number; bottom: number },
): number {
  if (caret.bottom > visible.bottom) return caret.bottom - visible.bottom
  if (caret.top < visible.top) return caret.top - visible.top
  return 0
}

/** Brings a caret below or above the writing view's visible page into it. */
function revealCaret(shell: HTMLElement | null, track: HTMLElement | null) {
  const viewport = shell?.closest<HTMLElement>('.appearance-thread-viewport')
  if (!shell || !viewport || !track) return
  const caret = caretRect(track)
  if (!caret) {
    // The person had clicked elsewhere: the editor puts its caret back a
    // moment after it takes focus. Follow that once, and only if it comes soon.
    const placed = new AbortController()
    document.addEventListener(
      'selectionchange',
      () => {
        if (!caretRect(track)) return
        placed.abort()
        revealCaret(shell, track)
      },
      { signal: AbortSignal.any([placed.signal, AbortSignal.timeout(500)]) },
    )
    return
  }
  const page = viewport.getBoundingClientRect()
  const height = (selector: string) =>
    shell.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0
  viewport.scrollTop += caretScrollDelta(caret, {
    top: page.top + height('[data-composer-writing-header]') + 8,
    bottom: page.bottom - height('.appearance-composer-toolbar') - 24,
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
  const lastReading = useRef<Reading | null>(null)
  const draftText = useAuiState((s) => s.composer.text)
  const empty = draftText.trim().length === 0
  useLayoutEffect(() => {
    if (empty)
      dispatch({ type: 'measured', empty, overBudget: false, composing: false })
  }, [empty])

  // Measure before paint, so a draft past its budget is never shown clipped
  // or with a scrollbar of its own: it becomes the writing view instead.
  //
  // The line count can only change when the editor's height changes, which the
  // observer reports (the editor, its blocks and the track), so a keystroke
  // does not run this effect: it is not keyed on the draft text. A swapped editor
  // (a new `key` on the composer) is found by watching the track's structure, and
  // its box and blocks are observed in turn. A change the observer reports lands
  // before the frame is painted, and is committed synchronously so a pasted long
  // draft never shows one clipped frame.
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver === 'undefined') return
    let editor: HTMLElement | null = null
    let redactor: HTMLElement | null = null
    let blocks = new Set<HTMLElement>()
    const measure = (fromObserver: boolean) => {
      if (editor === null || redactor === null || state.view === 'excerpt')
        return
      const lineHeight =
        Number.parseFloat(window.getComputedStyle(editor).lineHeight) || 24
      let height = 0
      for (const child of redactor.children) {
        if (
          child instanceof HTMLElement &&
          child.classList.contains('ce-block')
        )
          height += child.offsetHeight
      }
      const contentLines = Math.max(1, Math.round(height / lineHeight))
      const viewport = shellRef.current?.closest<HTMLElement>(
        '.appearance-thread-viewport',
      )
      const nextBudget = compactLineBudget(
        lineBudget,
        viewport?.clientHeight ?? window.innerHeight,
        lineHeight,
      )
      const reading = {
        text: redactor.innerText,
        width: track.clientWidth,
      }
      const written = grewByWriting(lastReading.current, reading)
      // Until the store has the first words, an empty draft is no reading: a
      // paste reaches the page before it, and must still count as writing.
      lastReading.current = empty ? null : reading
      const commit = () => {
        setLines(contentLines)
        setBudget(nextBudget)
        if (!empty) {
          dispatch({
            type: 'measured',
            overBudget: written && contentLines > nextBudget,
            empty,
            composing: composingRef.current,
          })
        }
      }
      if (fromObserver) flushSync(commit)
      else commit()
    }
    const observer = new ResizeObserver(() => measure(true))
    observer.observe(track)
    // Editor.js keeps its blocks under the redactor, which can mount after the
    // composer holder. Its toolbar and toolboxes do not count as draft lines.
    const follow = () => {
      const nextEditor = track.querySelector<HTMLElement>(EDITOR)
      const nextRedactor =
        nextEditor?.querySelector<HTMLElement>(REDACTOR) ?? null
      const next = new Set<HTMLElement>(
        nextRedactor?.querySelectorAll<HTMLElement>(':scope > .ce-block') ?? [],
      )
      let changed = nextRedactor !== redactor || nextEditor !== editor
      if (nextEditor !== editor) {
        if (editor) observer.unobserve(editor)
        if (nextEditor) observer.observe(nextEditor)
        editor = nextEditor
      }
      redactor = nextRedactor
      for (const block of blocks)
        if (!next.has(block)) {
          observer.unobserve(block)
          changed = true
        }
      for (const block of next)
        if (!blocks.has(block)) {
          observer.observe(block)
          changed = true
        }
      blocks = next
      return changed
    }
    follow()
    measure(false)
    const structure = new MutationObserver((records) => {
      // Only the editor and what holds it matter; text edits inside a block do not.
      const relevant = records.some(
        (record) =>
          redactor === null ||
          !redactor.isConnected ||
          record.target.contains(redactor),
      )
      if (relevant && follow()) measure(true)
    })
    structure.observe(track, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      structure.disconnect()
    }
  }, [trackRef, shellRef, lineBudget, empty, state.view])

  useAuiEvent('composer.send', () => dispatch({ type: 'sent' }))

  // Entering the writing view lays the draft at the top of the page, or as far
  // down as the caret needs, the caret where it was; leaving it docks the composer at the foot again.
  const previousView = useRef(state.view)
  useLayoutEffect(() => {
    const was = previousView.current
    previousView.current = state.view
    if (was === state.view) return
    const shell = shellRef.current
    if (state.view === 'full') {
      shell?.scrollIntoView({ block: 'start', behavior: 'instant' })
      focusEditor(trackRef.current, () => revealCaret(shell, trackRef.current))
    } else if (was === 'full') {
      const viewport = shell?.closest<HTMLElement>(
        '.appearance-thread-viewport',
      )
      if (viewport) viewport.scrollTop = viewport.scrollHeight
      // A new chat has more below its composer; keep the composer in view.
      shell?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      if (state.view === 'compact') focusEditor(trackRef.current)
      // Focus moves to the way back in, never to the page.
      else
        requestAnimationFrame(() =>
          trackRef.current
            ?.querySelector<HTMLElement>(
              '[data-composer-long-draft-excerpt] button',
            )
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
