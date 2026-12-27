// SOURCING: ui/dialog over Base UI Dialog, coss input and textarea, react-markdown + remark-gfm with the prose-theorem typography (as MarkdownDocument reads), lib/theorem/automatic-runs over Theorem's automatic-run routes; the start and the run's status are Theorem's, this only shows them
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode, RefObject } from 'react'
import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Input } from '@/components/coss/input'
import { Textarea } from '@/components/coss/textarea'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Icon } from '@/components/icons'
import {
  ACCOUNT_CHANGED,
  LIMIT_BOUNDS,
  accountOf,
  automaticRunQuery,
  automaticRunsMissing,
  automaticRunsQuery,
  formatSeconds,
  isFinal,
  isUnverified,
  startProblem,
  stateLabel,
  stopProblem,
  timeLine,
  useStartAutomaticRun,
  useStopAutomaticRun,
} from '@/lib/theorem/automatic-runs'
import type {
  AutomaticRun,
  AutomaticRunSummary,
  LimitDraft,
  UnverifiedRun,
} from '@/lib/theorem/automatic-runs'
import {
  bootstrap,
  describeError,
  hasStatus,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import {
  resolvedModel,
  useModelCatalog,
  usePickedModels,
} from '@/lib/theorem/models'
import { useAutomaticRunsDialog } from './automatic-runs-store'

export function AutomaticRunsDialog() {
  const open = useAutomaticRunsDialog((state) => state.open)
  const setOpen = useAutomaticRunsDialog((state) => state.setOpen)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        data-cdf-surface="automatic-runs"
        className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto overscroll-contain break-words sm:max-w-xl"
      >
        <SignedIn />
      </DialogContent>
    </Dialog>
  )
}

/**
 * Whose dialog this is, read afresh each time it opens and followed while it is
 * open. Nothing of a run or a goal is shown until it is known.
 */
function useAccount() {
  const claim = useAutomaticRunsDialog((state) => state.claim)
  const [known, setKnown] = useState<{ account?: string; error?: unknown }>({})
  useEffect(() => {
    let current = true
    let unsubscribe = () => {}
    const signedIn = (session: { tenantId?: string; principalId?: string }) => {
      const account = accountOf(session)
      claim(account)
      setKnown({ account })
    }
    bootstrap(true).then(
      (session) => {
        if (!current) return
        signedIn(session)
        unsubscribe = subscribeSessionOwner((owner) => {
          if (owner) signedIn(owner)
        })
      },
      (error: unknown) => {
        if (current) setKnown({ error })
      },
    )
    return () => {
      current = false
      unsubscribe()
    }
  }, [claim])
  return known
}

const INTRO =
  'Give Theorem a goal and limits. It works on its own until it answers or reaches a limit.'

function SignedIn() {
  const runId = useAutomaticRunsDialog((state) => state.runId)
  const { account, error } = useAccount()
  if (!account)
    return (
      <>
        <DialogHeader>
          <DialogTitle>Automatic runs</DialogTitle>
          <DialogDescription>{INTRO}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert">{describeError(error)}</p>
        ) : (
          <p role="status">Checking your sign-in…</p>
        )}
      </>
    )
  return runId ? (
    <RunDetail key={`${account} ${runId}`} account={account} id={runId} />
  ) : (
    <RunsHome key={account} account={account} />
  )
}

/** False once the dialog has passed to someone else. */
const stillOf = (account: string) => () =>
  useAutomaticRunsDialog.getState().owner === account

// The request may have reached Theorem before the change was seen.
const STOP_UNCONFIRMED =
  'The account signed in here changed, so the stop is not confirmed. The run may still be working for the earlier account: sign in to it to check.'

/** An account change takes away the view that asked, so the list says it. */
function noteAccountChange(error: unknown, notice: string) {
  if (error instanceof Error && error.message === ACCOUNT_CHANGED)
    useAutomaticRunsDialog.getState().setNotice(notice)
}

