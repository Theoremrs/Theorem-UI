// SOURCING: the settings frame's SettingsSection and SettingsBox and the
// personal-context-* parts for status, history and held conflicts. The server
// supplies every state shown.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import {
  SettingsBox,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { Button } from '@/components/ui/button'
import {
  ApprovalVisible,
  useAllowSettle,
} from '@/components/ui/use-allow-settle'
import { VisibleText } from '@/components/ui/visible-text'
import { visibleText } from '@/lib/theorem/visible-text'
import { useOpenFolder } from '@/lib/workspace/workspaces'
import {
  applyProposal,
  explain,
  isUnserved,
  listConflicts,
  listNotes,
  NotSent,
  PERSONAL_SCHEMA as schema,
  personalKeys,
  previewSelection,
  readNote,
  readProfile,
  reviewProposal,
  saveSelection,
  statusOf,
} from './personal-context-api'
import type { Candidate, Profile, ProfileState } from './personal-context-api'
import { HeldConflicts } from './personal-context-conflicts'
import { History } from './personal-context-history'
import {
  OwnerContext,
  useOwner,
  useSessionOwner,
} from './personal-context-owner'
import {
  Compare,
  ConfirmAction,
  Panel,
  projectCommand,
  useProposalCommand,
} from './personal-context-parts'
import type { ProposalCommand } from './personal-context-parts'
import { StatusLine, summarize } from './personal-context-status'
import type { PanelId } from './personal-context-status'

type Panels = Partial<Record<PanelId, boolean>>

const UNAVAILABLE = {
  unserved:
    'Personal context is not available from this Theorem server yet. Nothing has been selected or shared.',
  refused:
    'This sign-in cannot use personal context. It needs a sign-in that identifies you as a person. Nothing has been selected or shared.',
}

export function PersonalContextSection() {
  const session = useSessionOwner()
  return (
    <SettingsSection
      title="Personal context"
      description="Choose which of your notes make up your personal context. Write them to an ordinary folder, edit them with any tool, and review every change before it is applied. No model key is needed."
    >
      <p role="status" className={session.switched ? 'text-sm' : 'sr-only'}>
        {session.switched
          ? 'Your sign-in changed. What was on screen under the earlier sign-in has been cleared.'
          : ''}
      </p>
      {session.retainedOwner !== undefined && (
        <RetainedSelection
          key={session.retainedOwner}
          owner={session.retainedOwner}
          visible={session.owner !== undefined}
        />
      )}
      {session.owner === undefined &&
        (session.error ? (
          <Failed error={session.error} onRetry={session.retry} />
        ) : (
          <p role="status">Checking your selection…</p>
        ))}
    </SettingsSection>
  )
}

// Keep React state and file inputs, but remove private DOM from the document
// until this page has verified its owner again. A detached control can still
// receive a scripted click, so stop it before React dispatches to the form.
function RetainedSelection({
  owner,
  visible,
}: {
  owner: string
  visible: boolean
}) {
  const slot = useRef<HTMLDivElement>(null)
  const [screen] = useState(() => document.createElement('div'))
  // A browser can freeze the page before React commits the suspension.
  useLayoutEffect(() => {
    const detach = () => screen.remove()
    window.addEventListener('pagehide', detach)
    return () => window.removeEventListener('pagehide', detach)
  }, [screen])
  // Even if React batches suspension and verification into one commit,
  // reattach the very same controls once verification has succeeded.
  useLayoutEffect(() => {
    if (!visible) screen.remove()
    else if (!screen.parentNode) slot.current!.append(screen)
  })
  return (
    <div
      ref={slot}
      onClickCapture={(event) => {
        if (!screen.isConnected) event.stopPropagation()
      }}
    >
      {createPortal(
        <OwnerContext.Provider value={owner}>
          <ApprovalVisible.Provider value={visible}>
            <Selection />
          </ApprovalVisible.Provider>
        </OwnerContext.Provider>,
        screen,
      )}
    </div>
  )
}

function Failed({
  error,
  onRetry,
}: {
  error: unknown
  onRetry: () => unknown
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert">{explain(error)}</p>
      <Button size="sm" variant="outline" onClick={() => void onRetry()}>
        Retry
      </Button>
    </div>
  )
}

