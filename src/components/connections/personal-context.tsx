// The native Files owner supplies the selection, preview and GitHub state.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useMemo, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { Theorem } from '@theoremharness/sdk'
import { Input } from '@/components/coss/input'
import { crmTypes, isPrivate } from '@/components/crm/model'
import { useCrmRecordSearch } from '@/components/crm/record-search'
import { recordTitle } from '@/components/records/model'
import { useDataModel } from '@/components/records/queries'
import {
  SettingsBox,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { Button } from '@/components/ui/button'
import { describeError, mutate, theorem } from '@/lib/theorem/client'
import { isNotServed } from '@/lib/theorem/passthrough'
import { useOpenFolder } from '@/lib/workspace/workspaces'

const schema = 'theorem-personal-context/1' as const
const profileKey = ['personal-context', 'personal'] as const

type Profile = Theorem.PersonalContextProfile
type SelectableNote = Theorem.FilesEntry & {
  document: NonNullable<Theorem.FilesEntry['document']>
}

export function PersonalContextSection() {
  const profile = useQuery({
    queryKey: profileKey,
    retry: false,
    queryFn: async () => {
      try {
        return await theorem().personalContext.getProfile({
          profileId: 'personal',
        })
      } catch (error) {
        if (isNotServed(error)) return null
        throw error
      }
    },
  })
  return (
    <SettingsSection
      title="Personal context repository"
      description="Keep chosen notes in an ordinary Git folder. Local use is free and does not need a model key or a GitHub connection."
    >
      {profile.isPending ? (
        <p role="status">Checking your selection…</p>
      ) : profile.error ? (
        <p role="alert">{describeError(profile.error)}</p>
      ) : (
        <Selection
          key={profile.data?.revision ?? 'new'}
          profile={profile.data ?? null}
        />
      )}
    </SettingsSection>
  )
}

function Selection({ profile }: { profile: Profile | null }) {
  const client = useQueryClient()
  const [selected, setSelected] = useState(
    () => new Set(profile?.documentIds ?? []),
  )
  const [showNotes, setShowNotes] = useState(false)
  const [showGoals, setShowGoals] = useState(false)
  const [showSpaces, setShowSpaces] = useState(false)
  const [selectedGoals, setSelectedGoals] = useState(
    () => new Set(profile?.goalIds),
  )
  const [selectedSpaces, setSelectedSpaces] = useState(
    () => new Set(profile?.spaceIds),
  )
  const openFolder = useOpenFolder()
  const notes = useQuery({
    queryKey: ['personal-context', 'selectable-notes'],
    enabled: showNotes,
    queryFn: async () => {
      const result = await theorem().files.entries({ schema: 'theorem-files/1' })
      return result.entries.filter(
        (entry): entry is SelectableNote =>
          entry.document?.documentKind === 'authored',
      )
    },
  })
  const selection = useMutation({
    mutationFn: () =>
      mutate((headers) =>
        theorem().personalContext.select({
          ...headers,
          profileId: 'personal',
          schema,
          expectedRevision: profile?.revision ?? null,
          documentIds: [...selected],
          goalIds: [...selectedGoals],
          spaceIds: [...selectedSpaces],
        }),
      ),
    onSuccess: (saved) => client.setQueryData(profileKey, saved),
  })
  const preview = useMutation({
    mutationFn: () => {
      if (!profile) throw new Error('Save a selection before previewing it.')
      return mutate((headers) =>
        theorem().personalContext.preview({
          ...headers,
          profileId: 'personal',
          body: {
            schema,
            profileRevision: profile.revision,
          },
        }),
      )
    },
  })
  const differs = (choice: Set<string>, saved: string[] = []) =>
    choice.size !== saved.length || saved.some((id) => !choice.has(id))
  const dirty =
    differs(selected, profile?.documentIds) ||
    differs(selectedGoals, profile?.goalIds) ||
    differs(selectedSpaces, profile?.spaceIds)
  return (
    <SettingsBox>
      <div className="flex flex-col gap-3 p-3">
        <p>
          {selected.size
            ? `${selected.size} note${selected.size === 1 ? '' : 's'} selected`
            : 'No notes selected.'}
        </p>
        <p className="text-sm text-ink-muted">
          {selectedGoals.size} Goals and {selectedSpaces.size} Spaces selected.
          Nothing is shared by default.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowNotes(!showNotes)}
          >
            {showNotes ? 'Hide notes' : 'Choose notes'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowGoals(!showGoals)}
          >
            {showGoals ? 'Hide Goals' : 'Choose Goals'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowSpaces(!showSpaces)}
          >
            {showSpaces ? 'Hide Spaces' : 'Choose Spaces'}
          </Button>
          <Button
            size="sm"
            disabled={selection.isPending || (!!profile && !dirty)}
            onClick={() => selection.mutate()}
          >
            Save selection
          </Button>
          {profile && (
            <Button
              size="sm"
              variant="outline"
              disabled={!!dirty || preview.isPending}
              onClick={() => preview.mutate()}
            >
              Preview selection
            </Button>
          )}
        </div>
        {showNotes && (
          <fieldset className="max-h-48 overflow-auto">
            <legend className="sr-only">Notes to include</legend>
            {notes.isPending && <p role="status">Loading notes…</p>}
            {notes.data?.map(({ path, document }) => (
              <label
                className="flex items-center gap-2 py-1"
                key={document.documentId}
              >
                <input
                  type="checkbox"
                  checked={selected.has(document.documentId)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked
                    setSelected((previous) => {
                      const next = new Set(previous)
                      if (checked) next.add(document.documentId)
                      else next.delete(document.documentId)
                      return next
                    })
                  }}
                />
                <span className="break-all">{path}</span>
              </label>
            ))}
          </fieldset>
        )}
        {(selection.error || preview.error || notes.error) && (
          <p role="alert">
            {describeError(selection.error ?? preview.error ?? notes.error)}
          </p>
        )}
        {showGoals && (
          <GoalChoices selected={selectedGoals} onChange={setSelectedGoals} />
        )}
        {showSpaces && (
          <SpaceChoices
            selected={selectedSpaces}
            onChange={setSelectedSpaces}
          />
        )}
        {!dirty && preview.data && (
          <div className="flex flex-col gap-2">
            <p>
              {preview.data.partial
                ? 'Only these notes can be included. Some selected notes have sources outside the allowed scope.'
                : 'Only these notes are included in the saved selection.'}
            </p>
            <ul className="max-h-40 overflow-auto text-sm">
              {preview.data.documents.map(({ path, revision }) => (
                <li key={path}>
                  {path} · revision {revision.position}
                </li>
              ))}
            </ul>
            {!!preview.data.goals?.length && (
              <p>
                Selected Goal statuses:{' '}
                {preview.data.goals
                  .map((goal) => goal.value.replaceAll('_', ' '))
                  .join(', ')}
              </p>
            )}
            {!!preview.data.spaces?.length && (
              <ul className="max-h-32 overflow-auto text-sm">
                {preview.data.spaces.map((space) => (
                  <li key={space.spaceId}>
                    {space.title ?? 'Selected Space with linked sources'}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm text-ink-muted">
              To create the local Git folder, run this in a terminal with
              Theorem signed in. Choose your own folder path.
            </p>
            <code className="break-all">
              theorem vault personal project personal --revision{' '}
              {profile?.revision} ./personal-context
            </code>
          </div>
        )}
        {openFolder && (
          <div>
            <Button
              size="sm"
              variant="outline"
              disabled={openFolder.isPending}
              onClick={() => openFolder.mutate()}
            >
              Open existing folder
            </Button>
          </div>
        )}
      </div>
      {profile && <ReviewFile profile={profile} />}
      {profile && <Remote profile={profile} dirty={!!dirty} />}
    </SettingsBox>
  )
}

type ChoiceProps = {
  selected: Set<string>
  onChange: Dispatch<SetStateAction<Set<string>>>
}

function Choice({
  id,
  label,
  selected,
  onChange,
}: ChoiceProps & { id: string; label: string }) {
  return (
    <label className="flex items-start gap-2">
      <input
        type="checkbox"
        checked={selected.has(id)}
        onChange={(event) => {
          const checked = event.target.checked
          onChange((previous) => {
            const next = new Set(previous)
            if (checked) next.add(id)
            else next.delete(id)
            return next
          })
        }}
      />
      <span className="break-all">{label}</span>
    </label>
  )
}

function GoalChoices(props: ChoiceProps) {
  const [query, setQuery] = useState('')
  const model = useDataModel()
  const types = useMemo(
    () => crmTypes(model.data).filter((type) => type.label_singular === 'Goal'),
    [model.data],
  )
  const search = useCrmRecordSearch(types, useDeferredValue(query))
  return (
    <fieldset className="flex flex-col gap-2">
      <legend>Select Goal statuses</legend>
      <p className="text-sm text-ink-muted">
        Only the status is written to the repository.
      </p>
      <Input
        aria-label="Search Goals"
        placeholder="Search Goals"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {model.isPending && <p role="status">Loading Goal types…</p>}
      {Boolean(model.error) && <p role="alert">{describeError(model.error)}</p>}
      {model.data && !types.length && (
        <p>No Goal type is available in Records.</p>
      )}
      {types.map((type) => {
        const status = search.statusOf(type)
        const goals = search
          .recordsOf(type)
          .filter((record) => !isPrivate(record))
        return (
          <div className="max-h-40 overflow-auto" key={type.object_type_id}>
            {status === 'pending' && <p role="status">Loading Goals…</p>}
            {status === 'denied' && (
              <p>Goals are not available to this sign-in.</p>
            )}
            {status === 'failed' && (
              <Button size="sm" variant="outline" onClick={search.retryFailed}>
                Retry Goals
              </Button>
            )}
            {status === 'ready' && !goals.length && (
              <p>No matching Goals are available.</p>
            )}
            {goals.map((goal) => (
              <Choice
                key={goal.id}
                id={goal.id}
                label={recordTitle(type, goal)}
                {...props}
              />
            ))}
          </div>
        )
      })}
      {!!props.selected.size && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => props.onChange(new Set())}
        >
          Clear Goal selection
        </Button>
      )}
    </fieldset>
  )
}

function SpaceChoices(props: ChoiceProps) {
  const spaces = useQuery({
    queryKey: ['personal-context', 'selectable-spaces'],
    queryFn: () => theorem().spaces.list(),
  })
  return (
    <fieldset className="flex flex-col gap-2">
      <legend>Select Spaces</legend>
      <p className="text-sm text-ink-muted">
        The local repository includes titles and links to selected notes. It
        does not include the canvas layout.
      </p>
      {spaces.isPending && <p role="status">Loading Spaces…</p>}
      {spaces.error && <p role="alert">{describeError(spaces.error)}</p>}
      <div className="max-h-40 overflow-auto">
        {spaces.data?.spaces.map(({ space }) => (
          <Choice
            key={space.id}
            id={space.id}
            label={space.title || 'Untitled Space'}
            {...props}
          />
        ))}
      </div>
      {!!props.selected.size && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => props.onChange(new Set())}
        >
          Clear Space selection
        </Button>
      )}
    </fieldset>
  )
}

