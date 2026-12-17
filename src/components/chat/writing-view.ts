// SOURCING: CDF 1.3 C13-10 (compose and send): two resting lines; a short draft grows to a line budget (initially six, or the usable height if smaller); before it would overflow it becomes a full writing view with one page scroller, the same live editor and undo stack; explicit expand, return and keyboard commands; no switch during IME composition; a long draft returned to chat shows a compact excerpt with a continue action. Owner decision 2026-12-16: the writing view, not unbounded growth.

/** compact: the chat composer. full: the writing view. excerpt: a long draft back in chat. */
export type WritingView = 'compact' | 'full' | 'excerpt'

export type WritingViewState = {
  view: WritingView
  /** The person returned a long draft to chat: do not expand it again on their behalf. */
  returnedLong: boolean
  /** The draft passed its budget during IME composition: expand when it ends. */
  pendingExpand: boolean
}

export type WritingViewEvent =
  | { type: 'measured'; overBudget: boolean; empty: boolean; composing: boolean }
  | { type: 'expand'; composing: boolean }
  | { type: 'return'; overBudget: boolean; composing: boolean }
  | { type: 'compositionEnd' }
  | { type: 'sent' }

export const INITIAL_WRITING_VIEW: WritingViewState = {
  view: 'compact',
  returnedLong: false,
  pendingExpand: false,
}

export function writingViewReducer(
  state: WritingViewState,
  event: WritingViewEvent,
): WritingViewState {
  switch (event.type) {
    case 'measured': {
      if (event.empty) return INITIAL_WRITING_VIEW
      if (state.view !== 'compact' || !event.overBudget || state.returnedLong)
        return state
      if (event.composing) return state.pendingExpand ? state : { ...state, pendingExpand: true }
      return { view: 'full', returnedLong: false, pendingExpand: false }
    }
    case 'expand':
      if (event.composing || state.view === 'full') return state
      return { view: 'full', returnedLong: false, pendingExpand: false }
    case 'return':
      if (event.composing || state.view !== 'full') return state
      return event.overBudget
        ? { view: 'excerpt', returnedLong: true, pendingExpand: false }
        : { view: 'compact', returnedLong: false, pendingExpand: false }
    case 'compositionEnd':
      if (!state.pendingExpand) return state
      return state.view === 'compact' && !state.returnedLong
        ? { view: 'full', returnedLong: false, pendingExpand: false }
        : { ...state, pendingExpand: false }
    case 'sent':
      return INITIAL_WRITING_VIEW
  }
}

/**
 * The compact composer's line budget: the person's setting, or fewer when
 * the conversation is short, so the composer never takes more than about
 * two fifths of it. Never below the two resting lines.
 */
export function compactLineBudget(
  setting: number,
  viewportHeightPx: number,
  lineHeightPx: number,
): number {
  const usable = Math.floor((viewportHeightPx * 0.4) / Math.max(1, lineHeightPx))
  return Math.max(2, Math.min(setting, usable))
}

/** Whether a chord toggles the writing view: ⌘⇧E on a Mac, Ctrl+Shift+E elsewhere. */
export function isWritingViewChord(event: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    event.shiftKey &&
    !event.altKey &&
    event.key.toLowerCase() === 'e'
  )
}
