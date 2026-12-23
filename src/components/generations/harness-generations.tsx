// SOURCING: the settings frame's SettingsSection and SettingsBox, the response
// styles' ConfirmAction (a coss AlertDialog) and LeaveGuard, ui/textarea and
// ui/button. Every state shown is one the server supplied.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import {
  SettingsBox,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { ConfirmAction } from '@/components/settings/styles/confirm-action'
import { LeaveGuard } from '@/components/settings/styles/editor-parts'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  AccountChanged,
  codeOf,
  explain,
  HARNESS_QUERIES,
  harnessKey,
  heldUnder,
  INSTRUCTIONS_MAX_BYTES,
  noRoom,
  readHarness,
  sendChange,
  statusOf,
  unconfirmed,
} from './harness-generations-api'
import type { Change, HarnessState, Incumbent } from './harness-generations-api'
import { useSessionOwner } from './harness-generations-owner'

type Enrolled = Extract<HarnessState, { kind: 'enrolled' }>
type Entry = Enrolled['history'][number]
/** Text being written. */
type Draft = {
  text: string
  /** The generation that was active when it was begun. */
  base: number
  /** The sign-in it was last written under. */
  owner: string
  /** It differed from the active instructions when last written. */
  dirty: boolean
  /** A save of it left and was not seen to be refused. */
  sent: boolean
  /** Why the server refused the last save of it, if it said. */
  refused?: string
  /** It was refused for want of room, so saving it again will be too. */
  full?: boolean
}
/** The change being confirmed, and what was active when it was asked. */
type Asked =
  | { how: 'save' | 'off'; base: Incumbent }
  | { how: 'restore'; from: number; base: Incumbent }
/** Changes the text held for one harness. */
type Hold = (
  id: string,
  next: (draft: Draft | undefined) => Draft | undefined,
) => void
type Notice = { tone: 'ok' | 'error'; text: string }

const OwnerContext = createContext('')

const UNAVAILABLE = {
  unserved:
    'Harness generations are not available from this Theorem server yet. Your chats work as before.',
  person:
    'This sign-in cannot use harness generations. It needs a sign-in that identifies you as a person.',
}

const REACH =
  'They also apply when Theorem works without you, such as on a task assigned to it or work an agent starts. They can end up in web searches, so put no passwords or other secrets in them.'

const UNDER_WAY = 'Work already under way keeps the instructions it has.'

const NOT_EVALUATED =
  'Theorem has not evaluated these instructions: nothing has tested whether they help.'

