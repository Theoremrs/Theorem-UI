// SOURCING: DOM pointer, IME composition, and form-field events. Relays active
// in-iframe user interactions to the host so standby swaps defer until drags,
// composition, or recent field edits settle across the iframe boundary.
import type { FrameInteractionState } from './protocol'

/** How long a swap waits after the person's last field edit so the old App can save. */
export const EDIT_SETTLE_MS = 3000

const EDITABLE_FIELDS = 'input, textarea, select'

export interface WatchFrameInteractionsOptions {
  /** Returns true while `place.restore` is synchronously writing fields. */
  isWriting?: () => boolean
  /** Override for unit tests where synthetic DOM events have `isTrusted = false`. */
  byPerson?: (event: Event) => boolean
  /** Override settle window for fast tests; defaults to `EDIT_SETTLE_MS`. */
  settleMs?: number
}

/**
 * Watches pointer drags, IME composition, and trusted field edits in `document`
 * and reports transitions via `emit`. Window blur and document hiding clear
 * stuck pointer/composition state, but do NOT clear `editing` so the App's own
 * delayed save timers still finish before a standby swap replaces it.
 */
export function watchFrameInteractions(
  document: Document,
  win: Window,
  emit: (state: FrameInteractionState) => void,
  options: WatchFrameInteractionsOptions = {},
): () => void {
  const isWriting = options.isWriting ?? (() => false)
  const byPerson = options.byPerson ?? ((event: Event) => event.isTrusted)
  const settleMs = options.settleMs ?? EDIT_SETTLE_MS

  const activePointers = new Set<number>()
  let pointerEngaged = false
  let compositionEngaged = false
  let editingEngaged = false
  let editingTimer: ReturnType<typeof setTimeout> | undefined

  const setPointerEngaged = (active: boolean) => {
    if (pointerEngaged === active) return
    pointerEngaged = active
    emit({ kind: 'pointer', active })
  }
  const setCompositionEngaged = (active: boolean) => {
    if (compositionEngaged === active) return
    compositionEngaged = active
    emit({ kind: 'composition', active })
  }
  const setEditingEngaged = (active: boolean) => {
    if (editingEngaged === active) return
    editingEngaged = active
    emit({ kind: 'editing', active })
  }
  const releasePointer = (pointerId: number) => {
    if (!activePointers.delete(pointerId)) return
    if (activePointers.size === 0) setPointerEngaged(false)
  }
  // Blur/hide clears pointer drags and IME composition, NOT `editing`:
  // the App's delayed save timer still runs after focus leaves the window.
  const clearAllInteractions = () => {
    activePointers.clear()
    setPointerEngaged(false)
    setCompositionEngaged(false)
  }

  const onPointerDown = (event: PointerEvent) => {
    if (!byPerson(event)) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    activePointers.add(event.pointerId)
    setPointerEngaged(true)
  }
  const onPointerEnd = (event: PointerEvent) => {
    if (!byPerson(event)) return
    releasePointer(event.pointerId)
  }
  const onCompositionStart = (event: Event) => {
    if (!byPerson(event)) return
    setCompositionEngaged(true)
  }
  const onCompositionEnd = (event: Event) => {
    if (!byPerson(event)) return
    setCompositionEngaged(false)
  }
  const onVisibilityChange = () => {
    if (document.hidden) clearAllInteractions()
  }
  const onFieldEdit = (event: Event) => {
    if (!byPerson(event) || isWriting()) return
    const target = event.composedPath()[0] ?? event.target
    const ElementCtor = document.defaultView?.Element ?? Element
    if (
      !(target instanceof ElementCtor) ||
      (!target.matches(EDITABLE_FIELDS) &&
        !(target as HTMLElement).isContentEditable)
    )
      return
    setEditingEngaged(true)
    clearTimeout(editingTimer)
    editingTimer = setTimeout(() => {
      editingTimer = undefined
      setEditingEngaged(false)
    }, settleMs)
  }

  document.addEventListener('pointerdown', onPointerDown, true)
  win.addEventListener('pointerup', onPointerEnd, true)
  win.addEventListener('pointercancel', onPointerEnd, true)
  document.addEventListener('lostpointercapture', onPointerEnd, true)
  document.addEventListener('compositionstart', onCompositionStart, true)
  document.addEventListener('compositionend', onCompositionEnd, true)
  document.addEventListener('input', onFieldEdit, true)
  document.addEventListener('change', onFieldEdit, true)
  win.addEventListener('blur', clearAllInteractions)
  document.addEventListener('visibilitychange', onVisibilityChange)

  return () => {
    clearTimeout(editingTimer)
    editingTimer = undefined
    document.removeEventListener('pointerdown', onPointerDown, true)
    win.removeEventListener('pointerup', onPointerEnd, true)
    win.removeEventListener('pointercancel', onPointerEnd, true)
    document.removeEventListener('lostpointercapture', onPointerEnd, true)
    document.removeEventListener('compositionstart', onCompositionStart, true)
    document.removeEventListener('compositionend', onCompositionEnd, true)
    document.removeEventListener('input', onFieldEdit, true)
    document.removeEventListener('change', onFieldEdit, true)
    win.removeEventListener('blur', clearAllInteractions)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}
