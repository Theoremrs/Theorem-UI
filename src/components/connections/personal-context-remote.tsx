// SOURCING: the native personal context GitHub operations; coss Input and
// ui/Button. Theorem holds the connection and the publication state.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  github,
  isUnserved,
  personalKeys,
  statusOf,
} from './personal-context-api'
import type {
  Profile,
  RemoteOperation,
  RemoteResult,
} from './personal-context-api'
import { ConfirmAction } from './personal-context-parts'
import { RemoteChanges } from './personal-context-remote-changes'

/** Held above the panel so the status line and the panel read the same thing. */
export function useGithub(revision: number | undefined) {
  const client = useQueryClient()
  const [pulled, setPulled] = useState<RemoteResult>()
  const status = useQuery({
    queryKey: personalKeys.github(revision ?? 0),
    enabled: revision !== undefined,
    retry: false,
    queryFn: () => github(revision!, { type: 'status' }),
  })
  const action = useMutation({
    mutationFn: (operation: RemoteOperation) => github(revision!, operation),
    onSuccess: (result, operation) => {
      if (operation.type === 'pull') setPulled(result)
      else if (operation.type !== 'preview') setPulled(undefined)
    },
    onSettled: (_result, _error, operation) => {
      if (operation.type === 'preview') return
      return client.invalidateQueries({
        queryKey: personalKeys.github(revision!),
      })
    },
  })
  return { status, action, pulled, setPulled }
}

export type Github = ReturnType<typeof useGithub>

const short = (head?: string) => head?.slice(0, 7)

/** What a failed operation means for the person, ahead of the owner's words. */
export function refusal(error: unknown, operation?: RemoteOperation['type']) {
  switch (statusOf(error)) {
    case 403:
      return 'Paused. Theorem could not verify your GitHub access to a private repository.'
    case 409:
      return 'Needs review. The repository or your selection changed since the last step.'
    case 412:
      return 'Needs review. Preview the destination again before continuing.'
    default:
      return operation === 'sync'
        ? 'Publishing did not finish. Check status before trying again.'
        : 'That did not finish. You can try again.'
  }
}

function Outcome({
  result,
  operation,
}: {
  result: RemoteResult
  operation: RemoteOperation['type']
}) {
  const name = result.destination?.fullName
  const text =
    operation === 'create'
      ? `Created the private repository ${name}. Nothing has been sent. Preview it to turn on sync.`
      : operation === 'connect'
        ? 'Sync is on. Nothing has been sent yet. Choose Sync now to publish.'
        : operation === 'sync'
          ? result.committed
            ? `Published to GitHub at ${short(result.head)}.`
            : `Nothing new to publish. GitHub is at ${short(result.head)}.`
          : operation === 'disconnect'
            ? 'Sync is off. Your notes and local folder are unchanged.'
            : operation === 'accept_remote_base'
              ? `GitHub ${short(result.head)} matches your selection. Sync can resume.`
              : undefined
  return text ? <p role="status">{text}</p> : null
}

