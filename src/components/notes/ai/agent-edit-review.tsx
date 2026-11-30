// SOURCING: settings/styles/text-diff (TextDiff: the project's text diff, as History uses it), ui/button, the agent-edits plugin's pushAgentEdits (the one way the blocks reach the editor), and lib/theorem/notes-index/ai (the provenance reads). The review is the person's look at one agent edit; nothing here screens what the agent wrote.
import { useEffect } from 'react'
import type { EditorView } from '@milkdown/kit/prose/view'
import { pushAgentEdits } from '../editor-plugins/agent-edits'
import { TextDiff } from '@/components/settings/styles/text-diff'
import { Button } from '@/components/ui/button'
import { isAgentActor, useAgentEdits } from '@/lib/theorem/notes-index/ai'
import type { AgentBlockEdit } from '@/lib/theorem/notes-index/ai'
import { actorName } from '@/components/crm/model'

/**
 * Keeps the editor's marks in step with the note's provenance spans: every
 * read of `useAgentEdits` is pushed into the plugin. `getView` is read at
 * push time, so the editor may mount after the first read.
 */
export function useSyncAgentEdits(
  documentId: string,
  getView: () => EditorView | undefined,
) {
  const read = useAgentEdits(documentId)
  useEffect(() => {
    const view = getView()
    if (view && read.data)
      pushAgentEdits(view, read.data.order, read.data.edits)
  }, [read.data, getView])
  return read
}

/** One agent edit: who made it and what changed, with Undo for that block alone. */
export function AgentEditReview({
  edit,
  onUndo,
  onClose,
}: {
  edit: AgentBlockEdit
  onUndo: (edit: AgentBlockEdit) => void
  onClose: () => void
}) {
  return (
    <section
      aria-label="Agent edit"
      data-agent-review={edit.blockId}
      className="flex flex-col gap-2 rounded-md border border-separator p-3"
    >
      <p className="text-xs text-ink-muted">
        {isAgentActor(edit.actorId) ? 'Agent' : actorName(edit.actorId)}
      </p>
      <TextDiff before={edit.before ?? ''} after={edit.after} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button
          size="sm"
          onClick={() => {
            onUndo(edit)
            onClose()
          }}
        >
          Undo
        </Button>
      </div>
    </section>
  )
}
