// SOURCING: the Documents owner's revision list and revision reads, shown with
// the Panel parts and ui/text-diff. Theorem has no route for the repository's
// own commits, so none are shown or inferred here.
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  listNotes,
  listRevisions,
  personalKeys,
  readRevision,
} from './personal-context-api'
import type { Destination, RevisionEntry } from './personal-context-api'
import { Compare } from './personal-context-parts'

const PAGE = 10

const when = (at?: number | null) =>
  typeof at === 'number'
    ? new Date(at).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : 'Time not recorded'

export function History({
  active,
  documentIds,
  typedCount,
  destination,
}: {
  /** Whether the panel is open: nothing is read until it is. */
  active: boolean
  documentIds: string[]
  typedCount: number
  destination?: Destination
}) {
  const notes = useQuery({
    queryKey: personalKeys.notes,
    enabled: active && !!documentIds.length,
    retry: false,
    queryFn: listNotes,
  })
  const [openNote, setOpenNote] = useState<string>()
  const paths = new Map(
    notes.data?.map((entry) => [entry.document.documentId, entry.path]),
  )
  return (
    <>
      <p className="text-sm text-ink-muted">
        Saved revisions of your selected notes in Theorem, newest first.
      </p>
      {!documentIds.length && (
        <p>Choose notes and save the selection to see their history.</p>
      )}
      {!!documentIds.length && notes.isLoading && (
        <p role="status">Loading selected notes…</p>
      )}
      {notes.error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">{describeError(notes.error, 'Files')}</p>
          <Button size="sm" variant="outline" onClick={() => notes.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {notes.data && !!documentIds.length && (
        <ul className="flex flex-col gap-1">
          {documentIds.map((documentId) => {
            const path = paths.get(documentId)
            const open = openNote === documentId
            return (
              <li key={documentId} className="flex min-w-0 flex-col gap-2">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenNote(open ? undefined : documentId)}
                  className="flex min-w-0 items-center gap-2 rounded-sm text-start underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <Icon.ChevronRight
                    aria-hidden="true"
                    className={`size-4 shrink-0 text-ink-muted ${open ? 'rotate-90' : ''}`}
                  />
                  <span className="min-w-0 wrap-anywhere">
                    {path ?? `Selected note no longer listed (${documentId})`}
                  </span>
                </button>
                {open && (
                  <Revisions documentId={documentId} name={path ?? 'note.md'} />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {!!typedCount && (
        <p className="text-sm text-ink-muted">
          Revision history for Goal statuses and Space titles is not available
          here.
        </p>
      )}
      <p className="text-sm text-ink-muted">
        This screen cannot read the repository’s own commits. Run{' '}
        <code>git log</code> in your folder to see them.
        {destination && (
          <>
            {' '}
            <a
              className="underline underline-offset-4"
              href={`https://github.com/${destination.fullName.split('/').map(encodeURIComponent).join('/')}/commits/${destination.branch.split('/').map(encodeURIComponent).join('/')}`}
              target="_blank"
              rel="noreferrer"
            >
              Publication history on GitHub
            </a>
          </>
        )}
      </p>
    </>
  )
}

function Revisions({ documentId, name }: { documentId: string; name: string }) {
  const [shown, setShown] = useState(PAGE)
  const [inspected, setInspected] = useState<number>()
  const revisions = useQuery({
    queryKey: personalKeys.revisions(documentId),
    retry: false,
    queryFn: () => listRevisions(documentId),
  })
  if (revisions.isPending) return <p role="status">Loading history…</p>
  if (revisions.error)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="alert">{describeError(revisions.error, 'document')}</p>
        <Button size="sm" variant="outline" onClick={() => revisions.refetch()}>
          Retry history
        </Button>
      </div>
    )
  const entries = revisions.data
  if (!entries.length) return <p>No revisions are recorded for this note.</p>
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-separator pt-2">
      <ol aria-label={`Revisions of ${name}`} className="flex flex-col gap-2">
        {entries.slice(0, shown).map((entry, index) => (
          <Revision
            key={entry.revision}
            documentId={documentId}
            name={name}
            entry={entry}
            previous={entries[index + 1]?.revision}
            open={inspected === entry.revision}
            onToggle={() =>
              setInspected(
                inspected === entry.revision ? undefined : entry.revision,
              )
            }
          />
        ))}
      </ol>
      {entries.length > shown && (
        <div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShown(shown + PAGE)}
          >
            Show older revisions ({entries.length - shown} more)
          </Button>
        </div>
      )}
    </div>
  )
}

function Revision({
  documentId,
  name,
  entry,
  previous,
  open,
  onToggle,
}: {
  documentId: string
  name: string
  entry: RevisionEntry
  previous?: number
  open: boolean
  onToggle: () => void
}) {
  const text = useQuery({
    queryKey: personalKeys.revision(documentId, entry.revision),
    enabled: open,
    retry: false,
    staleTime: Infinity,
    queryFn: () => readRevision(documentId, entry.revision),
  })
  const before = useQuery({
    queryKey: personalKeys.revision(documentId, previous ?? 0),
    enabled: open && previous !== undefined,
    retry: false,
    staleTime: Infinity,
    queryFn: () => readRevision(documentId, previous!),
  })
  const error = text.error ?? before.error
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span>{entry.summary || 'Change'}</span>
        <span className="text-sm text-ink-muted">
          Revision {entry.revision} · {when(entry.at)} ·{' '}
          {entry.author.kind === 'agent' ? 'An agent' : 'A person'}{' '}
          <span className="wrap-anywhere">({entry.author.id})</span>
        </span>
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} changes in revision ${entry.revision}`}
          onClick={onToggle}
        >
          {open ? 'Hide changes' : 'Show changes'}
        </Button>
      </div>
      {open && error && <p role="alert">{describeError(error, 'document')}</p>}
      {open && !error && (text.isPending || before.isLoading) && (
        <p role="status">Loading revision…</p>
      )}
      {open &&
        text.data !== undefined &&
        (previous === undefined || before.data !== undefined) && (
          <Compare
            name={name}
            beforeLabel={
              previous === undefined
                ? 'Before the first revision'
                : `Revision ${previous}`
            }
            afterLabel={`Revision ${entry.revision}`}
            before={previous === undefined ? null : before.data!}
            after={text.data}
          />
        )}
    </li>
  )
}