function describeRemoteChange(
  change: Theorem.PersonalGithubResult.Changes.Item,
) {
  switch (change.kind) {
    case 'edited':
      return `Edit ${change.path}`
    case 'added':
      return `Add ${change.path}`
    case 'deleted':
      return `Delete ${change.path}`
    case 'moved':
      return change.from
        ? `Move ${change.from} to ${change.path}`
        : `Move to ${change.path}`
    case 'unsupported':
      return `Unsupported ${change.path}`
  }
}

function Remote({ profile, dirty }: { profile: Profile; dirty: boolean }) {
  const [repository, setRepository] = useState('')
  const [branch, setBranch] = useState('main')
  const action = useMutation({
    mutationFn: (operation: Theorem.PersonalGithubRequestOperation) =>
      mutate((headers) =>
        theorem().personalContext.github({
          ...headers,
          profileId: 'personal',
          schema,
          profileRevision: profile.revision,
          operation,
        }),
      ),
  })
  const remote = action.data
  const destination = remote?.destination
  const previewDigest = remote?.previewDigest
  const reviewedHead = remote?.status === 'needs_review' ? remote.head : null
  const canEdit = !dirty && !action.isPending
  const canPreview =
    canEdit && repository.trim().includes('/') && !!branch.trim()
  return (
    <div className="flex flex-col gap-3 border-t border-separator p-3">
      <p className="font-medium">Optional private GitHub sync</p>
      <p className="text-sm text-ink-muted">
        Use the GitHub account connected above. New destinations get only
        selected current files, without local Git history. Stopping sync leaves
        existing commits and copies in place.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="GitHub repository"
          placeholder="owner/repository"
          size="sm"
          className="w-48"
          value={repository}
          onChange={(event) => {
            setRepository(event.target.value)
            action.reset()
          }}
        />
        <Input
          aria-label="Git branch"
          size="sm"
          className="w-24"
          value={branch}
          onChange={(event) => {
            setBranch(event.target.value)
            action.reset()
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!canPreview}
          onClick={() =>
            action.mutate({
              type: 'preview',
              repository: repository.trim(),
              branch: branch.trim(),
            })
          }
        >
          Preview destination
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!canPreview}
          onClick={() =>
            action.mutate({
              type: 'create',
              repository: repository.trim(),
            })
          }
        >
          Create private repository
        </Button>
      </div>
      {remote?.status === 'preview' && destination && previewDigest && (
        <div className="flex flex-col gap-2">
          <p>
            Private {destination.fullName}, branch {destination.branch}
          </p>
          <ul className="max-h-40 overflow-auto text-sm">
            {Object.keys(remote.files ?? {}).map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
          <div>
            <Button
              size="sm"
              disabled={!canEdit}
              onClick={() =>
                action.mutate({
                  type: 'connect',
                  repository: destination.fullName,
                  branch: destination.branch,
                  repositoryId: destination.repositoryId,
                  previewDigest,
                })
              }
            >
              Enable sync
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={action.isPending}
          onClick={() => action.mutate({ type: 'status' })}
        >
          Check status
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!canEdit}
          onClick={() => action.mutate({ type: 'sync' })}
        >
          Sync now
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!canEdit}
          onClick={() => action.mutate({ type: 'pull' })}
        >
          Review remote changes
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={action.isPending}
          onClick={() => action.mutate({ type: 'disconnect' })}
        >
          Disconnect
        </Button>
      </div>
      {action.isPending && <p role="status">Checking GitHub…</p>}
      {action.error && <p role="alert">{describeError(action.error)}</p>}
      {remote && (
        <p role="status">
          {remote.status.replaceAll('_', ' ')}
          {destination && ` · ${destination.fullName}`}
        </p>
      )}
      {!!remote?.changes?.length && (
        <div>
          <p>
            These changes have not been applied. Review and accept supported
            edits through the local vault.
          </p>
          {remote.changes.map((change) => (
            <details key={`${change.kind}:${change.from ?? ''}:${change.path}`}>
              <summary>{describeRemoteChange(change)}</summary>
              {change.kind === 'unsupported' ? (
                <p className="text-sm" role="alert">
                  {change.reason ??
                    'This remote entry is not supported by personal context sync.'}
                </p>
              ) : change.markdown !== undefined ? (
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
                  {change.markdown}
                </pre>
              ) : (
                <p className="text-sm text-ink-muted">
                  {change.kind === 'deleted'
                    ? `Remote branch removed ${change.localPath ?? change.path}.`
                    : `Remote branch moved ${change.localFrom ?? change.from ?? 'this note'} to ${change.localPath ?? change.path}.`}
                </p>
              )}
            </details>
          ))}
        </div>
      )}
      {reviewedHead && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-ink-muted">
            After you have accepted the edits, verify that this GitHub revision
            matches the current selection before resuming sync.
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
    </div>
  )
}

function parseCandidateChanges(
  raw: unknown,
): Theorem.PersonalContextCandidate.Changes | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(
      'This review file does not match your current personal selection.',
    )
  }
  const value = raw as Record<string, unknown>
  const stringList = (field: unknown) =>
    field === undefined
      ? undefined
      : Array.isArray(field) && field.every((item) => typeof item === 'string')
        ? field
        : null
  const newNotes = stringList(value.newNotes)
  const deletions = stringList(value.deletions)
  let renames: Record<string, string> | undefined
  if (value.renames !== undefined) {
    if (
      !value.renames ||
      typeof value.renames !== 'object' ||
      Array.isArray(value.renames) ||
      !Object.values(value.renames).every((item) => typeof item === 'string')
    ) {
      throw new Error(
        'This review file does not match your current personal selection.',
      )
    }
    renames = value.renames as Record<string, string>
  }
  if (newNotes === null || deletions === null) {
    throw new Error(
      'This review file does not match your current personal selection.',
    )
  }
  return {
    ...(newNotes !== undefined ? { newNotes } : {}),
    ...(deletions !== undefined ? { deletions } : {}),
    ...(renames !== undefined ? { renames } : {}),
  }
}

