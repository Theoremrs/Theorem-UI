// SOURCING: @assistant-ui/react data parts (mounted by theorem-parts), @tanstack/react-query
// for the saved program, its run result and the mutations, lib/program/run for the same
// approve, start and event-follow calls the canvas makes, components/program's effect quote
// and run outputs, @tanstack/react-router to open the graph, coss Badge and ui Button.
//
// Theorem's `program_run` part: a graph chat saved for a media request. The run belongs to
// Theorem, not to this message, so closing the chat loses nothing: the card finds the run
// by the part, or by the latest run Theorem recorded on the saved graph.
import type { DataMessagePartComponent } from '@assistant-ui/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { toastManager } from '@/components/coss/toast'
import { EffectQuotes } from '@/components/program/effect-quotes'
import { RunOutputs } from '@/components/program/run-outputs'
import {
  CancelNotice,
  RunSettlement,
} from '@/components/program/run-settlement'
import { Button } from '@/components/ui/button'
import { materializeProgramRunOnCanvas } from '@/lib/patch/from-program-run'
import { useAllowSettle } from '@/components/ui/use-allow-settle'
import { VisibleText } from '@/components/ui/visible-text'
import {
  cancelRun,
  loadProgram,
  programAuthorization,
  programKeys,
  resumeRun,
  runPointer,
  runResult,
} from '@/lib/program/api'
import {
  isFailedRun,
  isLiveRun,
  readProgramRunPart,
} from '@/lib/program/media-contracts'
import type { ProgramRunPart as Part } from '@/lib/program/media-contracts'
import {
  authorizationFrom,
  followRunEvents,
  startDetachedRun,
} from '@/lib/program/run'
import type { LiveRunEvent } from '@/lib/program/store'
import { describeError } from '@/lib/theorem/client'

const POLL_MS = 1500
const EVENTS_SHOWN = 4

/** The run's node events while it is followed; node outputs come from run_result. */
function useRunEvents(runId: string | undefined, follow: boolean) {
  const client = useQueryClient()
  const [seen, setSeen] = useState<{
    runId?: string
    events: Array<LiveRunEvent>
  }>({ events: [] })
  useEffect(() => {
    if (!runId || !follow) return
    const controller = new AbortController()
    // A follow reads the log from its start, so an event already held is passed over.
    void followRunEvents(runId, controller.signal, (event) =>
      setSeen((held) => {
        const events = held.runId === runId ? held.events : []
        const last = events.at(-1)
        return last && event.sequence <= last.sequence
          ? held
          : { runId, events: [...events, event] }
      }),
    )
      .catch(() => undefined) // run_result is what says how it went
      .finally(() => {
        if (!controller.signal.aborted)
          void client.invalidateQueries({ queryKey: programKeys.result(runId) })
      })
    return () => controller.abort()
  }, [runId, follow, client])
  return seen.runId === runId ? seen.events : []
}

function Failure({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="text-xs break-words text-destructive">
      {children}
    </p>
  )
}

