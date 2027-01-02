// SOURCING: @tanstack/react-query, coss Alert / Badge / Popover, ui Button,
// components/program EffectQuotes & RunSettlement, and lib/program/* (approveProposal,
// issueGrant, startDetachedRun, followRunEvents, runResult, cancelRun, resumeRun).
// Renders custody-governed media execution (quote, approval, grants, live progress,
// cancel, resume, and effect settlement) directly inside a canvas block so users never
// leave the canvas to approve or recover a media run. It is a view: collecting the
// result onto the block is the follower's job (program-run-follower.tsx).
import { compareWires } from '@/lib/patch/wire-order'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Clock,
  Loader2,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/coss/alert'
import { Badge } from '@/components/coss/badge'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { EffectQuotes, dollars } from '@/components/program/effect-quotes'
import {
  CancelNotice,
  RunSettlement,
} from '@/components/program/run-settlement'
import { Button } from '@/components/ui/button'
import { useAllowSettle } from '@/components/ui/use-allow-settle'
import { VisibleText } from '@/components/ui/visible-text'
import { pictureItemsOf } from '@/lib/patch/from-program-run'
import { itemsOf } from '@/lib/patch/kinds'
import { nodeName } from '@/lib/patch/look'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type { PendingProgramRun } from '@/lib/patch/types'
import { resolveConnectedImages } from './image-role-editor'
import {
  cancelRun,
  issueGrant,
  programKeys,
  resumeRun,
} from '@/lib/program/api'
import {
  isFailedRun,
  isInterruptedRun,
  isLiveRun,
  runFailureWords,
} from '@/lib/program/media-contracts'
import { followRunEvents } from '@/lib/program/run'
import type { LiveRunEvent } from '@/lib/program/store'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@/components/coss/collapsible'
import { useCanvasActions } from './canvas-actions'
import { useProgramRun } from './program-run-follower'
import {
  grantRequestFor,
  startApprovedRun,
  withStartDeadline,
} from './start-program-run'
import { describeError } from '@/lib/theorem/client'

const EVENTS_SHOWN = 3
const GRANT_HOURS = 24
const GRANT_RUNS = 5

function useFollowProgramRun(runId: string | undefined, active: boolean) {
  const client = useQueryClient()
  const [seen, setSeen] = useState<{
    runId?: string
    events: Array<LiveRunEvent>
  }>({ events: [] })

  useEffect(() => {
    if (!runId || !active) return
    const controller = new AbortController()
    void followRunEvents(runId, controller.signal, (event) => {
      setSeen((held) => {
        const events = held.runId === runId ? held.events : []
        const last = events.at(-1)
        return last && event.sequence <= last.sequence
          ? held
          : { runId, events: [...events, event] }
      })
    })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) {
          void client.invalidateQueries({ queryKey: programKeys.result(runId) })
        }
      })
    return () => controller.abort()
  }, [runId, active, client])

  return seen.runId === runId ? seen.events : []
}

