// SOURCING: @theorem/automerge-editorjs (`blockView` and the session's text writes).
//
// The `/` a person typed to open the insert menu is not part of what they inserted: whatever the menu
// writes takes it out as part of the same step. One rule for every insert that does so.
import { blockView } from '@theorem/automerge-editorjs'
import type { PageSession } from '@theorem/automerge-editorjs'

/** The typed range the menu reports, in the block's text units. */
export interface SlashTrigger {
  readonly start: number
  readonly end: number
}

/**
 * Deletes the typed `/` query from `blockId` in `session` when the text there is still it (the page may
 * have changed while a picker was open), and does nothing otherwise.
 */
export function removeSlashTrigger(
  session: PageSession,
  blockId: string | null,
  trigger: SlashTrigger | undefined,
): void {
  if (blockId === null || trigger === undefined || trigger.end <= trigger.start) return
  if (session.doc.blocks[blockId] === undefined) return
  const text = blockView(session.doc, blockId).text
  const start = Math.max(0, Math.min(trigger.start, text.length))
  const end = Math.max(start, Math.min(trigger.end, text.length))
  if (end > start && text.slice(start, end).includes('/')) {
    session.deleteText(blockId, start, end - start)
  }
}