function RunsHome({ account }: { account: string }) {
  const list = useQuery(automaticRunsQuery(account))
  const missing = list.error !== null && automaticRunsMissing(list.error)
  const refused = list.error !== null && hasStatus(list.error, 401, 403)
  const notice = useAutomaticRunsDialog((state) => state.notice)
  return (
    <>
      <DialogHeader>
        <DialogTitle>Automatic runs</DialogTitle>
        <DialogDescription>{INTRO}</DialogDescription>
      </DialogHeader>
      {notice && <p role="alert">{notice}</p>}
      {missing ? (
        <p role="alert">This Theorem server does not offer automatic runs.</p>
      ) : refused ? (
        <p role="alert">{describeError(list.error)}</p>
      ) : (
        <>
          <StartForm account={account} />
          <section aria-labelledby="automatic-runs-list" className="min-w-0">
            <h3 id="automatic-runs-list" className="mb-1 font-medium">
              Your runs
            </h3>
            {list.error !== null && (
              <p role="alert" className="mb-2 text-ink-muted">
                {list.data
                  ? 'Theorem cannot be reached. This list may be out of date.'
                  : describeError(list.error)}
              </p>
            )}
            {list.data ? (
              <RunList runs={list.data} />
            ) : (
              list.error === null && <p role="status">Loading your runs…</p>
            )}
          </section>
        </>
      )}
    </>
  )
}

const LIMIT_FIELDS: ReadonlyArray<{
  name: keyof LimitDraft
  label: string
}> = [
  { name: 'maxSteps', label: 'Steps' },
  { name: 'minutes', label: 'Minutes' },
  { name: 'maxOutputTokens', label: 'Output tokens' },
]

/** The model the run is asked to use: the composer's pick, or Theorem's default. */
function useRunModel() {
  const selected = usePickedModels((state) => state.selected)
  const { data: catalog } = useModelCatalog()
  return {
    model: selected ? resolvedModel(selected) : undefined,
    name: selected
      ? (catalog?.find((entry) => entry.ref === selected)?.name ?? selected)
      : 'Theorem’s default',
  }
}

function StartForm({ account }: { account: string }) {
  const { goal, setGoal, limits, setLimit, show } = useAutomaticRunsDialog()
  const start = useStartAutomaticRun(account, stillOf(account))
  // The form arrives after the dialog has placed focus, so it asks for it. A
  // row being returned to takes it from here.
  const goalField = useRef<HTMLTextAreaElement>(null)
  useEffect(() => goalField.current?.focus(), [])
  const { model, name } = useRunModel()
  // `isPending` is a render behind a second press in the same frame.
  const sending = useRef(false)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = goal.trim()
    if (!text || sending.current) return
    sending.current = true
    useAutomaticRunsDialog.getState().setNotice(undefined)
    try {
      const run = await start.mutateAsync({
        goal: text,
        ...(model ? { model } : {}),
        limits: {
          maxSteps: limits.maxSteps,
          maxOutputTokens: limits.maxOutputTokens,
          maxSeconds: limits.minutes * 60,
        },
      })
      setGoal('')
      // Closed or elsewhere by now: the run is in the list, and nothing moves.
      const now = useAutomaticRunsDialog.getState()
      if (now.open && now.owner === account) show(run.id)
    } catch (error) {
      // Otherwise shown below, from the mutation.
      noteAccountChange(error, ACCOUNT_CHANGED)
    } finally {
      sending.current = false
    }
  }

  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="font-medium">Goal</span>
        <Textarea
          ref={goalField}
          required
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          placeholder="What should Theorem find out or work out?"
        />
      </label>
      <fieldset className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
        <legend className="mb-1 font-medium">Limits</legend>
        {LIMIT_FIELDS.map(({ name: field, label }) => (
          <label key={field} className="flex min-w-0 flex-col gap-1">
            <span className="text-ink-muted">{label}</span>
            <Input
              type="number"
              inputMode="numeric"
              required
              step={1}
              name={field}
              min={LIMIT_BOUNDS[field].min}
              max={LIMIT_BOUNDS[field].max}
              value={Number.isNaN(limits[field]) ? '' : limits[field]}
              onChange={(event) => setLimit(field, event.target.valueAsNumber)}
            />
          </label>
        ))}
      </fieldset>
      <ul className="list-disc ps-5 text-ink-muted">
        <li>
          Read only: it cannot change your files, run commands or a terminal, or
          make images or other paid media.
        </li>
        <li>
          It can read pages, and search the web when your Theorem offers search.
          Each search uses a step.
        </li>
        <li>It does not stop to ask you for approval.</li>
        <li>The limits count steps, output tokens and time, not money.</li>
        <li>Model: {name}. Other composer settings do not apply.</li>
      </ul>
      {start.error !== null && <p role="alert">{startProblem(start.error)}</p>}
      <Button type="submit" className="self-end" disabled={start.isPending}>
        {start.isPending ? 'Starting…' : 'Start run'}
      </Button>
    </form>
  )
}

