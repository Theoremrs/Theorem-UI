// SOURCING: the server's pull classification, with
// the Files conditional write and the Goal record owner's review and apply.
// A pull applies nothing; each change names the owner that could carry it.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  change,
  PERSONAL_ROOT,
  PERSONAL_SCHEMA,
  personalKeys,
  readNote,
  replaceNote,
  sha256Hex,
  statusOf,
} from './personal-context-api'
import type { Profile, RemoteChange } from './personal-context-api'
import { Compare, ConfirmAction } from './personal-context-parts'

// A newer server may classify a change in a way this build does not know.
const KINDS: Partial<Record<string, string>> = {
  edited: 'Edited on GitHub',
  added: 'Added on GitHub',
  deleted: 'Removed on GitHub',
  moved: 'Moved on GitHub',
  unsupported: 'Cannot be accepted',
} satisfies Record<RemoteChange['kind'], string>

const shown = (item: RemoteChange) =>
  item.localPath ?? item.path.replace(/^context\//, '')

export function RemoteChanges({
  changes,
  profile,
}: {
  changes: RemoteChange[]
  profile: Profile
}) {
  if (!changes.length)
    return (
      <p>
        No file under <code>context/</code> differs from what Theorem last
        published.
      </p>
    )
  return (
    <div className="flex flex-col gap-2">
      <p>
        {changes.length} {changes.length === 1 ? 'change' : 'changes'} on
        GitHub. Nothing has been applied.
      </p>
      <ul className="flex flex-col gap-2">
        {changes.map((item) => (
          <li
            key={`${item.kind}/${item.path}`}
            className="rounded-md border border-separator"
          >
            <details>
              <summary className="cursor-pointer p-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus">
                <span className="font-medium wrap-anywhere">
                  {item.recordView ? 'A Goal status' : shown(item)}
                </span>
                <span className="block text-sm text-ink-muted">
                  {KINDS[item.kind] ?? item.kind}
                </span>
              </summary>
              <div className="flex min-w-0 flex-col gap-2 p-2 pt-0">
                <Change item={item} profile={profile} />
              </div>
            </details>
          </li>
        ))}
      </ul>
      <p className="text-sm text-ink-muted">
        To keep the Theorem version instead, revert the change on GitHub.
        Theorem never overwrites or rewrites the remote branch.
      </p>
    </div>
  )
}

function Change({ item, profile }: { item: RemoteChange; profile: Profile }) {
  if (item.kind === 'edited' && item.recordView)
    return <GoalChange item={item} profile={profile} />
  if (item.kind === 'edited' && item.localPath && item.markdown !== undefined)
    return <NoteChange item={item} profile={profile} />
  return (
    <>
      {item.kind === 'added' && (
        <p className="text-sm">
          To accept it, create the note in Files, add it to your selection, then
          preview this destination again.
        </p>
      )}
      {item.kind === 'deleted' && (
        <p className="text-sm">
          To accept it, take the note out of your selection or retire it in
          Files. A missing file never deletes a note.
        </p>
      )}
      {item.kind === 'moved' && (
        <p className="text-sm wrap-anywhere">
          From {item.localFrom ?? item.from}. To accept it, move the note in
          Files.
        </p>
      )}
      {item.kind === 'unsupported' && <p className="text-sm">{item.reason}</p>}
      {item.markdown !== undefined && (
        <pre
          tabIndex={0}
          aria-label={`${shown(item)}, text on GitHub`}
          className="max-h-48 overflow-auto rounded-md border border-separator p-2 text-xs wrap-break-word whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-focus"
        >
          {item.markdown}
        </pre>
      )}
    </>
  )
}

function NoteChange({
  item,
  profile,
}: {
  item: RemoteChange
  profile: Profile
}) {
  const client = useQueryClient()
  const path = item.localPath!
  const [outcome, setOutcome] = useState<string>()
  const current = useQuery({
    queryKey: personalKeys.content(path),
    retry: false,
    queryFn: async () => {
      const note = await readNote(path)
      return note && { ...note, digest: await sha256Hex(note.text) }
    },
  })
  const apply = useMutation({
    mutationFn: () => replaceNote(path, item.markdown!, current.data!.hash),
    onMutate: () => setOutcome(undefined),
    onSuccess: (receipt) => {
      setOutcome(
        receipt.merged
          ? 'Theorem combined the GitHub text with a newer change. Read the note before verifying.'
          : 'The note now holds the GitHub text. The earlier text is in its history.',
      )
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: personalKeys.content(path) }),
        current.data?.documentId
          ? client.invalidateQueries({
              queryKey: personalKeys.revisions(current.data.documentId),
            })
          : undefined,
      ]),
  })
  const now = current.data
  const same = now?.text === item.markdown
  const selected =
    !!now?.documentId && profile.documentIds.includes(now.documentId)
  const bothChanged =
    !!now && !!item.beforeDigest && !same && now.digest !== item.beforeDigest
  return (
    <>
      {current.isLoading && <p role="status">Reading the current note…</p>}
      {current.error && (
        <p role="alert">{describeError(current.error, 'Files')}</p>
      )}
      {now !== undefined && (
        <Compare
          name={path}
          beforeLabel="In Theorem now"
          afterLabel="On GitHub"
          before={now?.text ?? null}
          after={item.markdown!}
        />
      )}
      {bothChanged && (
        <p className="text-sm font-medium">
          Both sides changed since the last publication.
        </p>
      )}
      {same && <p className="text-sm">Theorem already holds this text.</p>}
      {now !== undefined && !same && (!selected || now.readOnly) && (
        <p className="text-sm">
          This note is not an editable part of your saved selection, so it
          cannot be replaced from here.
        </p>
      )}
      {outcome && <p role="status">{outcome}</p>}
      {apply.error && (
        <p role="alert">
          {statusOf(apply.error) === 412
            ? 'The note changed while you were reviewing it. Nothing was written. Compare again.'
            : describeError(apply.error, 'Files')}
        </p>
      )}
      <div className="flex flex-wrap items-start gap-2">
        {!!now && !same && selected && !now.readOnly && (
          <ConfirmAction
            label="Use GitHub text"
            confirmLabel="Replace the note"
            explanation="The note will be replaced by the GitHub text shown above. Its current text stays in the revision history."
            disabled={apply.isPending}
            onConfirm={() => apply.mutate()}
          />
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={current.isFetching}
          onClick={() => current.refetch()}
        >
          Compare again
        </Button>
      </div>
    </>
  )
}

type GoalStatus = 'active' | 'reached' | 'set_aside'
type GoalReview = {
  digest: string
  base: { recordId: string; revision: number; value: GoalStatus }
  proposed: GoalStatus
}

const words = (value: string) => value.replaceAll('_', ' ')

function GoalChange({
  item,
  profile,
}: {
  item: RemoteChange
  profile: Profile
}) {
  const review = useMutation({
    mutationFn: async () => {
      let recordId: string | undefined
      for (const id of profile.goalIds)
        if (item.path === `context/records/goal-${await sha256Hex(id)}.md`)
          recordId = id
      const preview = await change<{
        goals?: Array<{ recordId: string; revision: number }>
      }>(PERSONAL_ROOT + '/previews', 'POST', {
        schema: PERSONAL_SCHEMA,
        profileRevision: profile.revision,
      })
      const goal = preview.goals?.find((entry) => entry.recordId === recordId)
      if (!goal) throw new Error('This Goal is not part of your selection.')
      const candidate = {
        schema: PERSONAL_SCHEMA,
        profileRevision: profile.revision,
        recordId: goal.recordId,
        baseRevision: goal.revision,
        reviewKey: crypto.randomUUID(),
        markdown: item.markdown!,
      }
      const answer = await change<GoalReview>(
        PERSONAL_ROOT + '/goals/reviews',
        'POST',
        candidate,
      )
      return { candidate, answer }
    },
  })
  const apply = useMutation({
    mutationFn: ({ candidate, answer }: NonNullable<typeof review.data>) =>
      change<{ revision?: number }>(
        PERSONAL_ROOT + '/goals/applications',
        'POST',
        { ...candidate, reviewedDigest: answer.digest },
      ),
  })
  const error = apply.error ?? review.error
  const data = review.data
  return (
    <>
      <p className="text-sm">
        Theorem accepts only the status, through the Goal itself.
      </p>
      <p className="text-xs wrap-anywhere text-ink-muted">{shown(item)}</p>
      <pre
        tabIndex={0}
        aria-label="Goal file on GitHub"
        className="max-h-48 overflow-auto rounded-md border border-separator p-2 text-xs whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-focus"
      >
        {item.markdown}
      </pre>
      {data && (
        <p>
          Status in Theorem: <b>{words(data.answer.base.value)}</b>. Proposed:{' '}
          <b>{words(data.answer.proposed)}</b>.
        </p>
      )}
      {apply.isSuccess && data && (
        <p role="status">
          The Goal is now {words(data.answer.proposed)}. Verify the GitHub
          revision to resume sync.
        </p>
      )}
      {error && <p role="alert">{describeError(error, 'Files')}</p>}
      <div className="flex flex-wrap items-start gap-2">
        {!apply.isSuccess && (
          <Button
            size="sm"
            variant="outline"
            disabled={review.isPending || apply.isPending}
            onClick={() => {
              apply.reset()
              review.mutate()
            }}
          >
            {data ? 'Review again' : 'Review status change'}
          </Button>
        )}
        {data && !apply.isSuccess && (
          <ConfirmAction
            label="Apply status"
            confirmLabel={`Set ${words(data.answer.proposed)}`}
            explanation="The Goal’s status changes to the proposed value shown above."
            disabled={apply.isPending}
            onConfirm={() => apply.mutate(data)}
          />
        )}
      </div>
    </>
  )
}