export function NodeProgramApproval({
  patchNodeId,
  pending,
}: {
  patchNodeId: string
  pending: PendingProgramRun
}) {
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const statusMap = usePatch((state) => state.view?.status)
  const client = useQueryClient()
  const [startedRunId, setStartedRunId] = useState<string | undefined>()
  const [grantOpen, setGrantOpen] = useState(false)
  const adoptError = usePatch((state) => state.adoptErrors[patchNodeId])
  const startError = usePatch((state) => state.startErrors[patchNodeId])
  const followed = useProgramRun(pending, true)
  const { saved, result, status } = followed
  const runId = followed.runId ?? startedRunId

  const live =
    isLiveRun(status) || Boolean(runId && !result.data && !result.error)
  const events = useFollowProgramRun(runId, live)

  const totalQuoteMicroUsd = useMemo(
    () =>
      pending.effects.reduce(
        (sum, quote) => sum + (quote.maxCostMicroUsd ?? 0),
        0,
      ),
    [pending.effects],
  )
  const suggestedGrantMicroUsd = Math.max(
    100_000,
    totalQuoteMicroUsd * GRANT_RUNS,
  )

  const launchApprovedRun = async (epoch = store.getState().epoch) => {
    const id = await startApprovedRun({
      store,
      nodeId: patchNodeId,
      pending,
      loaded: saved.data,
      epoch,
    })
    setStartedRunId(id)
    return id
  }

  const approve = useMutation({
    mutationFn: launchApprovedRun,
    onSettled: () => {
      void client.invalidateQueries({
        queryKey: programKeys.load(pending.nodeId),
      })
    },
  })

  const grantAndRun = useMutation({
    mutationFn: async () => {
      // The grant, then the start: one start from the press, so Run cannot slip in between.
      const token = store.getState().beginStart(patchNodeId)
      // The canvas this was pressed on: the grant is issued first, and a start after a switch
      // would be for another canvas's block.
      const pressedOn = store.getState().epoch
      try {
        const request = grantRequestFor(
          pending.proposalId!,
          GRANT_RUNS,
          suggestedGrantMicroUsd,
          GRANT_HOURS * 60 * 60 * 1000,
        )
        await withStartDeadline(
          issueGrant({
            proposalId: pending.proposalId!,
            maximumFrequency: GRANT_RUNS,
            maximumCostMicroUsd: suggestedGrantMicroUsd,
            expiresAtMs: request.expiresAtMs,
            idempotencyKey: request.key,
          }),
          'grant',
        )
        setGrantOpen(false)
        return await launchApprovedRun(pressedOn)
      } finally {
        store.getState().endStart(token)
      }
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: programKeys.grants() })
      void client.invalidateQueries({
        queryKey: programKeys.load(pending.nodeId),
      })
    },
  })

  const cancel = useMutation({
    mutationFn: cancelRun,
    onSettled: (_answer, _error, id) => {
      void client.invalidateQueries({ queryKey: programKeys.result(id) })
    },
  })

  const awaiting = !runId && pending.state === 'awaiting_approval'
  // A grant covers this request: it starts by itself (the follower), so it does not ask.
  const autoStarting = awaiting && pending.granted === true && !startError
  // Interrupted is not a failure: the same run can be resumed, which RunSettlement offers.
  const interrupted =
    isInterruptedRun(status) || pending.state === 'interrupted'
  const failed = isFailedRun(status) && !interrupted
  const parked = status === 'parked' || pending.state === 'parked'
  const variant = failed
    ? 'error'
    : parked || interrupted
      ? 'warning'
      : awaiting
        ? 'info'
        : 'default'

  const humanizedEffects = useMemo(() => {
    const uriToLabel = new Map<string, string>()
    const activeLabels: Array<string> = []
    if (patch) {
      const targetNode = patch.nodes.find((n) => n.id === patchNodeId)
      const targetSpec = targetNode
        ? store.getState().specFor(targetNode.op)
        : undefined
      if (targetNode) {
        const resolved = resolveConnectedImages({
          patch,
          status: statusMap,
          node: targetNode,
          spec: targetSpec,
          specFor: (op) => store.getState().specFor(op),
        })
        for (const entry of resolved.active) {
          activeLabels.push(entry.displayName)
          if (entry.uri && !uriToLabel.has(entry.uri)) {
            uriToLabel.set(entry.uri, entry.displayName)
          }
        }
        for (const entry of resolved.excluded) {
          if (entry.uri && !uriToLabel.has(entry.uri)) {
            uriToLabel.set(entry.uri, entry.displayName)
          }
        }
      }
      const incoming = patch.wires
        .filter((w) => w.to.node === patchNodeId)
        .sort(compareWires)
      for (const wire of incoming) {
        const fromNode = patch.nodes.find((n) => n.id === wire.from.node)
        if (!fromNode) continue
        const spec = store.getState().specFor(fromNode.op)
        const label = nodeName(patch, fromNode, spec?.title ?? fromNode.op)
        const outItems = Object.values(
          statusMap?.[fromNode.id]?.outputs ?? {},
        ).flat()
        const allItems = [...outItems, ...itemsOf(fromNode.params?.items)]
        for (const item of allItems) {
          if (
            item.body.at === 'ref' &&
            item.body.uri &&
            !uriToLabel.has(item.body.uri)
          ) {
            uriToLabel.set(item.body.uri, label)
          }
        }
      }
    }
    const shortAsset = (id: string) =>
      id.startsWith('asset:sha256:') ? `image …${id.slice(-6)}` : id

    const programNodeLabel = new Map<string, string>()
    for (const pNode of saved.data?.program.nodes ?? []) {
      const params = pNode.parameters as Record<string, unknown> | undefined
      const aid =
        (typeof params?.assetId === 'string' && params.assetId) ||
        (typeof params?.asset_id === 'string' && params.asset_id) ||
        (typeof params?.sourceAssetId === 'string' && params.sourceAssetId) ||
        (typeof params?.source_asset_id === 'string' &&
          params.source_asset_id) ||
        undefined
      if (aid) {
        programNodeLabel.set(pNode.id, uriToLabel.get(aid) ?? shortAsset(aid))
      }
    }

    return pending.effects.map((quote) => ({
      ...quote,
      inputs: quote.inputs.map((input) => {
        if (input.assetId) {
          const named = uriToLabel.get(input.assetId)
          return {
            ...input,
            assetId: named ?? shortAsset(input.assetId),
          }
        }
        if (input.fromNode) {
          const fromProgram = programNodeLabel.get(input.fromNode)
          if (fromProgram) return { ...input, fromNode: fromProgram }
          if (input.fromNode === 'source-image' && activeLabels[0]) {
            return { ...input, fromNode: activeLabels[0] }
          }
          const batchMatch = /^source-image-(\d+)$/.exec(input.fromNode)
          if (batchMatch) {
            const idx = Number(batchMatch[1])
            if (activeLabels[idx]) {
              return { ...input, fromNode: activeLabels[idx] }
            }
          }
          if (input.role === 'source' && activeLabels[0]) {
            return { ...input, fromNode: activeLabels[0] }
          }
        }
        return input
      }),
    }))
  }, [
    patch,
    patchNodeId,
    pending.effects,
    saved.data?.program,
    statusMap,
    store,
  ])

  // A batch that ends refused part-way has made, and been paid for, the edits that worked.
  const canvas = useCanvasActions()
  const made = useMemo(
    () => (failed ? pictureItemsOf(result.data?.outputs ?? []) : []),
    [failed, result.data?.outputs],
  )
  const expected = Math.max(pending.effects.length, made.length)
  const failure = runFailureWords(result.data?.settlement)
  // Kept once, whichever card (block or inspector) the person presses it on.
  const keptKey = `${patchNodeId}:${runId ?? ''}`
  const kept = usePatch(
    (state) =>
      Boolean(state.keptRuns[keptKey]) ||
      (state.pendingPrograms[patchNodeId]?.runId === runId &&
        state.pendingPrograms[patchNodeId]?.kept === true),
  )
  const keep = () => {
    if (!runId || !store.getState().claimKept(patchNodeId, runId)) return
    canvas?.keep(patchNodeId, made)
  }

  // Approving and granting spend money: they wait until what is quoted has stayed drawn, and
  // wait again for any new quote, as every other approval does. Refusals never wait, and a
  // request a grant already covers starts without a press.
  const approveReady =
    awaiting &&
    !autoStarting &&
    Boolean(saved.data) &&
    Boolean(pending.proposalId)
  const approveFingerprint = JSON.stringify([
    pending.proposalId ?? null,
    pending.programId,
    pending.name,
    humanizedEffects,
    saved.data
      ? [
          saved.data.content_id,
          saved.data.program.nodes,
          saved.data.layout?.pins ?? null,
        ]
      : null,
  ])
  const { allowButtonProps: approveGuard } = useAllowSettle(
    approveReady,
    approveFingerprint,
  )
  const { allowButtonProps: grantGuard } = useAllowSettle(
    approveReady && grantOpen,
    JSON.stringify([
      approveFingerprint,
      GRANT_RUNS,
      GRANT_HOURS,
      suggestedGrantMicroUsd,
    ]),
  )

  const dismiss = () => {
    store.getState().setPendingProgram(patchNodeId, undefined)
  }
  // A run that did not finish is let go, then the block asks again.
  const tryAgain = () => {
    dismiss()
    // A block whose old picture is still current would be answered from the cache: force it.
    const current =
      store.getState().view?.status[patchNodeId]?.freshness === 'current'
    void store.getState().run(patchNodeId, current ? 'target' : 'none')
  }

  return (
    <div
      data-slot="node-program-approval"
      data-state={status ?? pending.state}
      className="nodrag nowheel td-part px-3 py-2.5 text-xs"
    >
      <Alert
        variant={variant}
        className="gap-y-2 rounded-md px-2.5 py-2 text-xs"
      >
        {failed ? (
          <XCircle aria-hidden="true" className="size-3.5" />
        ) : parked || interrupted ? (
          <AlertTriangle aria-hidden="true" className="size-3.5" />
        ) : live ? (
          <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
        ) : (
          <Clock aria-hidden="true" className="size-3.5" />
        )}

        <AlertTitle className="flex items-center justify-between gap-2 text-xs">
          <span>
            {awaiting ? (
              autoStarting ? (
                'Starting your approved run'
              ) : (
                'Approval needed'
              )
            ) : live ? (
              'Running media block'
            ) : parked ? (
              'Confirmation needed'
            ) : interrupted ? (
              'Run was interrupted'
            ) : failed ? (
              'Run did not finish'
            ) : status === 'finished' ? (
              'Saving result…'
            ) : (
              <VisibleText text={pending.name} />
            )}
          </span>
          <Badge
            size="sm"
            variant={
              failed
                ? 'error'
                : parked || interrupted
                  ? 'warning'
                  : live
                    ? 'info'
                    : 'secondary'
            }
          >
            {awaiting
              ? autoStarting
                ? 'Auto-approved'
                : 'Quote ready'
              : (status ?? pending.state).replaceAll('_', ' ')}
          </Badge>
        </AlertTitle>

        <AlertDescription className="gap-2 text-[11px] leading-snug text-ink-muted">
          {(awaiting || (live && !result.data?.outputs.length)) && (
            <EffectQuotes
              quotes={humanizedEffects}
              quoted={
                saved.data && saved.data.content_id === pending.programId
                  ? { program: saved.data.program }
                  : undefined
              }
            />
          )}

          {awaiting && !autoStarting && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <Button
                type="button"
                size="xs"
                className="min-h-8 px-3.5"
                {...approveGuard(
                  () => approve.mutate(),
                  !pending.proposalId ||
                    !saved.data ||
                    approve.isPending ||
                    grantAndRun.isPending,
                )}
              >
                {approve.isPending ? 'Starting…' : 'Approve and run'}
              </Button>
              {pending.proposalId && (
                <Popover open={grantOpen} onOpenChange={setGrantOpen}>
                  <PopoverTrigger
                    render={
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="min-h-8 gap-1 px-3.5"
                        disabled={approve.isPending || grantAndRun.isPending}
                      />
                    }
                  >
                    <ShieldCheck aria-hidden="true" className="size-3" />
                    Auto-approve…
                  </PopoverTrigger>
                  <PopoverPopup
                    align="start"
                    className="nodrag nowheel w-64 p-3 text-xs"
                  >
                    <div className="flex flex-col gap-2">
                      <p className="font-medium text-ink">
                        Allow similar runs for {GRANT_HOURS}h
                      </p>
                      <p className="text-[11px] text-ink-muted">
                        Issues a person-signed grant for up to {GRANT_RUNS} runs
                        (max {dollars(suggestedGrantMicroUsd)} total) so repeat
                        iterations start immediately.
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          className="min-h-7"
                          {...grantGuard(
                            () => grantAndRun.mutate(),
                            grantAndRun.isPending,
                          )}
                        >
                          {grantAndRun.isPending
                            ? 'Granting…'
                            : `Grant ${GRANT_RUNS} runs & start`}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          className="min-h-7"
                          onClick={() => setGrantOpen(false)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  </PopoverPopup>
                </Popover>
              )}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="min-h-7"
                onClick={dismiss}
              >
                Dismiss
              </Button>
            </div>
          )}

          {live && runId && (
            <div className="flex flex-col gap-1.5">
              <p role="status">
                Running in Theorem. Reloading will pick this run back up.
              </p>
              {events.length > 0 && (
                <ol
                  aria-label="Run progress"
                  className="flex flex-col gap-0.5 text-[11px]"
                >
                  {events.slice(-EVENTS_SHOWN).map((event) => (
                    <li key={event.sequence}>
                      <VisibleText text={event.node_id} />{' '}
                      {event.kind.replaceAll('_', ' ')}
                    </li>
                  ))}
                </ol>
              )}
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  className="min-h-7"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate(runId)}
                >
                  {cancel.isPending ? 'Cancelling…' : 'Cancel run'}
                </Button>
              </div>
            </div>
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

          {interrupted && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="min-h-7"
                onClick={dismiss}
              >
                Dismiss
              </Button>
            </div>
          )}

          {failed && result.data?.settlement?.code !== 'effect_resolved' && (
            <div className="flex flex-col gap-1.5">
              <p role="alert" className="break-words text-destructive">
                <VisibleText
                  text={failure.text ?? `The run ended ${status}.`}
                />
              </p>
              {failure.detail && (
                <Collapsible>
                  <CollapsibleTrigger className="text-[11px] text-ink-muted underline-offset-2 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-focus">
                    Provider detail
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <p className="break-words pt-1 text-[11px] text-ink-muted">
                      <VisibleText text={failure.detail} />
                    </p>
                  </CollapsiblePanel>
                </Collapsible>
              )}
              {made.length > 0 && (
                <p role="status" className="text-ink">
                  {made.length} of {expected}{' '}
                  {expected === 1 ? 'picture was' : 'pictures were'} made.
                </p>
              )}
              {made.length > 0 && (
                <p className="text-ink-muted">
                  Try again makes all {expected}{' '}
                  {expected === 1 ? 'picture' : 'pictures'} again.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                {made.length > 0 && canvas && (
                  <Button
                    type="button"
                    size="xs"
                    className="min-h-7"
                    disabled={kept}
                    onClick={keep}
                  >
                    {kept
                      ? 'Kept on the canvas'
                      : `Keep the ${made.length} ${
                          made.length === 1 ? 'picture' : 'pictures'
                        }`}
                  </Button>
                )}
                <Button
                  type="button"
                  size="xs"
                  className="min-h-7"
                  onClick={tryAgain}
                >
                  Try again
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="min-h-7"
                  onClick={dismiss}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {startError && (
            <p role="alert" className="break-words text-destructive">
              <VisibleText text={startError} />
            </p>
          )}
          {approve.error && (
            <p role="alert" className="break-words text-destructive">
              <VisibleText text={describeError(approve.error)} />
            </p>
          )}
          {grantAndRun.error && (
            <p role="alert" className="break-words text-destructive">
              <VisibleText text={describeError(grantAndRun.error)} />
            </p>
          )}
          {cancel.error && (
            <p role="alert" className="break-words text-destructive">
              <VisibleText text={describeError(cancel.error)} />
            </p>
          )}
          {result.error && (
            <div className="flex flex-col gap-1">
              <p role="alert" className="break-words text-destructive">
                Could not check run status.{' '}
                <VisibleText text={describeError(result.error)} />
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="min-h-7"
                  onClick={() => void result.refetch()}
                >
                  Try again
                </Button>
                {/* A run that cannot be read must not hold the block for good. */}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="min-h-7"
                  onClick={dismiss}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}
          {adoptError && (
            <div className="flex flex-col gap-1">
              <p role="alert" className="break-words text-destructive">
                <VisibleText text={adoptError} />
              </p>
              {runId && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="min-h-7 self-start"
                  onClick={() =>
                    void store
                      .getState()
                      .adoptProgramRun(
                        patchNodeId,
                        runId,
                        pending.programNodeId,
                      )
                  }
                >
                  Retry loading result
                </Button>
              )}
            </div>
          )}
        </AlertDescription>
      </Alert>
    </div>
  )
}