function Selection() {
  const owner = useOwner()
  const profile = useQuery({
    queryKey: personalKeys(owner).profile,
    retry: false,
    queryFn: () => readProfile(owner),
    // An unavailable answer is not asked for again when the window regains focus.
    staleTime: (query) =>
      query.state.data?.available === false ? Infinity : 0,
  })
  // Held here so saving a selection, which remounts the journey, keeps the
  // person where they were.
  const [panels, setPanels] = useState<Panels>({})
  const justSavedRef = useRef(false)
  // What was read before stays, with its review and unsaved ticks, when reading
  // it again fails. A lapsed sign-in is the exception.
  const data = statusOf(profile.error) === 401 ? undefined : profile.data
  if (profile.isPending) return <p role="status">Checking your selection…</p>
  return (
    <>
      {profile.error && (
        <Failed error={profile.error} onRetry={() => profile.refetch()} />
      )}
      {data &&
        (!data.available ? (
          <p role="status">{UNAVAILABLE[data.why]}</p>
        ) : (
          <Journey
            key={data.profile?.revision ?? 'new'}
            profile={data.profile}
            panels={panels}
            setPanels={setPanels}
            justSavedRef={justSavedRef}
          />
        ))}
    </>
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
  const owner = useOwner()
  const keys = personalKeys(owner)
  const [selected, setSelected] = useState(
    () => new Set(profile?.documentIds ?? []),
  )
  const [showNotes, setShowNotes] = useState(false)
  const openFolder = useOpenFolder()
  const notes = useQuery({
    queryKey: keys.notes,
    enabled: showNotes,
    retry: false,
    queryFn: () => listNotes(owner),
  })
  const conflicts = useQuery({
    queryKey: keys.conflicts,
    retry: false,
    queryFn: () => listConflicts(owner),
  })
  // One key and file for the next proposal, wherever its command is printed.
  const proposal = useProposalCommand()
  // Review keys a held edit's steps must not offer again.
  const [spent, setSpent] = useState<ReadonlySet<string>>(() => new Set())
  const spend = (reviewKey: string) =>
    setSpent((previous) => new Set(previous).add(reviewKey))
  // The server replays a save by its key and body. Saving the same thing again
  // after a lost reply then answers with what was saved, not a stale revision.
  const lastSave = useRef<{ body: string; key: string }>(undefined)
  const selection = useMutation({
    mutationFn: () => {
      const body = {
        schema,
        expectedRevision: profile?.revision ?? null,
        documentIds: [...selected],
        goalIds: profile?.goalIds ?? [],
        spaceIds: profile?.spaceIds ?? [],
        // The server replaces the whole selection, so what this screen does not
        // edit has to be sent back or it is removed.
        ...(profile?.window && { window: profile.window }),
      }
      const text = JSON.stringify(body)
      if (lastSave.current?.body !== text)
        lastSave.current = { body: text, key: crypto.randomUUID() }
      return saveSelection(owner, body, lastSave.current.key)
    },
    // The save can outlive Settings. Stop an older read before publishing it.
    onSuccess: async (saved) => {
      if (client.getQueryData(keys.profile) === undefined) return
      await client.cancelQueries({ queryKey: keys.profile, exact: true })
      client.setQueryData<ProfileState>(keys.profile, (current) => {
        // An ended owner has already cleared this query.
        if (!current) return undefined
        if (
          current.available &&
          current.profile &&
          current.profile.revision > saved.revision
        )
          return undefined
        justSavedRef.current = true
        return { available: true, profile: saved }
      })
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
    mutationFn: () => previewSelection(owner, profile?.revision),
  })
  const differs = (choice: Set<string>, saved: string[] = []) =>
    choice.size !== saved.length || saved.some((id) => !choice.has(id))
  const dirty = !!profile && differs(selected, profile.documentIds)
  const unsaved = dirty || (!profile && !!selected.size)
  // A conflict list this server does not serve counts as none.
  const conflictCount = conflicts.data?.conflicts.length ?? 0
  // A list that could not be read is unknown, not empty.
  const conflictsUnknown =
    !conflicts.data && !!conflicts.error && !isUnserved(conflicts.error)
  // Not this person's to list, but the panel says they are there while closed.
  const unattached = conflicts.data?.heldWithoutPerson ?? 0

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
          selectedCount: selected.size,
          conflictCount,
          conflictsUnknown,
        })}
        onShow={show}
      />
      <Panel
        {...panel('selection')}
        title="What’s included"
        hint={selected.size ? counted(selected.size, 'note') : 'Nothing'}
      >
        <p>
          {selected.size
            ? `${counted(selected.size, 'note')} selected`
            : 'No notes selected.'}
        </p>
        <p className="text-sm text-ink-muted">
          Nothing is included until you choose it.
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
              : explain(selection.error ?? preview.error ?? notes.error)}
          </p>
        )}
        {preview.isPending && <p role="status">Preparing the preview…</p>}
        {!dirty && preview.data && (
          <div className="flex flex-col gap-2">
            <p>These notes are in the saved selection.</p>
            <ul className="max-h-40 overflow-auto text-sm wrap-anywhere">
              {preview.data.documents.map(({ path, revision }) => (
                <li key={path}>
                  {path} · revision {revision.position}
                </li>
              ))}
            </ul>
            <p className="text-sm text-ink-muted">
              To write them to a folder, run this in a terminal signed in to
              Theorem as yourself. Choose your own folder path.
            </p>
            <code className="wrap-anywhere">
              {projectCommand(profile?.revision, proposal.folder)}
            </code>
          </div>
        )}
      </Panel>
      <Panel
        {...panel('review')}
        title="Review changes"
        hint={
          conflictCount
            ? `${conflictCount} held`
            : conflictsUnknown
              ? 'Could not check'
              : unattached
                ? `${unattached} not shown here`
                : undefined
        }
      >
        {profile && (
          <ReviewFile
            profile={profile}
            proposal={proposal}
            onPreviewed={spend}
          />
        )}
        <h3 className="font-medium">Held conflicts</h3>
        {conflicts.error && isUnserved(conflicts.error) ? (
          <p>This Theorem server does not keep a list of held conflicts.</p>
        ) : (
          <HeldConflicts
            conflicts={conflicts}
            documentIds={profile?.documentIds ?? []}
            revision={profile?.revision}
            spent={spent}
            onSpent={spend}
          />
        )}
      </Panel>
      <Panel {...panel('history')} title="History">
        <History
          active={isOpen('history')}
          documentIds={profile?.documentIds ?? []}
        />
      </Panel>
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

