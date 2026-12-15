// SOURCING: the settings frame's SettingsSection and SettingsBox, the CRM
// record search for Goals, and the personal-context-* parts for status, history,
// conflicts and GitHub. The native Files owner supplies every state shown.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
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
import { describeError } from '@/lib/theorem/client'
import { theoremJson } from '@/lib/theorem/passthrough'
import { useOpenFolder } from '@/lib/workspace/workspaces'
import {
  change,
  isMissing,
  isUnserved,
  listConflicts,
  listNotes,
  PERSONAL_ROOT as root,
  PERSONAL_SCHEMA as schema,
  personalKeys,
  readNote,
  statusOf,
} from './personal-context-api'
import type { Profile } from './personal-context-api'
import { HeldConflicts } from './personal-context-conflicts'
import { History } from './personal-context-history'
import { Compare, ConfirmAction, Panel } from './personal-context-parts'
import { Remote, useGithub } from './personal-context-remote'
import { StatusLine, summarize } from './personal-context-status'
import type { PanelId } from './personal-context-status'

type Preview = {
  documents: Array<{ path: string; revision: { position: number } }>
  goals?: Array<{ recordId: string; value: string }>
  spaces?: Array<{ spaceId: string; title?: string }>
  partial?: boolean
}

type Panels = Partial<Record<PanelId, boolean>>

export function PersonalContextSection() {
  const profile = useQuery({
    queryKey: personalKeys.profile,
    retry: false,
    queryFn: async () => {
      try {
        return await theoremJson<Profile>(root)
      } catch (error) {
        if (isMissing(error)) return null
        throw error
      }
    },
  })
  // Held here so saving a selection, which remounts the journey, keeps the
  // person where they were.
  const [panels, setPanels] = useState<Panels>({})
  const justSavedRef = useRef(false)
  return (
    <SettingsSection
      title="Personal context repository"
      description="Keep chosen notes in an ordinary Git folder. Local use is free and does not need a model key or a GitHub connection."
    >
      {profile.isPending ? (
        <p role="status">Checking your selection…</p>
      ) : profile.error && isUnserved(profile.error) ? (
        <p role="status">
          This Theorem does not offer personal context repositories yet. Nothing
          has been selected or shared.
        </p>
      ) : profile.error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">{describeError(profile.error, 'Files')}</p>
          <Button size="sm" variant="outline" onClick={() => profile.refetch()}>
            Retry
          </Button>
        </div>
      ) : (
        <Journey
          key={profile.data?.revision ?? 'new'}
          profile={profile.data ?? null}
          panels={panels}
          setPanels={setPanels}
          justSavedRef={justSavedRef}
        />
      )}
    </SettingsSection>
  )
}