export function HarnessGenerationsSection() {
  const session = useSessionOwner()
  const client = useQueryClient()
  // Held by harness, above everything that is cleared when the sign-in changes,
  // and shown only once a fresh read returns that harness again.
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(
    () => new Map(),
  )
  const hold = useCallback<Hold>(
    (id, next) =>
      setDrafts((held) => {
        const draft = next(held.get(id))
        if (draft === held.get(id)) return held
        const after = new Map(held)
        if (draft) after.set(id, draft)
        else after.delete(id)
        return after
      }),
    [],
  )
  /** Whether what is on screen is unsaved; undefined while nothing is. */
  const [onScreen, setOnScreen] = useState<boolean>()
  const unsaved = onScreen ?? [...drafts.values()].some((draft) => draft.dirty)
  const view = session.owner
  // What was read for any other view is dropped, not only hidden.
  useEffect(() => {
    client.removeQueries({
      queryKey: [HARNESS_QUERIES],
      predicate: (query) => query.queryKey[1] !== view,
    })
  }, [client, view])
  return (
    <>
      <p role="status" className={session.switched ? 'text-sm' : 'sr-only'}>
        {session.switched
          ? 'Your sign-in changed, so this page was cleared and read again.'
          : ''}
      </p>
      <LeaveGuard dirty={unsaved} />
      {view !== undefined ? (
        // Nothing on screen outlives the person it was read for.
        <OwnerContext.Provider key={view} value={view}>
          <Harness
            view={view}
            drafts={drafts}
            hold={hold}
            onUnsaved={setOnScreen}
          />
        </OwnerContext.Provider>
      ) : session.error ? (
        <Failed error={session.error} onRetry={session.retry} />
      ) : (
        <p role="status">Checking your harness…</p>
      )}
    </>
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

const activeOrdinal = (state: HarnessState) =>
  state.kind === 'enrolled' ? state.identity.current_generation_ordinal : 0

/** The active instructions already are what was sent, or the change is made. */
function shows(state: HarnessState, change: Change) {
  if (state.kind !== 'enrolled') return false
  if (change.kind === 'enroll') return true
  if (activeOrdinal(state) <= change.base.ordinal) return false
  if (change.kind === 'off') return state.active === ''
  if (change.kind === 'save')
    return state.active === normalized(change.instructions)
  const newest = state.history[0]?.adoption_kind
  return (
    newest?.kind === 'restoration' &&
    newest.restored_from_ordinal === change.from
  )
}

/** Blank text is stored as no instructions. */
const normalized = (text: string) => (text.trim() ? text : '')

function invalid(text: string) {
  if (new TextEncoder().encode(text).length > INSTRUCTIONS_MAX_BYTES)
    return 'Instructions can be at most 16 KiB. Shorten them to save.'
  if (text.includes('\0')) return 'Instructions must be plain text.'
}

function Harness({
  view,
  drafts,
  hold,
  onUnsaved,
}: {
  view: string
  drafts: ReadonlyMap<string, Draft>
  hold: Hold
  onUnsaved: (unsaved: boolean | undefined) => void
}) {
  const owner = useContext(OwnerContext)
  const query = useQuery({
    queryKey: harnessKey(view),
    retry: false,
    queryFn: () => readHarness(owner),
    // An unavailable answer is not asked for again when the window regains focus.
    staleTime: (current) =>
      current.state.data &&
      ['unserved', 'person'].includes(current.state.data.kind)
        ? Infinity
        : 0,
  })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>()
  /** The newest generation the server said it recorded. */
  const [recorded, setRecorded] = useState(0)
  // Held once, so asking for one change drops what was said about another.
  const [asked, setAsked] = useState<Asked>()
  const keys = useRef(new Map<string, string>())
  const announced = useRef<HTMLParagraphElement>(null)
  const alerted = useRef<HTMLParagraphElement>(null)
  // A button that was pressed may be gone, so focus goes to what happened.
  useEffect(() => {
    if (!notice) return
    const said = notice.tone === 'ok' ? announced : alerted
    said.current?.focus()
  }, [notice])

  // What was read stays through a failed read, unless the failure says it is
  // no longer this person's to see.
  const lapsed =
    statusOf(query.error) === 401 ||
    codeOf(query.error) === 'product_identity_changed' ||
    query.error instanceof AccountChanged
  const data = lapsed ? undefined : query.data
  const harnessId =
    data?.kind === 'enrolled' ? heldUnder(data.identity) : undefined
  const draft = harnessId === undefined ? undefined : drafts.get(harnessId)
  // Only a read says whose text this is. Without a harness there is none.
  const unsaved =
    data?.kind === 'enrolled'
      ? !!draft && normalized(draft.text) !== data.active
      : data?.kind === 'absent'
        ? false
        : undefined
  useEffect(() => {
    onUnsaved(unsaved)
    return () => onUnsaved(undefined)
  }, [onUnsaved, unsaved])

  /** Reads again, and answers only with what this read returned. */
  const reread = async () => {
    const result = await query.refetch()
    return result.error ? undefined : result.data
  }

  async function submit(change: Change) {
    setBusy(true)
    setNotice(undefined)
    const id = harnessId ?? ''
    /** Marks the held text as sent, or as not and why. */
    const mark = (sent: boolean, refused?: string, full?: boolean) => {
      if (change.kind === 'save')
        hold(id, (held) => held && { ...held, sent, refused, full })
    }
    const why = (error: unknown, state: HarnessState | undefined) =>
      explain(error, {
        kind: change.kind,
        on: state?.kind === 'enrolled' && state.active !== '',
      })
    const say = (tone: Notice['tone'], text: string) =>
      setNotice({ tone, text })
    const done = (ordinal: number, fresh: HarnessState | undefined) => {
      setRecorded(ordinal)
      const current = fresh ? activeOrdinal(fresh) : 0
      // Kept until a read shows the saved text, so the box never goes back.
      if (change.kind === 'save' && current >= ordinal)
        hold(id, () => undefined)
      // Turning off keeps unsaved text, and only unsaved text. This person
      // made the newer generation, so the text is not behind it.
      if (change.kind === 'off')
        hold(id, (held) =>
          held?.dirty ? { ...held, base: ordinal } : undefined,
        )
      const what = {
        enroll: 'Harness generations are on.',
        off: `Your instructions are off. Saved as Generation ${ordinal}. Your next message runs without any.`,
        save: `Saved as Generation ${ordinal}. Your next message uses it.`,
        restore: `Restored as Generation ${ordinal}. Your next message uses it. What earlier turns did is not undone.`,
      }[change.kind]
      say(
        'ok',
        current > ordinal
          ? `Recorded as Generation ${ordinal}. Generation ${current} has since become active.`
          : what,
      )
    }
    try {
      const ordinal = await sendChange(owner, change, id, keys.current, mark)
      done(ordinal, await reread())
    } catch (error) {
      // The new owner is already published; this screen is about to go.
      if (error instanceof AccountChanged) return
      if (!unconfirmed(error)) {
        const code = codeOf(error)
        // What can still be done about a full history is worked out when it is
        // shown, since turning off may have happened by then.
        if (code === 'harness_generation_history_full')
          mark(false, undefined, true)
        else
          mark(
            false,
            code === 'harness_generation_stale'
              ? 'The active generation had changed.'
              : why(error, data),
          )
      }
      if (unconfirmed(error)) {
        const fresh = await reread()
        if (fresh && shows(fresh, change)) {
          done(activeOrdinal(fresh), fresh)
        } else {
          say(
            'error',
            `${explain(error)} Theorem did not confirm the change, so it may not have happened.${draft ? ' Your text is kept.' : ''} You can try again; the same request is not applied twice.`,
          )
        }
      } else if (codeOf(error) === 'harness_generation_stale') {
        await reread()
        say(
          'error',
          `The active generation changed since you read it, so nothing was changed.${draft ? ' Your text is kept.' : ''} Check what is active now, then try again.`,
        )
      } else {
        const fresh = await reread()
        say('error', why(error, fresh ?? data))
      }
    } finally {
      setBusy(false)
    }
  }

  const screen = () => {
    if (query.isPending) return <p role="status">Checking your harness…</p>
    if (!data) return null
    if (data.kind === 'unserved' || data.kind === 'person')
      return (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status">{UNAVAILABLE[data.kind]}</p>
          <Button
            size="sm"
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Check again
          </Button>
        </div>
      )
    if (data.kind === 'absent')
      return (
        <SettingsSection title="Turn on">
          <SettingsBox>
            <div className="flex flex-col items-start gap-2 p-3">
              <p>
                Turning this on changes nothing about how Theorem answers. It
                starts a history at Generation 1, with no instructions, so you
                can add your own.
              </p>
              <p className="text-sm text-ink-muted">
                The history cannot be removed yet. Turning your instructions off
                puts chat turns back to how they are now.
              </p>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void submit({ kind: 'enroll' })}
              >
                Turn on
              </Button>
            </div>
          </SettingsBox>
        </SettingsSection>
      )
    const behind = activeOrdinal(data) < recorded
    return (
      <>
        {behind && (
          <p role="status">
            Theorem recorded Generation {recorded}, but this page has not read
            it yet.{' '}
            <Button
              size="xs"
              variant="outline"
              onClick={() => void query.refetch()}
            >
              Reload
            </Button>
          </p>
        )}
        <Instructions
          state={data}
          draft={draft}
          onDraft={(next) => hold(heldUnder(data.identity), () => next)}
          locked={busy || behind}
          asked={asked}
          onAsk={setAsked}
          onSubmit={submit}
        />
        <History
          state={data}
          locked={busy || behind}
          asked={asked}
          onAsk={setAsked}
          onSubmit={submit}
        />
      </>
    )
  }

  return (
    <>
      {query.error && (
        <Failed error={query.error} onRetry={() => query.refetch()} />
      )}
      <p
        ref={announced}
        tabIndex={-1}
        role="status"
        className={notice?.tone === 'ok' || busy ? 'text-sm' : 'sr-only'}
      >
        {busy ? 'Waiting for Theorem…' : notice?.tone === 'ok' && notice.text}
      </p>
      <p
        ref={alerted}
        tabIndex={-1}
        role="alert"
        className={notice?.tone === 'error' ? 'text-sm' : 'sr-only'}
      >
        {notice?.tone === 'error' && notice.text}
      </p>
      {screen()}
    </>
  )
}

function Instructions({
  state,
  draft,
  onDraft,
  locked,
  asked,
  onAsk,
  onSubmit,
}: {
  state: Enrolled
  draft: Draft | undefined
  onDraft: (draft: Draft | undefined) => void
  locked: boolean
  asked: Asked | undefined
  onAsk: (asked: Asked | undefined) => void
  onSubmit: (change: Change) => Promise<void>
}) {
  const id = useId()
  const owner = useContext(OwnerContext)
  const current: Incumbent = {
    ordinal: state.identity.current_generation_ordinal,
    digest: state.identity.current_adopted_composition_digest,
  }
  // A newer generation closes it: what would be replaced was never shown.
  const moved =
    !!asked && asked.how !== 'restore' && asked.base.ordinal !== current.ordinal
  const asking = (how: 'save' | 'off') => ({
    open: asked?.how === how && !moved,
    onOpenChange: (open: boolean) =>
      onAsk(open ? { how, base: current } : undefined),
  })
  const text = draft?.text ?? state.active ?? ''
  const changed = !!draft && normalized(draft.text) !== state.active
  // Someone saved or restored since this text was begun.
  const stale = changed && draft.base !== current.ordinal
  const problem = draft && invalid(draft.text)
  const next = current.ordinal + 1
  const removes = !normalized(text)
  // Written under an earlier sign-in, and shown again for the same harness.
  const returned = changed && draft.owner !== owner
  return (
    <SettingsSection
      title="Your instructions"
      description={`Theorem adds these to the chat turns that run for you, starting with your next message. ${REACH}`}
    >
      <SettingsBox>
        <div className="flex flex-col gap-2 p-3">
          <p>
            <strong>Generation {current.ordinal} is active.</strong>{' '}
            <span className="text-ink-muted">
              {state.unavailable
                ? 'Theorem cannot run it.'
                : state.active
                  ? NOT_EVALUATED
                  : 'It has no instructions.'}
            </span>
          </p>
          {state.unavailable && (
            <p role="alert">
              Theorem cannot run the active generation, so your chat turns are
              refused. Save new instructions or restore an earlier generation.
            </p>
          )}
          <label htmlFor={id} className="text-sm font-medium">
            Instructions
          </label>
          <Textarea
            id={id}
            value={text}
            readOnly={locked}
            aria-describedby={problem ? `${id}-problem` : undefined}
            aria-invalid={!!problem}
            className="max-h-96 min-h-32"
            onChange={(event) =>
              onDraft({
                text: event.target.value,
                // Begun again once nothing differs from what is active.
                base: changed ? draft.base : current.ordinal,
                owner,
                dirty: normalized(event.target.value) !== state.active,
                sent: false,
              })
            }
          />
          {problem && (
            <p id={`${id}-problem`} role="alert" className="text-sm">
              {problem}
            </p>
          )}
          {returned && (
            <p role="status" className="text-sm">
              {draft.sent
                ? 'Your sign-in changed while a save of this text was on its way, so it may not have happened. Check what is active, then save again if you still want it.'
                : [
                    'Your sign-in changed. This is your unsaved text. Nothing was saved.',
                    ...(draft.refused ? [draft.refused] : []),
                    ...(draft.full
                      ? [
                          noRoom({ kind: 'save', on: state.active !== '' }),
                          'Copy your text if you want to keep it.',
                        ]
                      : ['Press Save again to keep it.']),
                  ].join(' ')}
            </p>
          )}
          {moved && (
            <p role="alert" className="text-sm">
              Generation {current.ordinal} became active while you were
              deciding, so nothing was sent.
            </p>
          )}
          {stale && (
            <div className="flex flex-col gap-1 text-sm">
              <p role="status">
                Generation {current.ordinal} became active after you began this
                text. Saving replaces its instructions with yours.
              </p>
              <Exact
                label={`Instructions in Generation ${current.ordinal}`}
                text={state.active}
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <ConfirmAction
              label={stale ? `Save over Generation ${current.ordinal}` : 'Save'}
              title={
                removes
                  ? 'Remove your instructions?'
                  : 'Use these instructions?'
              }
              description={
                removes
                  ? `This saves Generation ${next} with no instructions. Your next message runs without any. ${UNDER_WAY} Earlier generations are kept.`
                  : `This saves Generation ${next} and makes it active from your next message. ${REACH} ${NOT_EVALUATED} Generation ${current.ordinal} is kept and can be restored.`
              }
              confirmLabel={`Save as Generation ${next}`}
              disabled={locked || !changed || !!problem}
              {...asking('save')}
              onConfirm={() =>
                asked &&
                void onSubmit({
                  kind: 'save',
                  base: asked.base,
                  instructions: text,
                })
              }
            />
            {/* Offered for anything that is active, readable or not. */}
            {state.active !== '' && (
              <ConfirmAction
                label="Turn instructions off"
                title="Turn your instructions off?"
                description={`This saves Generation ${next} with no instructions. Your next message runs without any. ${UNDER_WAY} Earlier generations are kept.`}
                confirmLabel="Turn off"
                disabled={locked}
                {...asking('off')}
                onConfirm={() =>
                  asked && void onSubmit({ kind: 'off', base: asked.base })
                }
              />
            )}
            {draft && (
              <Button
                size="xs"
                variant="ghost"
                disabled={locked}
                onClick={() => onDraft(undefined)}
              >
                Discard my changes
              </Button>
            )}
            {changed && (
              <span className="text-sm text-ink-muted">Not saved</span>
            )}
          </div>
        </div>
      </SettingsBox>
    </SettingsSection>
  )
}

function Exact({ label, text }: { label: string; text: string | null }) {
  if (text === null) return <p>{label} could not be read.</p>
  if (!text) return <p>{label}: none.</p>
  return (
    <pre
      tabIndex={0}
      role="region"
      aria-label={label}
      className="max-h-48 overflow-auto rounded-md border border-separator p-2 text-xs wrap-break-word whitespace-pre-wrap focus-visible:outline-2 focus-visible:outline-focus"
    >
      {text}
    </pre>
  )
}

function origin({ adoption_kind: how }: Entry) {
  if (how.kind === 'restoration')
    return `Restored from Generation ${how.restored_from_ordinal}`
  return how.kind === 'genesis_enrollment' ? 'Turned on' : 'Saved by you'
}

function History({
  state,
  locked,
  asked,
  onAsk,
  onSubmit,
}: {
  state: Enrolled
  locked: boolean
  asked: Asked | undefined
  onAsk: (asked: Asked | undefined) => void
  onSubmit: (change: Change) => Promise<void>
}) {
  const current: Incumbent = {
    ordinal: state.identity.current_generation_ordinal,
    digest: state.identity.current_adopted_composition_digest,
  }
  const restoring = asked?.how === 'restore' ? asked : undefined
  const moved = !!restoring && restoring.base.ordinal !== current.ordinal
  return (
    <SettingsSection
      title="History"
      description="Every save and restore is kept as its own generation."
    >
      {moved && (
        <p role="alert" className="text-sm">
          Generation {current.ordinal} became active while you were deciding, so
          nothing was restored. Check what is active, then restore again if you
          still want Generation {restoring.from}.
        </p>
      )}
      <SettingsBox>
        <ol className="divide-y divide-separator">
          {state.history.map((entry) => (
            <li key={entry.ordinal} className="flex flex-col gap-1 p-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium">Generation {entry.ordinal}</span>
                <span className="text-sm text-ink-muted">
                  {origin(entry)} ·{' '}
                  {new Date(entry.adopted_at_unix_ms).toLocaleString()}
                </span>
                {entry.ordinal === current.ordinal && (
                  <span
                    aria-current="true"
                    className="rounded-md bg-selected px-1.5 text-sm"
                  >
                    Active
                  </span>
                )}
                {/* Restoring what is already active is not a change. */}
                {entry.instructions !== null &&
                  entry.adopted_composition_digest !== current.digest && (
                    <span className="ms-auto">
                      <ConfirmAction
                        label="Restore"
                        ariaLabel={`Restore Generation ${entry.ordinal}`}
                        title={`Restore Generation ${entry.ordinal}?`}
                        description={`Its instructions become active again as Generation ${current.ordinal + 1}, replacing Generation ${current.ordinal} from your next message. This does not undo anything earlier turns did, and Theorem has not evaluated them.${entry.instructions === '' ? ` ${UNDER_WAY}` : ''}`}
                        confirmLabel={`Restore Generation ${entry.ordinal}`}
                        disabled={locked}
                        open={restoring?.from === entry.ordinal && !moved}
                        onOpenChange={(open) =>
                          onAsk(
                            open
                              ? {
                                  how: 'restore',
                                  from: entry.ordinal,
                                  base: current,
                                }
                              : undefined,
                          )
                        }
                        onConfirm={() =>
                          restoring &&
                          void onSubmit({
                            kind: 'restore',
                            base: restoring.base,
                            from: entry.ordinal,
                            digest: entry.adopted_composition_digest,
                          })
                        }
                      />
                    </span>
                  )}
              </div>
              <details>
                <summary className="cursor-pointer text-sm text-ink-muted focus-visible:outline-2 focus-visible:outline-focus">
                  Instructions
                  <span className="sr-only">
                    {' '}
                    in Generation {entry.ordinal}
                  </span>
                </summary>
                <Exact
                  label={`Instructions in Generation ${entry.ordinal}`}
                  text={entry.instructions}
                />
              </details>
            </li>
          ))}
        </ol>
      </SettingsBox>
    </SettingsSection>
  )
}
