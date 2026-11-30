// SOURCING: settings/styles/text-diff (TextDiff: @pierre/diffs unified diff over diff's diffLines, already the project's text diff), ui/button, the revisions routes and restore in lib/theorem/notes-index/history, useNote for the current text
import { Undo2 } from 'lucide-react'
import { useState } from 'react'
import { TextDiff } from '@/components/settings/styles/text-diff'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  useRestoreRevision,
  useRevisionContent,
  useRevisions,
} from '@/lib/theorem/notes-index/history'
import type { RevisionEntry } from '@/lib/theorem/notes-index/history'
import { useNote } from '@/lib/theorem/notes'

const when = (at: string) => {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? at : date.toLocaleString()
}

const who = (entry: RevisionEntry) =>
  `${entry.author.kind === 'agent' ? 'Agent' : 'Person'} ${entry.author.id}`.trim()

/**
 * A note's History: every revision with when and who (a person or an agent),
 * the difference between the chosen one and the note now, and Restore, which
 * writes the old text as a new revision. Mount it as the History tab.
 */
export function NoteHistory({ documentId }: { documentId: string }) {
  const revisions = useRevisions(documentId)
  const note = useNote(documentId)
  const [chosen, setChosen] = useState<number>()
  const content = useRevisionContent(documentId, chosen)
  const restore = useRestoreRevision(documentId)
  const current = note.data?.savedMarkdown ?? ''
  const latest = revisions.data?.[0]?.revision
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <ul aria-label="Revisions" className="flex flex-col gap-0.5">
        {revisions.data?.map((entry) => (
          <li key={entry.revision}>
            <button
              type="button"
              aria-pressed={chosen === entry.revision}
              data-active={chosen === entry.revision || undefined}
              className="flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-start text-sm hover:bg-hover data-active:bg-hover"
              onClick={() => setChosen(entry.revision)}
            >
              <span className="font-medium">Revision {entry.revision}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">
                {when(entry.at)} · {who(entry)}
                {entry.summary ? ` · ${entry.summary}` : ''}
              </span>
              {entry.revision === latest && (
                <span className="text-xs text-ink-faint">Current</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {revisions.error && (
        <p role="alert" className="text-xs text-error-ink">
          {describeError(revisions.error, 'document')}
        </p>
      )}
      {chosen !== undefined && content.data && (
        <section aria-label={`Revision ${chosen} compared with now`}>
          <TextDiff before={content.data.markdown} after={current} />
          {chosen !== latest && (
            <div className="mt-2 flex items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={restore.isPending}
                onClick={() => restore.mutate(content.data.markdown)}
              >
                <Undo2 aria-hidden="true" />
                Restore revision {chosen}
              </Button>
              {restore.error && (
                <span role="alert" className="text-xs text-error-ink">
                  {describeError(restore.error, 'document')}
                </span>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
