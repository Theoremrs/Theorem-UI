// SOURCING: ui/dialog over Base UI Dialog, coss input and textarea, react-markdown + remark-gfm with the prose-theorem typography (as MarkdownDocument reads), lib/theorem/automatic-runs over Theorem's automatic-run routes; the start and the run's status are Theorem's, this only shows them
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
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
import {
  LIMIT_BOUNDS,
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
import { bootstrap, describeError, hasStatus } from '@/lib/theorem/client'
import {
  resolvedModel,
  useModelCatalog,
  usePickedModels,
} from '@/lib/theorem/models'
import { useAutomaticRunsDialog } from './automatic-runs-store'

export function AutomaticRunsDialog() {
  const { open, setOpen, runId, claim } = useAutomaticRunsDialog()
  useEffect(() => {
    if (!open) return
    let current = true
    bootstrap().then(
      (session) => {
        const { personKey } = session as { personKey?: string }
        if (current)
          claim(`${session.tenantId}/${personKey ?? session.principalId}`)
      },
      // Signed out or unreachable: the reads below say so.
      () => {},
    )
    return () => {
      current = false
    }
  }, [open, claim])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        data-cdf-surface="automatic-runs"
        className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto overscroll-contain break-words sm:max-w-xl"
      >
        {runId ? <RunDetail key={runId} id={runId} /> : <RunsHome />}
      </DialogContent>
    </Dialog>
  )
}

function RunsHome() {
  const list = useQuery(automaticRunsQuery)
  const missing = list.error !== null && automaticRunsMissing(list.error)
  const refused = list.error !== null && hasStatus(list.error, 401, 403)
  return (
    <>
      <DialogHeader>
        <DialogTitle>Automatic runs</DialogTitle>
        <DialogDescription>
          Give Theorem a goal and limits. It works on its own until it answers
          or reaches a limit.
        </DialogDescription>
      </DialogHeader>
      {missing ? (
        <p role="alert">This Theorem server does not offer automatic runs.</p>
      ) : refused ? (
        <p role="alert">{describeError(list.error)}</p>
      ) : (
        <>
          <StartForm />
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

function StartForm() {
  const { goal, setGoal, limits, setLimit, show } = useAutomaticRunsDialog()
  const start = useStartAutomaticRun()
  const { model, name } = useRunModel()
  // `isPending` is a render behind a second press in the same frame.
  const sending = useRef(false)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = goal.trim()
    if (!text || sending.current) return
    sending.current = true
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
      if (useAutomaticRunsDialog.getState().open) show(run.id)
    } catch {
      // Shown below from the mutation.
    } finally {
      sending.current = false
    }
  }

  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="font-medium">Goal</span>
        <Textarea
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

function RunDetail({ id }: { id: string }) {
  const back = useAutomaticRunsDialog((state) => state.back)
  const read = useQuery(automaticRunQuery(id))
  const run = read.data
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
        ← All runs
      </Button>
      <DialogHeader className="min-w-0">
        <DialogTitle ref={heading} tabIndex={-1} className="leading-snug">
          {run?.title || 'Automatic run'}
        </DialogTitle>
        <DialogDescription>
          Read only. No terminal and no paid media.
        </DialogDescription>
      </DialogHeader>
      {read.error !== null && (
        <p role="alert">
          {hasStatus(read.error, 404)
            ? 'This run is not available to you.'
            : run
              ? 'Theorem cannot be reached. This is the last state it reported.'
              : describeError(read.error)}
        </p>
      )}
      {!run ? (
        read.error === null && <p role="status">Loading the run…</p>
      ) : isUnverified(run) ? (
        <Unverified run={run} />
      ) : (
        <RunBody run={run} onStopped={() => heading.current?.focus()} />
      )}
    </>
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
  run,
  onStopped,
}: {
  run: AutomaticRun
  onStopped: () => void
}) {
  const navigate = useNavigate()
  const setOpen = useAutomaticRunsDialog((state) => state.setOpen)
  const stop = useStopAutomaticRun(run.id)
  const final = isFinal(run)
  const now = useNow(!final)
  const stopping = !final && (run.stopRequested || stop.isPending)

  // The stop button leaves with the run; focus must not fall to the page.
  const pressedStop = useRef(false)
  useEffect(() => {
    if (!final || !pressedStop.current) return
    pressedStop.current = false
    onStopped()
  }, [final, onStopped])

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
      {!final && (
        <Button
          type="button"
          variant="outline"
          className="self-start aria-disabled:opacity-50"
          // Stays focusable while the stop is on its way.
          aria-disabled={stopping}
          onClick={() => {
            if (stopping) return
            pressedStop.current = true
            stop.mutate()
          }}
        >
          {stopping ? 'Stopping…' : 'Stop run'}
        </Button>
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