export function Remote({
  profile,
  dirty,
  remote: { status, action, pulled, setPulled },
}: {
  profile: Profile
  dirty: boolean
  remote: Github
}) {
  const connected = status.data?.destination
  const [repository, setRepository] = useState<string>()
  const [branch, setBranch] = useState<string>()
  const repositoryValue = repository ?? connected?.fullName ?? ''
  const branchValue = branch ?? connected?.branch ?? 'main'
  const operation = action.variables?.type
  const result = action.data
  const preview =
    operation === 'preview' && result?.destination && result.previewDigest
      ? result
      : undefined
  const paused = status.data?.status === 'needs_review'
  const canEdit = !dirty && !action.isPending
  const canPreview =
    canEdit && repositoryValue.trim().includes('/') && !!branchValue.trim()
  const reviewedHead = pulled?.status === 'needs_review' ? pulled.head : null

  if (status.error && isUnserved(status.error))
    return <p>This Theorem does not offer GitHub sync for this yet.</p>

  const edited = () => {
    action.reset()
    setPulled(undefined)
  }
  const destinationForm = (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="GitHub repository"
          placeholder="owner/repository"
          size="sm"
          className="w-full sm:w-56"
          value={repositoryValue}
          onChange={(event) => {
            setRepository(event.target.value)
            edited()
          }}
        />
        <Input
          aria-label="Git branch"
          size="sm"
          className="w-full sm:w-28"
          value={branchValue}
          onChange={(event) => {
            setBranch(event.target.value)
            edited()
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!canPreview}
          onClick={() =>
            action.mutate({
              type: 'preview',
              repository: repositoryValue.trim(),
              branch: branchValue.trim(),
            })
          }
        >
          Preview destination
        </Button>
        {!connected && (
          <Button
            size="sm"
            variant="outline"
            disabled={!canPreview}
            onClick={() =>
              action.mutate({
                type: 'create',
                repository: repositoryValue.trim(),
              })
            }
          >
            Create private repository
          </Button>
        )}
      </div>
      <p className="text-sm text-ink-muted">
        Turning on sync sends only the files listed in the preview. Git history
        keeps earlier versions, and so do clones and anything an agent has
        already read.
      </p>
    </div>
  )

  return (
    <>
      <p className="text-sm text-ink-muted">
        Use the GitHub account connected above. New destinations get only
        selected current files, without local Git history. Stopping sync leaves
        existing commits and copies in place.
      </p>
      {status.error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">
            Could not read the sync status.{' '}
            {describeError(status.error, 'Files')}
          </p>
          <Button size="sm" variant="outline" onClick={() => status.refetch()}>
            Retry status
          </Button>
        </div>
      )}
      {connected ? (
        <>
          <p className="wrap-anywhere">
            Connected to private repository <b>{connected.fullName}</b>, branch{' '}
            {connected.branch}.
          </p>
          {paused && (
            <p>
              Publishing is paused because your selection changed. Preview this
              destination again, then turn sync on.
            </p>
          )}
          <div className="flex flex-wrap items-start gap-2">
            <Button
              size="sm"
              disabled={!canEdit || paused}
              onClick={() => action.mutate({ type: 'sync' })}
            >
              Sync now
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!canEdit || paused}
              onClick={() => action.mutate({ type: 'pull' })}
            >
              Review GitHub changes
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={status.isFetching}
              onClick={() => status.refetch()}
            >
              Check status
            </Button>
            <ConfirmAction
              label="Disconnect"
              confirmLabel="Stop syncing"
              explanation="Publishing stops. Your notes and local folder stay readable. Commits, clones and anything already read keep their copies. Theorem cannot reconnect to a repository that already holds a context folder."
              disabled={action.isPending}
              onConfirm={() => action.mutate({ type: 'disconnect' })}
            />
          </div>
          <details open={paused || undefined}>
            <summary className="cursor-pointer text-sm focus-visible:outline-2 focus-visible:outline-focus">
              Preview this destination again
            </summary>
            <div className="pt-2">{destinationForm}</div>
          </details>
        </>
      ) : (
        !status.isLoading && destinationForm
      )}
      {preview && preview.destination && (
        <div className="flex flex-col gap-2 rounded-md border border-separator p-2">
          <p className="wrap-anywhere">
            Private {preview.destination.fullName}, branch{' '}
            {preview.destination.branch}. These files would be sent:
          </p>
          <ul className="max-h-40 overflow-auto text-sm wrap-anywhere">
            {Object.keys(preview.files ?? {}).map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
          {preview.retention && (
            <p className="text-sm text-ink-muted">{preview.retention}</p>
          )}
          <div>
            <Button
              size="sm"
              disabled={!canEdit}
              onClick={() =>
                action.mutate({
                  type: 'connect',
                  repository: preview.destination!.fullName,
                  branch: preview.destination!.branch,
                  repositoryId: preview.destination!.repositoryId,
                  previewDigest: preview.previewDigest!,
                })
              }
            >
              Enable sync
            </Button>
          </div>
        </div>
      )}
      {action.isPending && <p role="status">Checking GitHub…</p>}
      {action.error && (
        <div role="alert" className="flex flex-col items-start gap-1">
          <p>{refusal(action.error, operation)}</p>
          <p className="text-sm text-ink-muted">
            {describeError(action.error, 'Files')}
          </p>
          {(operation === 'sync' ||
            operation === 'pull' ||
            operation === 'preview') && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => action.mutate(action.variables)}
            >
              Try again
            </Button>
          )}
        </div>
      )}
      {result && operation && <Outcome result={result} operation={operation} />}
      {pulled && (
        <RemoteChanges changes={pulled.changes ?? []} profile={profile} />
      )}
      {reviewedHead && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-ink-muted">
            After the edits are accepted, verify that GitHub revision{' '}
            {short(reviewedHead)} matches your selection before sync resumes.
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={!canEdit}
            onClick={() =>
              action.mutate({
                type: 'accept_remote_base',
                expectedHead: reviewedHead,
              })
            }
          >
            Verify reviewed revision
          </Button>
        </div>
      )}
    </>
  )
}