const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

function RunList({ runs }: { runs: readonly AutomaticRunSummary[] }) {
  const show = useAutomaticRunsDialog((state) => state.show)
  const returnedFrom = useAutomaticRunsDialog((state) => state.returnedFrom)
  const returned = useRef<HTMLButtonElement>(null)
  useEffect(() => returned.current?.focus(), [])
  if (!runs.length) return <p className="text-ink-muted">No runs yet.</p>
  // A run Theorem cannot verify has no time, so it goes last.
  const newest = [...runs].sort(
    (a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0),
  )
  return (
    <ul className="flex min-w-0 flex-col">
      {newest.map((run) => (
        <li key={run.id} className="min-w-0">
          <button
            type="button"
            data-run-id={run.id}
            ref={run.id === returnedFrom ? returned : undefined}
            onClick={() => show(run.id)}
            className="flex w-full min-w-0 flex-col items-start rounded-md px-2 py-1.5 text-start outline-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            <span className="w-full truncate font-medium">
              {run.title || 'Untitled run'}
            </span>
            <span className="text-xs text-ink-muted">
              {stateLabel(run)}
              {run.createdAtMs ? ` · ${when(run.createdAtMs)}` : ''}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The clock of an unfinished run; a finished one needs none. */
function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [running])
  return now
}

function RunDetail({ account, id }: { account: string; id: string }) {
  const back = useAutomaticRunsDialog((state) => state.back)
  const read = useQuery(automaticRunQuery(account, id))
  // Null once Theorem answers that there is no such run for this person.
  const run = read.data
  const signedOut = read.error !== null && hasStatus(read.error, 401, 403)
  const heading = useRef<HTMLHeadingElement>(null)
  // The control that opened this view is gone, so focus moves to its title.
  useEffect(() => heading.current?.focus(), [])
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start justify-self-start"
        onClick={back}
      >
        <Icon.ChevronLeft />
        All runs
      </Button>
      <DialogHeader className="min-w-0">
        <DialogTitle ref={heading} tabIndex={-1} className="leading-snug">
          {run?.title || 'Automatic run'}
        </DialogTitle>
        <DialogDescription>
          Read only. It may search the web. No terminal and no paid media.
        </DialogDescription>
      </DialogHeader>
      {run === null ? (
        <p role="alert">This run is not available to you.</p>
      ) : (
        read.error !== null && (
          <p role="alert">
            {!run
              ? describeError(read.error)
              : signedOut
                ? `${describeError(read.error)} This is the last state Theorem reported.`
                : 'Theorem cannot be reached. This is the last state it reported.'}
          </p>
        )
      )}
      {run === null ? null : !run ? (
        read.error === null && <p role="status">Loading the run…</p>
      ) : isUnverified(run) ? (
        <Unverified run={run} />
      ) : (
        <RunBody
          account={account}
          run={run}
          heading={heading}
          signedOut={signedOut}
        />
      )}
    </>
  )
}

/** Leaves with the run, and hands focus on if it held it. */
function StopButton({
  stopping,
  onStop,
  heading,
}: {
  stopping: boolean
  onStop: () => void
  heading: RefObject<HTMLHeadingElement | null>
}) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const node = button.current
    const title = heading.current
    // Runs before the button leaves the page, so focus can still be seen on it.
    return () => {
      // A closing dialog returns focus itself.
      if (!useAutomaticRunsDialog.getState().open) return
      if (node && document.activeElement === node) title?.focus()
    }
  }, [heading])
  return (
    <Button
      ref={button}
      type="button"
      variant="outline"
      className="self-start aria-disabled:opacity-50"
      // Stays focusable while the stop is on its way.
      aria-disabled={stopping}
      onClick={() => {
        if (!stopping) onStop()
      }}
    >
      {stopping ? 'Stopping…' : 'Stop run'}
    </Button>
  )
}

