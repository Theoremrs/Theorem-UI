// SOURCING: the recorded import conflicts (list and resolution). The server
// keeps the incoming text and shows it to the person who sent it. Nothing here writes a note: taking the
// text goes back through the digest-bound review.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  closeConflict,
  explain,
  personalKeys,
  readNote,
} from './personal-context-api'
import type {
  ConflictList,
  ConflictReason,
  HeldConflict,
} from './personal-context-api'
import { useOwner } from './personal-context-owner'
import {
  Compare,
  ConfirmAction,
  CopyText,
  projectCommand,
  useAttemptCommand,
} from './personal-context-parts'

// A newer server may name a reason this build does not know.
const REASONS: Partial<Record<string, string>> = {
  canonical_changed:
    'The note changed in Theorem after your copy was exported.',
  canonical_moved: 'The note was moved or retired, or its path holds another.',
  identity: 'The file claims an identity it was not exported with.',
  path_taken: 'Another note already uses the destination path.',
  not_markdown: 'The file is not readable Markdown or is too large.',
} satisfies Record<ConflictReason, string>

/** What the steps for taking a held edit are written from. */
type Retake = {
  /** The saved selection's revision, which `project` is asked for. */
  revision: number | undefined
  /** Review keys that are used up. */
  spent: ReadonlySet<string>
  onSpent: (reviewKey: string) => void
}

export function HeldConflicts({
  conflicts,
  documentIds,
  ...retake
}: Retake & {
  conflicts: UseQueryResult<ConflictList>
  documentIds: string[]
}) {
  const [settled, setSettled] = useState<string>()
  if (conflicts.isLoading) return <p role="status">Checking for conflicts…</p>
  const failed = conflicts.error && (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert">{explain(conflicts.error)}</p>
      <Button size="sm" variant="outline" onClick={() => conflicts.refetch()}>
        Retry conflicts
      </Button>
    </div>
  )
  // A list read before stays on screen when reading it again fails.
  if (!conflicts.data) return failed || null
  const held = conflicts.data.conflicts
  const unattached = conflicts.data.heldWithoutPerson
  const selected = new Set(documentIds)
  return (
    <>
      <p role="status" className="empty:sr-only">
        {settled}
      </p>
      {failed}
      {unattached > 0 && (
        <p>
          {unattached === 1
            ? 'One held edit is not attached to any person, so Settings cannot show or recover it.'
            : `${unattached} held edits are not attached to any person, so Settings cannot show or recover them.`}
        </p>
      )}
      {!held.length ? (
        <p>No edits of yours are being held for review.</p>
      ) : (
        <>
          <p className="text-sm text-ink-muted">
            These edits of yours were not applied. Theorem kept the incoming
            text so you can compare it. The list is not limited to your current
            selection.
          </p>
          <ul className="flex flex-col gap-2">
            {held.map((conflict, index) => (
              <li
                key={conflict.id}
                className="rounded-md border border-separator"
              >
                <Conflict
                  {...retake}
                  conflict={conflict}
                  position={index + 1}
                  inSelection={
                    !!conflict.documentId && selected.has(conflict.documentId)
                  }
                  only={held.length === 1}
                  onSettled={setSettled}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

function Conflict({
  conflict,
  position,
  inSelection,
  only,
  onSettled,
  revision,
  spent,
  onSpent,
}: Retake & {
  conflict: HeldConflict
  /** Where the edit stands in the list; two can be at one path. */
  position: number
  inSelection: boolean
  only: boolean
  onSettled: (message: string | undefined) => void
}) {
  const client = useQueryClient()
  const owner = useOwner()
  const keys = personalKeys(owner)
  const [open, setOpen] = useState(only)
  // This edit's own folder, key and file, so that previewing some other file
  // does not change the instructions while they are being followed.
  const proposal = useAttemptCommand(spent)
  const [restarted, setRestarted] = useState(false)
  const current = useQuery({
    queryKey: keys.content(conflict.path),
    enabled: open,
    retry: false,
    queryFn: () => readNote(owner, conflict.path),
  })
  const keep = useMutation({
    mutationFn: () => closeConflict(owner, conflict.id),
    onMutate: () => onSettled(undefined),
    onSuccess: () =>
      onSettled(
        `Kept the Theorem text of ${conflict.path}. The conflict is closed.`,
      ),
    onSettled: () => client.invalidateQueries({ queryKey: keys.conflicts }),
  })
  const now = current.data
  const same = !!now && conflict.text === now.text
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer p-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus">
        <span className="font-medium wrap-anywhere">{conflict.path}</span>
        <span className="block text-sm text-ink-muted">
          {REASONS[conflict.reason] ?? 'The edit could not be applied.'}
          {inSelection ? ' In your selection.' : ''}
        </span>
      </summary>
      <div className="flex min-w-0 flex-col gap-2 p-2 pt-0">
        <p className="text-sm text-ink-muted">
          Theorem said: {conflict.detail}
        </p>
        {current.isLoading && <p role="status">Reading the current note…</p>}
        {current.error && <p role="alert">{explain(current.error)}</p>}
        {now !== undefined && (
          <Compare
            name={conflict.path}
            beforeLabel="In Theorem now"
            afterLabel="Incoming, not applied"
            before={now?.text ?? null}
            after={conflict.text ?? null}
          />
        )}
        {now === null && (
          <p className="text-sm">Nothing is at this path in Theorem now.</p>
        )}
        {conflict.text === undefined && (
          <p className="text-sm">
            Theorem did not keep the incoming text. It is still in your copy of
            the file.
          </p>
        )}
        {same && (
          <p className="text-sm">The note already holds the incoming text.</p>
        )}
        {conflict.text !== undefined && !same && now !== undefined && (
          <>
            {inSelection ? (
              <div className="flex min-w-0 flex-col gap-1 text-sm">
                <p>
                  To take the incoming text, write your selection into a new
                  folder:
                </p>
                <code className="wrap-anywhere">
                  {projectCommand(revision, proposal.folder)}
                </code>
                <p>Put this text in the note there, then save the proposal:</p>
                <code className="wrap-anywhere">{proposal.command}</code>
                <p>
                  Preview that file under Review an edit, then close this
                  conflict. These names are for one attempt and change once you
                  preview the file.
                </p>
                <div>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={`Start over with new names for ${conflict.path}, held edit ${position}`}
                    onClick={() => {
                      onSpent(proposal.reviewKey)
                      setRestarted(true)
                    }}
                  >
                    Start over with new names
                  </Button>
                </div>
                {/* Present before anything is said in it, so it is announced. */}
                <p role="status" className="empty:sr-only">
                  {restarted &&
                    `The commands above now use review key ${proposal.reviewKey}.`}
                </p>
              </div>
            ) : (
              <p className="text-sm">
                This note is not in your selection. To take the incoming text,
                change the note in Files, then close this conflict.
              </p>
            )}
            <CopyText label="Copy incoming text" text={conflict.text} />
          </>
        )}
        {keep.error && <p role="alert">{explain(keep.error)}</p>}
        <div className="flex flex-wrap items-start gap-2">
          <ConfirmAction
            label={same ? 'Close conflict' : 'Keep Theorem text'}
            confirmLabel={same ? 'Close it' : 'Keep and close'}
            explanation="The note stays as it is in Theorem now. The incoming text will no longer be listed here."
            disabled={keep.isPending}
            onConfirm={() => keep.mutate()}
          />
          <Button
            size="sm"
            variant="ghost"
            disabled={keep.isPending || current.isFetching}
            onClick={() => current.refetch()}
          >
            Compare again
          </Button>
        </div>
      </div>
    </details>
  )
}