/** The review no longer says what would be written. */
const isStale = (error: unknown) => [409, 412].includes(statusOf(error) ?? 0)

/** An apply that was sent and got no answer, so it may have happened. */
const isLost = (error: unknown) =>
  !(error instanceof NotSent) && !((statusOf(error) ?? 500) < 500)

function ReviewFile({
  profile,
  proposal,
  onPreviewed,
}: {
  profile: Profile
  proposal: ProposalCommand
  onPreviewed: (reviewKey: string) => void
}) {
  const client = useQueryClient()
  const owner = useOwner()
  const picker = useRef<HTMLInputElement>(null)
  const result = useRef<HTMLParagraphElement>(null)
  const unconfirmed = useRef<HTMLParagraphElement>(null)
  const [file, setFile] = useState<File>()
  const reviewed = useMutation({
    mutationFn: async (input: File) => {
      if (input.size > 16 * 1024 * 1024)
        throw new Error(
          'This review file is too large for Settings. Review it with the local vault command.',
        )
      let bundle: { profileId?: string; candidate?: Candidate } | null
      try {
        bundle = JSON.parse(await input.text())
      } catch {
        throw new Error('This file is not a personal context review file.')
      }
      const candidate = bundle?.candidate
      // Whatever becomes of this file, its review key is not offered again.
      if (typeof candidate?.reviewKey === 'string')
        onPreviewed(candidate.reviewKey)
      const profileId = bundle?.profileId
      if (typeof profileId === 'string' && profileId !== 'personal')
        throw new Error(
          'This proposal is for another selection. Settings reviews your personal selection only.',
        )
      if (
        profileId !== 'personal' ||
        candidate?.schema !== schema ||
        typeof candidate.reviewKey !== 'string' ||
        typeof candidate.archive !== 'string'
      )
        throw new Error(
          'This review file does not match your current personal selection.',
        )
      if (candidate.profileRevision !== profile.revision)
        throw new Error(
          'This proposal was made for an earlier selection. Write your selection into a new folder and make the edit again.',
        )
      // Do not trust a receipt or preview supplied with the uploaded file.
      const checked = {
        schema,
        profileRevision: candidate.profileRevision,
        reviewKey: candidate.reviewKey,
        archive: candidate.archive,
        changes: candidate.changes,
      }
      const answer = await reviewProposal(owner, checked)
      return { checked, answer }
    },
    // Whatever the answer, another proposal needs another key and file.
    onSettled: () => proposal.next(),
  })
  // Set while an apply has gone unanswered. A later try that fails says nothing
  // about that one.
  const [unanswered, setUnanswered] = useState(false)
  const approved = useMutation({
    mutationFn: ({ checked, answer }: NonNullable<typeof reviewed.data>) =>
      applyProposal(owner, checked, answer.digest),
    onSuccess: () => setUnanswered(false),
    onError: (error) => {
      if (isLost(error)) setUnanswered(true)
      else if (isStale(error)) setUnanswered(false)
    },
    // A refusal can follow a partial effect, so the lists are read again
    // either way.
    onSettled: () =>
      Promise.all(
        ['conflicts', 'revisions', 'content'].map((list) =>
          client.invalidateQueries({
            queryKey: ['personal-context', owner, list],
          }),
        ),
      ),
  })
  // A refused apply leaves a review that no longer says what would be written,
  // so it is not shown or offered again. A lost reply keeps it, to be retried.
  const stale = isStale(approved.error)
  const previewEdit = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (stale) previewEdit.current?.focus()
  }, [stale])
  // A lost reply: the result is unknown and the same apply can be sent again.
  const lost = !!approved.error && isLost(approved.error)
  const unknown = lost || (unanswered && !!approved.error && !stale)
  // The buttons pressed are gone or were disabled, so focus is put on the answer.
  useEffect(() => {
    if (approved.data) result.current?.focus()
  }, [approved.data])
  useEffect(() => {
    if (unknown) unconfirmed.current?.focus()
  }, [unknown])
  const review = stale ? undefined : reviewed.data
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
  const canApplyDirectly = Boolean(
    review && !approved.data && !held && changes && complete,
  )
  const { allowButtonProps } = useAllowSettle(
    canApplyDirectly,
    review?.answer.digest ?? '',
  )
  const forgetApply = () => {
    approved.reset()
    setUnanswered(false)
  }
  const discard = () => {
    setFile(undefined)
    if (picker.current) picker.current.value = ''
    reviewed.reset()
    forgetApply()
    picker.current?.focus()
  }
  return (
    <div className="flex min-w-0 flex-col gap-3 border-b border-separator pb-3">
      <h3 className="font-medium">Review an edit</h3>
      <p className="text-sm text-ink-muted">
        Save a proposal from your folder. This works offline and needs no
        sign-in: <code className="wrap-anywhere">{proposal.command}</code>.
        Preview the file here to see the exact text before anything is written.
      </p>
      <p className="text-sm text-ink-muted">
        Each proposal needs its own folder, review key and file name. The names
        above change after you preview a file; if you used them and did not
        preview the file, choose new ones. After applying, write your selection
        into a new folder before you edit again.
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
            forgetApply()
          }}
        />
        <Button
          ref={previewEdit}
          size="sm"
          variant="outline"
          disabled={!file || busy}
          onClick={() => {
            forgetApply()
            if (file) reviewed.mutate(file)
          }}
        >
          Preview edit
        </Button>
      </div>
      {(reviewed.error || approved.error) && (
        <p role="alert">
          {statusOf(reviewed.error) === 409 &&
            'Theorem would not accept this proposal, and nothing was written. If its review key was used before, run the command above again, keeping the name of the folder you edited. '}
          {statusOf(reviewed.error) === 412 &&
            'The selection changed after this file was prepared, so nothing was written. Prepare the file again from the current selection. '}
          {/* Only a change that alters the reviewed plan is refused. */}
          {statusOf(approved.error) === 412 &&
            'Something changed after your review that changes what would be written, so nothing was written. Preview the file again to see where it stands. '}
          {statusOf(approved.error) === 409 &&
            'That review is no longer current. Preview the file again. '}
          {explain(reviewed.error ?? approved.error)}
        </p>
      )}
      {/* The server resumes an application by its review digest, so a lost
          reply is retried with the same one. */}
      {unknown && (
        <p ref={unconfirmed} tabIndex={-1}>
          {lost
            ? 'Theorem did not confirm the result.'
            : 'The result of your earlier attempt is still unknown.'}{' '}
          Choose Apply again: the same reviewed change is not applied twice.
        </p>
      )}
      {/* Once applied or held, the result below and the lists replace the plan. */}
      {plan && !approved.data && (
        <ul className="text-sm">
          {plan.edits.map((path) => (
            <li key={`edit/${path}`}>
              Edit <VisibleText text={path} />
            </li>
          ))}
          {plan.creations.map((path) => (
            <li key={`create/${path}`}>
              Create <VisibleText text={path} />
            </li>
          ))}
          {plan.deletions.map((path) => (
            <li key={`retire/${path}`}>
              Retire <VisibleText text={path} /> (recoverable in Theorem)
            </li>
          ))}
          {Object.entries(plan.renames).map(([from, to]) => (
            <li key={`move/${from}`}>
              Move <VisibleText text={from} /> to <VisibleText text={to} />
            </li>
          ))}
          {plan.conflicts.map(({ path, detail }) => (
            <li key={`conflict/${path}`}>
              Conflict: <VisibleText text={path} /> ·{' '}
              <VisibleText text={detail} />
            </li>
          ))}
        </ul>
      )}
      {!!held && !approved.data && (
        <p>
          Compare your edit with the current note below. To redo it, write your
          selection into a new folder, make the edit there and prepare a new
          proposal. You can also hold the conflicting text here and compare it
          under Held conflicts.
        </p>
      )}
      {!approved.data &&
        plan?.conflicts.map(({ path }) => (
          <CurrentNote key={path} path={path} />
        ))}
      {review?.answer.preview?.map((edit) => (
        <details key={edit.newPath ?? edit.oldPath} open>
          <summary className="cursor-pointer wrap-anywhere focus-visible:outline-2 focus-visible:outline-focus">
            <VisibleText text={edit.newPath ?? edit.oldPath ?? ''} />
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
          Settings could not display the complete edit. Review it in a terminal
          with <code>theorem vault personal review</code>.
        </p>
      )}
      {review && !approved.data && (
        <div className="flex flex-wrap items-start gap-2">
          {!held && !!changes && complete && (
            <Button
              size="sm"
              {...allowButtonProps(
                () => approved.mutate(review),
                approved.isPending,
              )}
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
              settleKey={review.answer.digest}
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
      {/* Present before anything is said in it, so that it is announced. */}
      <p ref={result} role="status" tabIndex={-1} className="empty:sr-only">
        {reviewed.isPending
          ? 'Checking the edit…'
          : approved.isPending
            ? 'Applying…'
            : approved.data
              ? outcome(approved.data)
              : ''}
      </p>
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
  if (!held) return 'Theorem applied the reviewed changes.'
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
  const owner = useOwner()
  const current = useQuery({
    queryKey: personalKeys(owner).content(path),
    retry: false,
    queryFn: () => readNote(owner, path),
  })
  return (
    <details>
      <summary className="cursor-pointer text-sm wrap-anywhere focus-visible:outline-2 focus-visible:outline-focus">
        Current text in Theorem: <VisibleText text={path} />
      </summary>
      {current.isLoading && <p role="status">Reading the current note…</p>}
      {current.error && <p role="alert">{explain(current.error)}</p>}
      {current.data !== undefined && (
        <pre
          tabIndex={0}
          role="region"
          aria-label={`${visibleText(path)}, current text`}
          className="mt-2 max-h-48 overflow-auto rounded-md border border-separator p-2 text-xs wrap-break-word whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-focus"
        >
          {current.data?.text !== undefined ? (
            <VisibleText text={current.data.text} />
          ) : (
            'Nothing is at this path now.'
          )}
        </pre>
      )}
    </details>
  )
}