function ReviewFile({ profile }: { profile: Profile }) {
  const [file, setFile] = useState<File>()
  const reviewed = useMutation({
    mutationFn: async (input: File) => {
      if (input.size > 16 * 1024 * 1024)
        throw new Error(
          'This review file is too large for Settings. Review it with the local vault command.',
        )
      const bundle = JSON.parse(await input.text()) as {
        profileId?: string
        candidate?: {
          schema?: unknown
          profileRevision?: unknown
          reviewKey?: unknown
          archive?: unknown
          changes?: unknown
        }
      } | null
      const candidate = bundle?.candidate
      const profileId = bundle?.profileId
      if (
        typeof profileId !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,96}$/.test(profileId) ||
        candidate?.schema !== schema ||
        typeof candidate.profileRevision !== 'number' ||
        typeof candidate.reviewKey !== 'string' ||
        typeof candidate.archive !== 'string'
      )
        throw new Error(
          'This review file does not match your current personal selection.',
        )
      const changes = parseCandidateChanges(candidate.changes)
      const source =
        profileId === 'personal'
          ? profile
          : await theorem().personalContext.getProfile({ profileId })
      if (
        candidate.profileRevision !== source.revision ||
        (profileId !== 'personal' &&
          (source.parent?.profileId !== 'personal' ||
            source.parent.revision !== profile.revision))
      ) {
        throw new Error('The selection for this review has changed.')
      }
      // Do not trust a receipt or preview supplied with the uploaded file.
      const checked: Theorem.PersonalContextCandidate = {
        schema,
        profileRevision: candidate.profileRevision,
        reviewKey: candidate.reviewKey,
        archive: candidate.archive,
        ...(changes !== undefined ? { changes } : {}),
      }
      const answer = await mutate((headers) =>
        theorem().personalContext.review({
          ...headers,
          profileId,
          body: checked,
        }),
      )
      return { checked, answer, profileId }
    },
  })
  const approved = useMutation({
    mutationFn: ({
      checked,
      answer,
      profileId,
    }: NonNullable<typeof reviewed.data>) =>
      mutate((headers) =>
        theorem().personalContext.apply({
          ...headers,
          profileId,
          body: {
            ...checked,
            reviewedDigest: answer.digest,
          },
        }),
      ),
  })
  const review = reviewed.data
  const plan = review?.answer.plan
  const canApply =
    !!plan &&
    !!review.answer.preview?.length &&
    !plan.conflicts.length &&
    !!(
      plan.edits.length +
      plan.creations.length +
      plan.deletions.length +
      Object.keys(plan.renames).length
    )
  return (
    <div className="flex flex-col gap-3 border-t border-separator p-3">
      <p className="font-medium">Review an edit</p>
      <p className="text-sm text-ink-muted">
        Save a proposal with <code>theorem vault personal prepare</code>. It can
        be prepared offline without credentials. Preview the file here before
        accepting the exact note bytes.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="file"
          aria-label="Personal context review file"
          accept=".json,application/json"
          disabled={reviewed.isPending || approved.isPending}
          onChange={(event) => {
            setFile(event.currentTarget.files?.[0])
            reviewed.reset()
            approved.reset()
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!file || reviewed.isPending || approved.isPending}
          onClick={() => file && reviewed.mutate(file)}
        >
          Preview edit
        </Button>
      </div>
      {(reviewed.error || approved.error) && (
        <p role="alert">{describeError(reviewed.error ?? approved.error)}</p>
      )}
      {plan && (
        <ul className="text-sm">
          {plan.edits.map((path) => (
            <li key={`edit/${path}`}>Edit {path}</li>
          ))}
          {plan.creations.map((path) => (
            <li key={`create/${path}`}>Create {path}</li>
          ))}
          {plan.deletions.map((path) => (
            <li key={`retire/${path}`}>
              Retire {path} (recoverable in Theorem)
            </li>
          ))}
          {Object.entries(plan.renames).map(([from, to]) => (
            <li key={`move/${from}`}>
              Move {from} to {to}
            </li>
          ))}
          {plan.conflicts.map(({ path, detail }) => (
            <li key={`conflict/${path}`} role="alert">
              {path} · {detail}
            </li>
          ))}
        </ul>
      )}
      {!!plan?.conflicts.length && (
        <p>
          Keep your local note, compare it with the current source in Files,
          then produce a new review.
        </p>
      )}
      {review?.answer.preview?.map((edit) => (
        <details key={edit.newPath ?? edit.oldPath}>
          <summary>
            {edit.newPath ?? edit.oldPath}
            {edit.basePosition !== null && ` · revision ${edit.basePosition}`}
          </summary>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            {[
              ['Before', edit.before],
              ['Proposed', edit.after],
            ].map(([label, markdown]) => (
              <div className="min-w-0" key={label}>
                <p className="text-sm text-ink-muted">{label}</p>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
                  {markdown ?? 'No file'}
                </pre>
              </div>
            ))}
          </div>
        </details>
      ))}
      {review && !review.answer.preview && (
        <p>
          Settings could not display the complete edit. Compare the local change
          with its original revision and review it with Theorem Vault.
        </p>
      )}
      {review && canApply && !approved.data && (
        <div>
          <Button
            size="sm"
            disabled={approved.isPending}
            onClick={() => approved.mutate(review)}
          >
            Apply reviewed changes
          </Button>
        </div>
      )}
      {approved.data && (
        <p role="status">
          {approved.data.conflicts.length
            ? 'The owner recorded conflicts. Your local files were not changed.'
            : 'Theorem applied the reviewed changes. Refresh the local folder when ready.'}
        </p>
      )}
    </div>
  )
}
