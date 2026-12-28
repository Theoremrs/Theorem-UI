// SOURCING: crm/held-state (zustand), where the restore panel keeps its preview
import { hold, peek, release } from '@/components/crm/held-state'

export const RESTORE_HELD = {
  file: 'archive:restore:file',
  preview: 'archive:restore:preview',
  restored: 'archive:restore:restored',
  confirmed: 'archive:restore:confirmed',
  /** Why the preview is over, so the person is told the right thing. */
  ended: 'archive:restore:ended',
}

/** Forgotten in this app, or the server no longer has the staged file. */
export type PreviewEnd = 'forgot' | 'gone'

/**
 * Forgetting drops every file the person has staged, and the server keeps one
 * for only ten minutes. Either way nothing of the old preview stays on screen
 * and the file is chosen again.
 */
export function endRestorePreview(why: PreviewEnd) {
  // A refused restore that follows a forget keeps the forget as its reason.
  if (why === 'gone' && peek(RESTORE_HELD.ended)) return
  if (why === 'forgot') {
    const open = peek<{ generation: number }>(RESTORE_HELD.preview)
    const done = peek<{ generation: number }>(RESTORE_HELD.restored)
    if (!open || done?.generation === open.generation) return
  }
  release(RESTORE_HELD.preview, RESTORE_HELD.file, RESTORE_HELD.confirmed)
  hold(RESTORE_HELD.ended, why)
}