const answerComponents: Components = {
  a: ({ node: _, ...props }) => (
    <a {...props} target="_blank" rel="noreferrer noopener" />
  ),
  // Loading an address a run wrote would tell its server what the answer said.
  img: ({ alt }) => <span>[image not loaded{alt ? `: ${alt}` : ''}]</span>,
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  )
}

/** Nothing of the record is shown, and there is nothing to do with it. */
function Unverified({ run }: { run: UnverifiedRun }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p role="status" data-slot="automatic-run-state" className="font-medium">
        {stateLabel(run)}
      </p>
      {run.message && <p data-slot="automatic-run-message">{run.message}</p>}
    </div>
  )
}

function RunBody({
  account,
  run,
  heading,
  signedOut,
}: {
  account: string
  run: AutomaticRun
  heading: RefObject<HTMLHeadingElement | null>
  /** Theorem no longer takes this sign-in: nothing here is running for it. */
  signedOut: boolean
}) {
  const navigate = useNavigate()
  const setOpen = useAutomaticRunsDialog((state) => state.setOpen)
  const stop = useStopAutomaticRun(account, run.id, stillOf(account))
  const final = isFinal(run)
  const now = useNow(!final && !signedOut)
  const stopping = !final && (run.stopRequested || stop.isPending)

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p role="status" data-slot="automatic-run-state" className="font-medium">
        {stateLabel(run)}
      </p>
      {run.message && <p data-slot="automatic-run-message">{run.message}</p>}
      <dl className="flex flex-col gap-1">
        <Line label="Goal">
          <span className="line-clamp-4 whitespace-pre-wrap">{run.goal}</span>
        </Line>
        <Line label="Time">{timeLine(run, now)}</Line>
        <Line label="Limits">
          {run.limits.maxSteps.toLocaleString()} steps,{' '}
          {run.limits.maxOutputTokens.toLocaleString()} output tokens,{' '}
          {formatSeconds(run.limits.maxSeconds)}
        </Line>
        <Line label="Model">{run.model?.model ?? 'Theorem’s default'}</Line>
      </dl>
      {!final && !signedOut && (
        <StopButton
          stopping={stopping}
          onStop={() => {
            stop
              .mutateAsync()
              .catch((error: unknown) =>
                noteAccountChange(error, STOP_UNCONFIRMED),
              )
          }}
          heading={heading}
        />
      )}
      {stop.error !== null && !final && (
        <p role="alert">{stopProblem(stop.error)}</p>
      )}
      {run.answer && (
        <section aria-labelledby="automatic-run-answer" className="min-w-0">
          <h3 id="automatic-run-answer" className="font-medium">
            {run.possiblyPartial ? 'Answer (may be partial)' : 'Answer'}
          </h3>
          {run.possiblyPartial && (
            <p className="text-ink-muted">
              {final
                ? 'The run did not finish, so parts may be missing.'
                : 'The run is still working, so this is not the whole answer.'}
            </p>
          )}
          <div className="prose prose-theorem mt-2 max-w-none min-w-0 overflow-x-auto text-sm">
            <Markdown remarkPlugins={[remarkGfm]} components={answerComponents}>
              {run.answer}
            </Markdown>
          </div>
        </section>
      )}
      {run.threadId && !run.conversationGone && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => {
            setOpen(false)
            void navigate({
              to: '/c/$threadId',
              params: { threadId: run.threadId! },
            })
          }}
        >
          Open conversation
        </Button>
      )}
    </div>
  )
}
