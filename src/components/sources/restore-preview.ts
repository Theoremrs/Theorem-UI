// SOURCING: crm/held-state (zustand), where the restore panel keeps its preview
import { hold, peek, release } from '@/components/crm/held-state'

export const RESTORE_HELD = {
  file: 'archive:restore:file',
  preview: 'archive:restore:preview',
  confirmed: 'archive:restore:confirmed',
  /** The server no longer has the staged file; the person is told and asked again. */
  ended: 'archive:restore:ended',
}

/**
 * Forgetting drops every file the person has staged, so an open preview is
 * over: nothing of it stays on screen, and the file is chosen again.
 */
export function endRestorePreview() {
  if (!peek(RESTORE_HELD.preview)) return
  release(RESTORE_HELD.preview, RESTORE_HELD.file, RESTORE_HELD.confirmed)
  hold(RESTORE_HELD.ended, true)
}
