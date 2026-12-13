// SOURCING: the Files owner's recorded import conflicts (list and resolution)
// and its conditional note write. The owner keeps the incoming text; nothing
// is merged or chosen here without the person's second, explicit step.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  closeConflict,
  personalKeys,
  readNote,
  replaceNote,
  statusOf,
} from './personal-context-api'
import type { ConflictReason, HeldConflict } from './personal-context-api'
import { Compare, ConfirmAction } from './personal-context-parts'

// A newer server may name a reason this build does not know.
const REASONS: Partial<Record<string, string>> = {
  canonical_changed:
    'The note changed in Theorem after your copy was exported.',
  canonical_moved: 'The note was moved or retired, or its path holds another.',
  identity: 'The file claims an identity it was not exported with.',
  path_taken: 'Another note already uses the destination path.',
  not_markdown: 'The file is not readable Markdown or is too large.',
} satisfies Record<ConflictReason, string>

export function HeldConflicts({
  conflicts,
  documentIds,
}: {
  conflicts: UseQueryResult<HeldConflict[]>
  documentIds: string[]
}) {
  const [settled, setSettled] = useState<string>()
  if (conflicts.isLoading) return <p role="status">Checking for conflicts…</p>
  if (conflicts.error)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="alert">{describeError(conflicts.error, 'Files')}</p>
        <Button size="sm" variant="outline" onClick={() => conflicts.refetch()}>
          Retry conflicts
        </Button>
      </div>
    )
  const held = conflicts.data ?? []
  const selected = new Set(documentIds)
  return (
    <>
      {settled && <p role="status">{settled}</p>}
      {!held.length ? (
        <p>No edits are being held for review.</p>
      ) : (
        <>
          <p className="text-sm text-ink-muted">
            These edits were not applied. Theorem kept the incoming text so you
            can compare it. The list covers every import into your notes.
          </p>
          <ul className="flex flex-col gap-2">
            {held.map((conflict) => (
              <li
                key={conflict.id}
                className="rounded-md border border-separator"
              >
                <Conflict
                  conflict={conflict}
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
  inSelection,
  only,
  onSettled,
}: {
  conflict: HeldConflict
  inSelection: boolean
  only: boolean
  onSettled: (message: string | undefined) => void
}) {
  const client = useQueryClient()
  const [open, setOpen] = useState(only)
  const [merged, setMerged] = useState(false)
  const current = useQuery({
    queryKey: personalKeys.content(conflict.path),
    enabled: open,
    retry: false,
    queryFn: () => readNote(conflict.path),
  })
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: personalKeys.conflicts }),
      client.invalidateQueries({
        queryKey: personalKeys.content(conflict.path),
      }),
      ...(conflict.documentId
        ? [
            client.invalidateQueries({
              queryKey: personalKeys.revisions(conflict.documentId),
            }),
          ]
        : []),
    ])
  const keep = useMutation({
    mutationFn: () => closeConflict(conflict.id),
    onMutate: () => onSettled(undefined),
    onSuccess: () => {
      onSettled(
        `Kept the Theorem text of ${conflict.path}. The conflict is closed.`,
      )
      return refresh()
    },
    onError: refresh,
  })
  const replace = useMutation({
    mutationFn: async () => {
      const receipt = await replaceNote(
        conflict.path,
        conflict.text!,
        current.data!.hash,
      )
      // A merged write holds more than the text shown, so it stays open.
      if (!receipt.merged) await closeConflict(conflict.id)
      return receipt
    },
    onMutate: () => onSettled(undefined),
    onSuccess: (receipt) => {
      if (receipt.merged) setMerged(true)
      else
        onSettled(
          `Replaced ${conflict.path} with the incoming text. The earlier text is in its history.`,
        )
      return refresh()
    },
    onError: refresh,
  })
  const busy = keep.isPending || replace.isPending
  const now = current.data
  const same = !!now && conflict.text === now.text
  const canReplace =
    conflict.reason === 'canonical_changed' &&
    conflict.text !== undefined &&
    !!now &&
    !now.readOnly &&
    !!conflict.documentId &&
    now.documentId === conflict.documentId &&
    !same
  const error = keep.error ?? replace.error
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
        {current.error && (
          <p role="alert">{describeError(current.error, 'Files')}</p>
        )}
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
        {!canReplace && !same && now !== undefined && (
          <p className="text-sm">
            This edit cannot replace the note from here. Keep your copy of the
            file, export the folder again, redo the edit and review it.
          </p>
        )}
        {merged && (
          <p role="status">
            Theorem combined the incoming text with a newer change. Read the
            note above before you close this conflict.
          </p>
        )}
        {error && (
          <p role="alert">
            {statusOf(error) === 412
              ? 'The note changed while you were reviewing it. Nothing was written. Compare again.'
              : describeError(error, 'Files')}
          </p>
        )}
        <div className="flex flex-wrap items-start gap-2">
          {canReplace && !merged && (
            <ConfirmAction
              label="Use incoming text"
              confirmLabel="Replace the note"
              explanation="The note will be replaced by the incoming text shown above. Its current text stays in the revision history."
              disabled={busy}
              onConfirm={() => replace.mutate()}
            />
          )}
          <ConfirmAction
            label={same || merged ? 'Close conflict' : 'Keep Theorem text'}
            confirmLabel={same || merged ? 'Close it' : 'Keep and close'}
            explanation="The note stays as it is in Theorem now. The incoming text will no longer be listed here."
            disabled={busy}
            onConfirm={() => keep.mutate()}
          />
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || current.isFetching}
            onClick={() => current.refetch()}
          >
            Compare again
          </Button>
        </div>
      </div>
    </details>
  )
}