function Journey({
  profile,
  panels,
  setPanels,
  justSavedRef,
}: {
  profile: Profile | null
  panels: Panels
  setPanels: Dispatch<SetStateAction<Panels>>
  justSavedRef: RefObject<boolean>
}) {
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
    queryKey: personalKeys.notes,
    enabled: showNotes,
    retry: false,
    queryFn: listNotes,
  })
  const conflicts = useQuery({
    queryKey: personalKeys.conflicts,
    retry: false,
    queryFn: listConflicts,
  })
  const remote = useGithub(profile?.revision)
  // The owner replays a save by its key and body. Saving the same thing again
  // after a lost reply then answers with what was saved, not a stale revision.
  const lastSave = useRef<{ body: string; key: string }>(undefined)
  const selection = useMutation({
    mutationFn: () => {
      const body = {
        schema,
        expectedRevision: profile?.revision ?? null,
        documentIds: [...selected],
        goalIds: [...selectedGoals],
        spaceIds: [...selectedSpaces],
        // The owner replaces the whole selection, so what this screen does not
        // edit has to be sent back or it is removed.
        ...(profile?.window && { window: profile.window }),
      }
      const text = JSON.stringify(body)
      if (lastSave.current?.body !== text)
        lastSave.current = { body: text, key: crypto.randomUUID() }
      return change<Profile>(root, 'PUT', body, lastSave.current.key)
    },
    onSuccess: (saved) => {
      justSavedRef.current = true
      client.setQueryData(personalKeys.profile, saved)
    },
  })
  // Saving replaces this journey, which would drop keyboard focus on the page.
  useEffect(() => {
    if (!justSavedRef.current) return
    justSavedRef.current = false
    document
      .querySelector<HTMLElement>('#personal-context-selection > summary')
      ?.focus()
  }, [justSavedRef])
  const preview = useMutation({
    mutationFn: () =>
      change<Preview>(root + '/previews', 'POST', {
        schema,
        profileRevision: profile?.revision,
      }),
  })
  const differs = (choice: Set<string>, saved: string[] = []) =>
    choice.size !== saved.length || saved.some((id) => !choice.has(id))
  const dirty =
    !!profile &&
    (differs(selected, profile.documentIds) ||
      differs(selectedGoals, profile.goalIds) ||
      differs(selectedSpaces, profile.spaceIds))
  const unsaved =
    dirty ||
    (!profile && !!(selected.size || selectedGoals.size || selectedSpaces.size))
  const chosen = selected.size + selectedGoals.size + selectedSpaces.size
  // A conflict list this Theorem does not serve counts as none.
  const conflictCount = conflicts.data?.length ?? 0

  const isOpen = (panel: PanelId) =>
    panels[panel] ?? (panel === 'selection' && !profile)
  const setOpen = (panel: PanelId) => (open: boolean) =>
    setPanels((previous) => ({ ...previous, [panel]: open }))
  const show = (panel: PanelId) => {
    setOpen(panel)(true)
    document
      .querySelector<HTMLElement>(`#personal-context-${panel} > summary`)
      ?.focus()
  }
  const panel = (id: PanelId) => ({
    id: `personal-context-${id}`,
    open: isOpen(id),
    onOpenChange: setOpen(id),
  })
  const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

  return (
    <SettingsBox>
      <StatusLine
        summary={summarize({
          saved: !!profile,
          dirty: unsaved,
          selectedCount: chosen,
          conflictCount,
          remote,
        })}
        onShow={show}
      />
      <Panel
        {...panel('selection')}
        title="What’s included"
        hint={chosen ? counted(chosen, 'item') : 'Nothing'}
      >
        <p>
          {selected.size
            ? `${counted(selected.size, 'note')} selected`
            : 'No notes selected.'}
        </p>
        <p className="text-sm text-ink-muted">
          {counted(selectedGoals.size, 'Goal')} and{' '}
          {counted(selectedSpaces.size, 'Space')} selected. Nothing is shared by
          default.
        </p>
        {profile?.window && (
          <p className="text-sm text-ink-muted">
            A date window also applies: selected notes last updated outside it
            are left out. Change it with the <code>theorem vault</code> command.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            aria-expanded={showNotes}
            onClick={() => setShowNotes(!showNotes)}
          >
            {showNotes ? 'Hide notes' : 'Choose notes'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-expanded={showGoals}
            onClick={() => setShowGoals(!showGoals)}
          >
            {showGoals ? 'Hide Goals' : 'Choose Goals'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-expanded={showSpaces}
            onClick={() => setShowSpaces(!showSpaces)}
          >
            {showSpaces ? 'Hide Spaces' : 'Choose Spaces'}
          </Button>
        </div>
        {showNotes && (
          <fieldset className="max-h-48 overflow-auto">
            <legend className="sr-only">Notes to include</legend>
            {notes.isLoading && <p role="status">Loading notes…</p>}
            {notes.data && !notes.data.length && (
              <p>There are no notes of your own to include yet.</p>
            )}
            {notes.data
              // The owner refuses a read-only note, so it is not offered.
              ?.filter(
                (entry) =>
                  !entry.readOnly || selected.has(entry.document.documentId),
              )
              .map(({ path, document: note }) => (
                <Choice
                  key={note.documentId}
                  id={note.documentId}
                  label={path}
                  selected={selected}
                  onChange={setSelected}
                />
              ))}
            {/* A saved note that was since removed still has to be removable,
                or every later save is refused. */}
            {notes.data &&
              profile?.documentIds
                .filter(
                  (id) =>
                    !notes.data.some(
                      (entry) => entry.document.documentId === id,
                    ),
                )
                .map((id) => (
                  <Choice
                    key={id}
                    id={id}
                    label={`A selected note that is no longer available (${id})`}
                    selected={selected}
                    onChange={setSelected}
                  />
                ))}
          </fieldset>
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
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={selection.isPending || (!!profile && !dirty)}
            onClick={() => {
              setOpen('selection')(true)
              selection.mutate()
            }}
          >
            Save selection
          </Button>
          {profile && (
            <Button
              size="sm"
              variant="outline"
              disabled={dirty || preview.isPending}
              onClick={() => preview.mutate()}
            >
              Preview selection
            </Button>
          )}
          {openFolder && (
            <Button
              size="sm"
              variant="ghost"
              disabled={openFolder.isPending}
              onClick={() => openFolder.mutate()}
            >
              Open existing folder
            </Button>
          )}
        </div>
        {(selection.error || preview.error || notes.error) && (
          <p role="alert">
            {statusOf(selection.error) === 412
              ? 'The selection was changed somewhere else. Reload this page, then choose again.'
              : describeError(
                  selection.error ?? preview.error ?? notes.error,
                  'Files',
                )}
          </p>
        )}
        {preview.isPending && <p role="status">Preparing the preview…</p>}
        {!dirty && preview.data && (
          <div className="flex flex-col gap-2">
            <p>
              {preview.data.partial
                ? 'Only these notes can be included. Some selected notes have sources outside the allowed scope.'
                : 'Only these notes are included in the saved selection.'}
            </p>
            <ul className="max-h-40 overflow-auto text-sm wrap-anywhere">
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
            <code className="wrap-anywhere">
              theorem vault personal project personal --revision{' '}
              {profile?.revision} ./personal-context
            </code>
          </div>
        )}
      </Panel>
      <Panel
        {...panel('review')}
        title="Review changes"
        hint={conflictCount ? `${conflictCount} held` : undefined}
      >
        {profile && <ReviewFile profile={profile} />}
        <h3 className="font-medium">Held conflicts</h3>
        {conflicts.error && isUnserved(conflicts.error) ? (
          <p>This Theorem does not keep a list of held conflicts.</p>
        ) : (
          <HeldConflicts
            conflicts={conflicts}
            documentIds={profile?.documentIds ?? []}
          />
        )}
      </Panel>
      <Panel {...panel('history')} title="History">
        <History
          active={isOpen('history')}
          documentIds={profile?.documentIds ?? []}
          typedCount={
            (profile?.goalIds.length ?? 0) + (profile?.spaceIds.length ?? 0)
          }
          destination={remote.status.data?.destination}
        />
      </Panel>
      {profile && (
        <Panel
          {...panel('sync')}
          title="Private GitHub sync"
          hint={
            remote.status.data?.destination
              ? remote.status.data.status === 'ready'
                ? 'On'
                : 'Paused or waiting'
              : remote.status.data
                ? 'Off'
                : 'Optional'
          }
        >
          <Remote profile={profile} dirty={dirty} remote={remote} />
        </Panel>
      )}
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
      <span className="wrap-anywhere">{label}</span>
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
      {!!model.error && <p role="alert">{describeError(model.error)}</p>}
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
    queryFn: () =>
      theoremJson<{ spaces: Array<{ space: { id: string; title: string } }> }>(
        '/api/spaces/v1',
      ),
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

type Candidate = {
  schema: string
  profileRevision: number
  reviewKey: string
  archive: string
  changes?: unknown
}
type NoteConflict = { path: string; detail: string }
type NoteReview = {
  digest: string
  preview?: Array<{
    oldPath: string | null
    newPath: string | null
    basePosition: number | null
    before: string | null
    after: string | null
  }>
  plan: {
    edits: string[]
    creations: string[]
    deletions: string[]
    renames: Record<string, string>
    conflicts: NoteConflict[]
  }
}

function ReviewFile({ profile }: { profile: Profile }) {
  const client = useQueryClient()
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const reviewed = useMutation({
    mutationFn: async (input: File) => {
      if (input.size > 16 * 1024 * 1024)
        throw new Error(
          'This review file is too large for Settings. Review it with the local vault command.',
        )
      const bundle = JSON.parse(await input.text()) as {
        profileId?: string
        candidate?: Candidate
      } | null
      const candidate = bundle?.candidate
      const profileId = bundle?.profileId
      if (
        typeof profileId !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,96}$/.test(profileId) ||
        candidate?.schema !== schema ||
        typeof candidate.reviewKey !== 'string' ||
        typeof candidate.archive !== 'string'
      )
        throw new Error(
          'This review file does not match your current personal selection.',
        )
      const reviewRoot = root.replace(/personal$/, profileId)
      const source =
        profileId === 'personal'
          ? profile
          : await theoremJson<Profile>(reviewRoot)
      if (
        candidate.profileRevision !== source.revision ||
        (profileId !== 'personal' &&
          (source.parent?.profileId !== 'personal' ||
            source.parent.revision !== profile.revision))
      ) {
        throw new Error('The selection for this review has changed.')
      }
      // Do not trust a receipt or preview supplied with the uploaded file.
      const checked = {
        schema,
        profileRevision: candidate.profileRevision,
        reviewKey: candidate.reviewKey,
        archive: candidate.archive,
        changes: candidate.changes,
      }
      const answer = await change<NoteReview>(
        reviewRoot + '/reviews',
        'POST',
        checked,
      )
      return { checked, answer, reviewRoot }
    },
  })
  const approved = useMutation({
    mutationFn: ({
      checked,
      answer,
      reviewRoot,
    }: NonNullable<typeof reviewed.data>) =>
      change<{
        changed: number
        created: number
        renamed: number
        quarantined: unknown[]
        conflicts: NoteConflict[]
      }>(reviewRoot + '/applications', 'POST', {
        ...checked,
        reviewedDigest: answer.digest,
      }),
    // A refusal can follow a partial effect, so the lists are read again
    // either way.
    onSettled: () =>
      Promise.all(
        ['conflicts', 'revisions', 'content'].map((list) =>
          client.invalidateQueries({ queryKey: ['personal-context', list] }),
        ),
      ),
  })
  const review = reviewed.data
  const plan = review?.answer.plan
  const changes = plan
    ? plan.edits.length +
      plan.creations.length +
      plan.deletions.length +
      Object.keys(plan.renames).length
    : 0
  const held = plan?.conflicts.length ?? 0
  // Nothing is applied unless every change it would apply could be shown.
  const complete = !changes || !!review?.answer.preview?.length
  const busy = reviewed.isPending || approved.isPending
  const discard = () => {
    setFile(undefined)
    if (picker.current) picker.current.value = ''
    reviewed.reset()
    approved.reset()
  }
  return (
    <div className="flex min-w-0 flex-col gap-3 border-b border-separator pb-3">
      <h3 className="font-medium">Review an edit</h3>
      <p className="text-sm text-ink-muted">
        Save a proposal with <code>theorem vault personal prepare</code>. It can
        be prepared offline without credentials. Preview the file here before
        accepting the exact note bytes.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={picker}
          className="max-w-full min-w-0 text-sm"
          type="file"
          aria-label="Personal context review file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(event) => {
            setFile(event.currentTarget.files?.[0])
            reviewed.reset()
            approved.reset()
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!file || busy}
          onClick={() => file && reviewed.mutate(file)}
        >
          Preview edit
        </Button>
      </div>
      {reviewed.isPending && <p role="status">Checking the edit…</p>}
      {(reviewed.error || approved.error) && (
        <p role="alert">
          {[409, 412].includes(
            statusOf(reviewed.error ?? approved.error) ?? 0,
          ) &&
            'The selection or a note changed. Preview the file again; if it is still refused, export again and redo the edit. '}
          {describeError(reviewed.error ?? approved.error, 'Files')}
        </p>
      )}
      {/* The owner resumes an application by its review digest, so a lost
          reply is retried with the same one. */}
      {approved.error && !((statusOf(approved.error) ?? 500) < 500) && (
        <p>
          Theorem did not confirm the result. Choose Apply again: the same
          reviewed change is not applied twice.
        </p>
      )}
      {/* Once applied or held, the result below and the lists replace the plan. */}
      {plan && !approved.data && (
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
              Conflict: {path} · {detail}
            </li>
          ))}
        </ul>
      )}
      {!!held && !approved.data && (
        <p>
          Keep your local note, compare it with the current source in Files,
          then produce a new review. You can also hold the conflicting text here
          and compare it below.
        </p>
      )}
      {!approved.data &&
        plan?.conflicts.map(({ path }) => (
          <CurrentNote key={path} path={path} />
        ))}
      {review?.answer.preview?.map((edit) => (
        <details key={edit.newPath ?? edit.oldPath} open={changes === 1}>
          <summary className="cursor-pointer wrap-anywhere focus-visible:outline-2 focus-visible:outline-focus">
            {edit.newPath ?? edit.oldPath}
            {edit.basePosition !== null && ` · revision ${edit.basePosition}`}
          </summary>
          <div className="pt-2">
            <Compare
              name={edit.newPath ?? edit.oldPath ?? undefined}
              beforeLabel="Before"
              afterLabel="Proposed"
              before={edit.before}
              after={edit.after}
            />
          </div>
        </details>
      ))}
      {review && !review.answer.preview && (
        <p>
          Settings could not display the complete edit. Compare the local change
          with its original revision and review it with Theorem Vault.
        </p>
      )}
      {review && !approved.data && (
        <div className="flex flex-wrap items-start gap-2">
          {!held && !!changes && complete && (
            <Button
              size="sm"
              disabled={approved.isPending}
              onClick={() => approved.mutate(review)}
            >
              Apply reviewed changes
            </Button>
          )}
          {!!held && complete && (
            <ConfirmAction
              label={
                changes
                  ? `Apply ${changes} and hold ${held}`
                  : `Hold ${held} for later`
              }
              confirmLabel={changes ? 'Apply and hold' : 'Hold for review'}
              explanation={
                changes
                  ? 'The changes shown above are applied. The conflicting edits are not; Theorem keeps their text for you to compare.'
                  : 'No note changes. Theorem keeps the conflicting text for you to compare.'
              }
              disabled={approved.isPending}
              onConfirm={() => approved.mutate(review)}
            />
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={approved.isPending}
            onClick={discard}
          >
            Discard review
          </Button>
        </div>
      )}
      {approved.data && <p role="status">{outcome(approved.data)}</p>}
    </div>
  )
}

function outcome(result: {
  changed: number
  created: number
  renamed: number
  quarantined: unknown[]
  conflicts: unknown[]
}) {
  const held = result.conflicts.length
  if (!held)
    return 'Theorem applied the reviewed changes. Refresh the local folder when ready.'
  const applied =
    result.changed + result.created + result.renamed + result.quarantined.length
  // A conflict already settled for this same file is not listed again.
  return `${
    applied
      ? `Theorem applied ${counted(applied)} and did not apply ${held}`
      : `Theorem did not apply ${counted(held)}`
  }. Open conflicts are listed below. Your local files were not changed.`
}

const counted = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`

/** What Theorem holds at a conflicting path, before anything is held. */
function CurrentNote({ path }: { path: string }) {
  const current = useQuery({
    queryKey: personalKeys.content(path),
    retry: false,
    queryFn: () => readNote(path),
  })
  return (
    <details>
      <summary className="cursor-pointer text-sm wrap-anywhere focus-visible:outline-2 focus-visible:outline-focus">
        Current text in Theorem: {path}
      </summary>
      {current.isLoading && <p role="status">Reading the current note…</p>}
      {current.error && (
        <p role="alert">{describeError(current.error, 'Files')}</p>
      )}
      {current.data !== undefined && (
        <pre
          tabIndex={0}
          aria-label={`${path}, current text`}
          className="mt-2 max-h-48 overflow-auto rounded-md border border-separator p-2 text-xs wrap-break-word whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-focus"
        >
          {current.data?.text ?? 'Nothing is at this path now.'}
        </pre>
      )}
    </details>
  )
}