export function ProgramRunCard({
  part,
  finished,
}: {
  part: Part
  finished?: (outputs: Part['outputs']) => React.ReactNode
}) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [started, setStarted] = useState<string>()
  const [stopped, setStopped] = useState(false)
  const saved = useQuery({
    queryKey: programKeys.load(part.nodeId),
    queryFn: () => loadProgram(part.nodeId),
    retry: false,
  })
  // The part names a run once Theorem started it; one approved here is on the graph.
  const runId = started ?? part.runId ?? runPointer(saved.data)
  const result = useQuery({
    queryKey: programKeys.result(runId),
    queryFn: () => runResult(runId!),
    enabled: Boolean(runId) && !stopped,
    retry: false,
    refetchInterval: (query) =>
      isLiveRun(query.state.data?.status) ? POLL_MS : false,
  })
  const status = result.data?.status
  const live =
    isLiveRun(status) || Boolean(runId && !result.data && !result.error)
  const events = useRunEvents(runId, live && !stopped)

  const changed = saved.data && saved.data.content_id !== part.programId
  // The canvas's own path: spend an authorization that exists, else approve. Another client can
  // approve first; its approval then serves, and the invocation id makes the starts one run.
  const startRun = async (invocationId: string) => {
    const program = saved.data!.program
    const authorization =
      (await programAuthorization(program)) ??
      (await authorizationFrom(part.proposalId!).catch(async (error) => {
        const held = await programAuthorization(program)
        if (!held) throw error
        return held
      }))
    // Carries on when the card is gone: Theorem records the run on the graph itself.
    const id = await startDetachedRun(
      program,
      authorization,
      {
        invocation_id: invocationId,
        pinned_nodes: saved.data!.layout?.pins ?? {},
        tweaks: {},
      },
      part.nodeId,
    )
    setStarted(id)
    return id
  }
  const approve = useMutation({
    // One card starts one run, however often it is pressed or reloaded.
    mutationFn: () => startRun(`chat:${part.partId}`),
    onSettled: () =>
      client.invalidateQueries({ queryKey: programKeys.load(part.nodeId) }),
  })
  // A run that failed before the engine admitted it sent nothing and spent nothing: asking again
  // is a new run (a fresh invocation id, one per failed run so a double press is one start) on
  // the same, unspent approval.
  const retry = useMutation({
    mutationFn: (failedRunId: string) =>
      startRun(`chat:${part.partId}:retry-of:${failedRunId}`),
    onSettled: () =>
      client.invalidateQueries({ queryKey: programKeys.load(part.nodeId) }),
  })
  const cancel = useMutation({
    mutationFn: cancelRun,
    onSettled: (_answer, _error, id) =>
      client.invalidateQueries({ queryKey: programKeys.result(id) }),
  })
  const openOnCanvas = useMutation({
    mutationFn: async () => {
      const program =
        saved.data?.program ??
        (await loadProgram(part.nodeId)
          .then((loaded) => loaded.program)
          .catch(() => undefined))
      return materializeProgramRunOnCanvas({
        part,
        program,
        runResult: result.data,
      })
    },
    onSuccess: ({ patchId, warnings, failed }) => {
      // The canvas opens either way; what could not be placed is said, not dropped.
      if (warnings.length > 0)
        toastManager.add({
          type: 'warning',
          title: 'The canvas is not exactly the chat run',
          description: warnings.join(' '),
        })
      if (failed.length > 0)
        toastManager.add({
          type: 'error',
          title: 'A finished picture did not reach the canvas',
          description: failed.join(' '),
        })
      void navigate({ to: '/spaces', search: { patch: patchId } })
    },
  })
  const origin = {
    runId,
    programId: result.data?.program_id,
    nodeOf: (nodeId: string) =>
      saved.data?.program.nodes.find((node) => node.id === nodeId),
  }
  const failed = isFailedRun(status)
  const awaiting = !runId && part.state === 'awaiting_approval'
  const approveReady =
    awaiting && Boolean(saved.data) && Boolean(part.proposalId) && !changed
  const settleFingerprint = JSON.stringify([
    part.partId,
    part.proposalId ?? null,
    part.programId,
    part.name,
    part.effects,
    saved.data && !changed
      ? [saved.data.program.nodes, saved.data.layout?.pins ?? null]
      : null,
  ])
  const { allowButtonProps } = useAllowSettle(approveReady, settleFingerprint)
  const retryable =
    failed &&
    result.data?.admitted === false &&
    Boolean(saved.data) &&
    Boolean(part.proposalId) &&
    !changed
  const { allowButtonProps: retryButtonProps } = useAllowSettle(
    retryable,
    JSON.stringify([settleFingerprint, result.data?.run_id ?? null]),
  )
  return (
    <div
      data-slot="program-run"
      data-run={runId}
      className="my-3 flex w-full max-w-md flex-col gap-2 rounded-artifact border border-separator bg-artifact p-3 text-xs text-ink-muted"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-sm font-medium break-words whitespace-pre-wrap text-ink">
          <VisibleText text={part.name} />
        </p>
        {status && (
          <Badge size="sm" variant={failed ? 'error' : 'secondary'}>
            {status.replaceAll('_', ' ')}
          </Badge>
        )}
      </div>

      {(awaiting || (runId && !result.data?.outputs.length)) && (
        <EffectQuotes
          quotes={part.effects}
          // An edited graph is not the one quoted, so its text is not shown as sent.
          quoted={
            saved.data && !changed ? { program: saved.data.program } : undefined
          }
        />
      )}

      {awaiting && (
        <>
          <p role="status">Waiting for your approval. Nothing has been sent.</p>
          {changed && (
            <p>
              The graph changed since this was proposed. Open it to run the
              current version.
            </p>
          )}
          <Button
            size="xs"
            className="self-start"
            {...allowButtonProps(
              () => approve.mutate(),
              !saved.data ||
                !part.proposalId ||
                Boolean(changed) ||
                approve.isPending,
            )}
          >
            {approve.isPending ? 'Starting' : 'Approve and run'}
          </Button>
        </>
      )}

      {live && runId && (
        <>
          <p role="status">
            {stopped
              ? 'Stopped following. The run continues in Theorem.'
              : 'Running in Theorem. You can close this chat.'}
          </p>
          <ol aria-label="Run progress" className="flex flex-col gap-0.5">
            {events.slice(-EVENTS_SHOWN).map((event) => (
              <li key={event.sequence}>
                {event.node_id} {event.kind.replaceAll('_', ' ')}
              </li>
            ))}
          </ol>
          <div className="flex gap-1">
            <Button
              size="xs"
              variant="outline"
              onClick={() => setStopped((now) => !now)}
            >
              {stopped ? 'Follow again' : 'Stop following'}
            </Button>
            <Button
              size="xs"
              variant="destructive"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate(runId)}
            >
              Cancel run
            </Button>
          </div>
        </>
      )}

      {result.data && result.data.outputs.length > 0 && (
        <>
          {result.data.program_id !== part.programId && (
            <p role="status">From a later version of this graph.</p>
          )}
          <RunOutputs outputs={result.data.outputs} origin={origin} />
          {status === 'finished' &&
            result.data.program_id === part.programId &&
            result.data.run_id === runId &&
            finished?.(result.data.outputs)}
        </>
      )}
      {/* A run a person settled says so in its settlement panel, not as a failure. */}
      {failed && result.data?.settlement?.code !== 'effect_resolved' && (
        <Failure>
          {result.data?.settlement?.message ??
            result.data?.settlement?.code ??
            `The run ended ${status}.`}
        </Failure>
      )}
      {retryable && result.data && (
        <>
          <p role="status">
            It failed before anything was sent, so nothing was spent.
          </p>
          <Button
            size="xs"
            className="self-start"
            {...retryButtonProps(
              () => retry.mutate(result.data!.run_id),
              retry.isPending,
            )}
          >
            {retry.isPending ? 'Starting' : 'Try again'}
          </Button>
          {retry.error && (
            <Failure>
              <VisibleText text={describeError(retry.error)} />
            </Failure>
          )}
        </>
      )}
      {cancel.variables === runId && (
        <CancelNotice answer={cancel.data} status={status} />
      )}
      {result.data && (
        <RunSettlement
          result={result.data}
          onResume={() =>
            resumeRun(result.data.run_id).then(() =>
              client.invalidateQueries({
                queryKey: programKeys.result(result.data.run_id),
              }),
            )
          }
        />
      )}
      {/* A request whose outcome is unknown parks the run too, with nothing to answer. */}
      {status === 'parked' &&
        !result.data?.effects.some(
          (effect) => effect.state === 'effect_unknown',
        ) && (
          <p role="status">
            The run is waiting on you. Open the graph to answer.
          </p>
        )}
      {status === 'finished' && result.data?.outputs.length === 0 && (
        <Failure>The run finished without a result to show.</Failure>
      )}

      {saved.error && (
        <Failure>
          Could not open the graph. {describeError(saved.error)}
        </Failure>
      )}
      {result.error && (
        <>
          <Failure>
            Could not read the run. {describeError(result.error)}
          </Failure>
          <Button
            size="xs"
            variant="outline"
            className="self-start"
            onClick={() => void result.refetch()}
          >
            Try again
          </Button>
        </>
      )}
      {approve.error && <Failure>{describeError(approve.error)}</Failure>}
      {cancel.error && <Failure>{describeError(cancel.error)}</Failure>}
      {openOnCanvas.error && (
        <Failure>{describeError(openOnCanvas.error)}</Failure>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant="outline"
          disabled={openOnCanvas.isPending}
          onClick={() => openOnCanvas.mutate()}
        >
          {openOnCanvas.isPending ? 'Opening canvas…' : 'Open on canvas'}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            void navigate({ to: '/spaces', search: { mediaGraph: part.nodeId } })
          }
        >
          Open graph
        </Button>
      </div>
    </div>
  )
}

export const ProgramRunPart: DataMessagePartComponent = (props) => {
  const { data, id } = props as typeof props & { id?: string }
  const part = readProgramRunPart(data, id)
  return part ? (
    <ProgramRunCard key={part.partId} part={part} />
  ) : (
    <p role="alert" className="text-xs text-destructive">
      This program run could not be read.
    </p>
  )
}
