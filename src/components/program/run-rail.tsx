// SOURCING: @tanstack/react-query for resume and cancel over programmable_graph_apply; a run
// itself starts and streams through ../../lib/program/run. Operation effect and availability
// come from the catalog (lib/program/operations), results draw through ./run-outputs. coss ui
// Textarea, Input and Badge, ui Button. Everything shown here is what Theorem said; there is
// no engine or liveness on this side (SPEC-PROGRAM-CANVAS law).
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { ProgramRunPark } from '@/lib/program/contracts'
import { Badge } from '@/components/coss/badge'
import { Input } from '@/components/coss/input'
import { Textarea } from '@/components/coss/textarea'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/icons'
import {
  cancelRun,
  programAuthorization,
  programKeys,
  requestApproval,
  runResult,
} from '@/lib/program/api'
import { isLiveRun } from '@/lib/program/media-contracts'
import {
  blockedNodes,
  externalNodes,
  needsApproval,
  requiringApproval,
  useOperations,
} from '@/lib/program/operations'
import { outputsOfReceipt } from '@/lib/program/outputs'
import {
  answerParkedRun,
  detachFromRun,
  openRunOptions,
  reattachProgramRun,
  resumeInterruptedRun,
  startProgramRun,
} from '@/lib/program/run'
import { sameDocument, useProgramDoc } from '@/lib/program/store'
import { describeError } from '@/lib/theorem/client'
import { RunOutputs } from './run-outputs'
import { CancelNotice, RunSettlement } from './run-settlement'
import { RunProgressBar } from './source-assets'
import { Choice, Json, Labeled, Section, ToolError } from './section'
import {
  ApprovalSection,
  PermissionSection,
  NoticesSection,
  ScheduleStatus,
} from './standing-sections'

const RESULT_POLL_MS = 3000

/**
 * Anything past advisory runs on a person's durable approval. With none to spend, the
 * request is filed and shown in Approval; Theorem still decides at admission.
 */
async function authorizeAndRun(client: QueryClient) {
  const { program, contentId, setRunFailure } = useProgramDoc.getState()
  if (!program) return
  // Authorization waits on Theorem; a graph closed meanwhile does not run.
  const still = sameDocument()
  try {
    let authorization = await programAuthorization(program)
    if (!authorization) {
      await requestApproval(program)
      // Within a grant, filing the request is what authorizes the run.
      authorization = await programAuthorization(program)
    }
    if (!still()) return
    if (authorization) await startProgramRun(openRunOptions(), authorization)
    else setRunFailure('This program needs your approval before it runs.')
  } catch (failure) {
    if (still()) setRunFailure(describeError(failure))
  }
  // A run spends its approval or a grant's allowance, so both read fresh after it.
  void client.invalidateQueries({ queryKey: programKeys.approvals(contentId) })
  void client.invalidateQueries({ queryKey: programKeys.grants() })
}

function Parked({ park }: { park: ProgramRunPark }) {
  const [answer, setAnswer] = useState('')
  const resume = useMutation({
    mutationFn: () =>
      answerParkedRun(park.resume_token, {
        ...openRunOptions(),
        human_answers: { [park.node_id]: { answer } },
      }),
  })
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        resume.mutate()
      }}
    >
      <Labeled label={park.prompt}>
        <Textarea
          size="sm"
          rows={3}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
        />
      </Labeled>
      <Button
        type="submit"
        size="sm"
        disabled={!answer.trim() || resume.isPending}
      >
        Answer and resume
      </Button>
      <ToolError error={resume.error} />
    </form>
  )
}

export function RunRail() {
  const lastReceipt = useProgramDoc((doc) => doc.receipt)
  const select = useProgramDoc((doc) => doc.select)
  const run = useProgramDoc((doc) => doc.run)
  const client = useQueryClient()
  // Keyed in the client's cache, so the lock holds from the first click through
  // authorization and startup, and outlives this tab being switched away.
  const start = useMutation({
    mutationKey: programKeys.run(),
    mutationFn: () => authorizeAndRun(client),
  })
  const starting = useIsMutating({ mutationKey: programKeys.run() }) > 0
  const busy = run?.active || starting
  const program = useProgramDoc((doc) => doc.program)
  const contentId = useProgramDoc((doc) => doc.contentId)
  const edited = useProgramDoc(
    (doc) => doc.definitionRevision !== doc.savedDefinition,
  )
  const operations = useOperations()
  const blocked = program ? blockedNodes(program, operations) : []
  const unapproved = program ? needsApproval(program, operations) : false
  const external = program ? externalNodes(program, operations) : []
  const cancel = useMutation({ mutationFn: cancelRun })
  // The canvas keeps the previous success during a rerun. Until the new run
  // has an id, neither its controls nor its poll may target that earlier run.
  const runId = run ? run.runId : lastReceipt?.run_id
  const receipt = lastReceipt?.run_id === runId ? lastReceipt : undefined
  const park = receipt?.parked
  // Token chunks stream into the node; the list keeps what happened to it.
  const events = (receipt?.events ?? run?.events ?? []).filter(
    (event) => event.kind !== 'node_token_chunk',
  )
  // The run's durable record: what is made before there is a receipt, and what its
  // requests left open. Read again when following ends, so what was true mid-run is
  // never left standing. Stopping watching stops reading.
  const record = useQuery({
    queryKey: [...programKeys.result(runId), run?.active],
    queryFn: () => runResult(runId!),
    enabled: Boolean(runId) && !run?.detached,
    placeholderData: (before) =>
      before?.run_id === runId ? before : undefined,
    refetchInterval: (query) =>
      isLiveRun(query.state.data?.status) ? RESULT_POLL_MS : false,
  })
  useEffect(() => {
    if (!record.data || record.data.run_id !== runId) return
    useProgramDoc
      .getState()
      .setRunProgress(
        isLiveRun(record.data.status) ? (record.data.progress ?? null) : null,
      )
  }, [record.data, runId])
  const liveProgress =
    record.data && isLiveRun(record.data.status)
      ? (record.data.progress ?? null)
      : null
  const outputs =
    receipt && program
      ? outputsOfReceipt(receipt, program)
      : record.data?.outputs

  // A result of an earlier revision is shown for what it is; the draft stays as edited.
  const stale = Boolean(
    receipt && (edited || (contentId && receipt.program_id !== contentId)),
  )
  const following = run?.active && runId
  const unwatched = run?.detached ? run.runId : undefined
  return (
    <>
      <Section title="Run">
        <Button
          size="sm"
          disabled={busy || blocked.length > 0 || unapproved}
          onClick={() => {
            if (client.isMutating({ mutationKey: programKeys.run() }) > 0)
              return
            start.mutate()
          }}
        >
          <Icon.Play />
          {busy ? 'Running' : 'Run program'}
        </Button>
        {blocked.map(({ node, reason }) => (
          <p key={node.id} className="text-destructive">
            {node.id}: {reason}
          </p>
        ))}
        {unapproved && program && (
          <>
            <p className="text-destructive">
              This program sends data outside Theorem, so it cannot run as
              advice.
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                useProgramDoc
                  .getState()
                  .adopt(requiringApproval(program, operations))
              }
            >
              Require my approval
            </Button>
          </>
        )}
        {(following || unwatched) && (
          <div className="flex flex-wrap gap-1">
            {following ? (
              <Button size="xs" variant="outline" onClick={detachFromRun}>
                Stop following
              </Button>
            ) : (
              <Button
                size="xs"
                variant="outline"
                onClick={() => void reattachProgramRun(unwatched!)}
              >
                Follow again
              </Button>
            )}
            <Button
              size="xs"
              variant="destructive"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate((runId ?? unwatched)!)}
            >
              Cancel run
            </Button>
          </div>
        )}
        {liveProgress && <RunProgressBar progress={liveProgress} />}
        {run?.detached && !run.failure && (
          <p role="status">Stopped following. The run continues in Theorem.</p>
        )}
        {/* Only of the run shown: a later one was not asked to cancel. */}
        {cancel.variables === runId && (
          <CancelNotice answer={cancel.data} status={record.data?.status} />
        )}
        {record.data && (
          <RunSettlement
            result={record.data}
            onResume={() => resumeInterruptedRun(record.data.run_id)}
          />
        )}
        <ToolError error={cancel.error} />
        <ToolError error={run?.failure} />
      </Section>
      {external.length > 0 && program && (
        <Section title="Sends outside Theorem">
          <ul className="flex flex-col gap-1">
            {external.map((node) => (
              <li key={node.id} className="flex flex-col">
                <span className="text-ink">
                  {node.id}: {node.block_id}
                </span>
                {['model_id', 'prompt'].map((name) =>
                  typeof node.parameters?.[name] === 'string' ? (
                    <span key={name} className="break-words">
                      {name.replace('_id', '')}: {node.parameters[name]}
                    </span>
                  ) : null,
                )}
                {program.edges
                  .filter((edge) => edge.to_node === node.id)
                  .map((edge) => (
                    <span key={edge.id}>
                      {edge.to_port} from {edge.from_node}
                    </span>
                  ))}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {outputs && outputs.length > 0 && (
        <Section title="Results">
          {stale && (
            <p role="status">
              From an earlier version of this graph. Run again to apply your
              edits.
            </p>
          )}
          <RunOutputs
            outputs={outputs}
            live={Boolean(record.data && isLiveRun(record.data.status))}
            origin={{
              runId,
              programId: receipt?.program_id ?? record.data?.program_id,
              nodeOf: (nodeId) =>
                program?.nodes.find((node) => node.id === nodeId),
            }}
          />
        </Section>
      )}
      <PermissionSection />
      <ApprovalSection />
      <Section title="Trigger">
        <TriggerEditor />
        <ScheduleStatus />
      </Section>
      <NoticesSection />
      {park && (
        <Section title="Waiting on you">
          <Parked key={park.ask_id} park={park} />
        </Section>
      )}
      {events.length > 0 && (
        <Section title={`Events, run ${runId?.split(':').at(-1)?.slice(0, 8)}`}>
          <ol className="flex flex-col gap-1">
            {events.map((event) => (
              <li key={event.sequence}>
                <Button
                  variant="ghost"
                  size="xs"
                  className="w-full justify-start gap-2 px-1 text-left font-normal"
                  onClick={() => select(event.node_id)}
                >
                  <span className="shrink-0 font-mono text-[10px] text-ink-faint">
                    {event.sequence}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-ink">
                    {event.node_id} {event.kind}
                  </span>
                  {event.cached && (
                    <Badge size="sm" variant="secondary">
                      cached
                    </Badge>
                  )}
                  {event.refusal_code && (
                    <Badge size="sm" variant="error">
                      {event.refusal_code}
                    </Badge>
                  )}
                </Button>
                {event.message && (
                  <p className="px-1 break-words">{event.message}</p>
                )}
              </li>
            ))}
          </ol>
        </Section>
      )}
      {receipt?.validation != null && (
        <Section title="Validation">
          <Json value={receipt.validation} />
        </Section>
      )}
    </>
  )
}

type ProgramTrigger = NonNullable<
  ReturnType<typeof useProgramDoc.getState>['program']
>['trigger']

const TRIGGER_KINDS: ReadonlyArray<{
  value: ProgramTrigger['kind']
  label: string
}> = [
  { value: 'graph_change', label: 'When the graph changes' },
  { value: 'schedule', label: 'On a schedule' },
  { value: 'coordination_stream', label: 'On a coordination stream' },
  { value: 'manual', label: 'Started by you' },
]

const NEW_TRIGGER: { [K in ProgramTrigger['kind']]: ProgramTrigger } = {
  graph_change: { kind: 'graph_change', labels: [], properties: [] },
  schedule: { kind: 'schedule', cron: '0 9 * * *' },
  coordination_stream: { kind: 'coordination_stream', stream: '' },
  manual: { kind: 'manual' },
}

function words(text: string) {
  return text
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean)
}

/** A trigger field: typing stays here until it is left, so a half-typed value never saves. */
function TriggerField({
  label,
  hint,
  placeholder,
  value,
  onCommit,
}: {
  label: string
  hint?: string
  placeholder?: string
  value: string
  onCommit: (next: string) => void
}) {
  const [text, setText] = useState(value)
  return (
    <Labeled label={label} hint={hint}>
      <Input
        size="sm"
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          if (text !== value) onCommit(text)
        }}
      />
    </Labeled>
  )
}

/** A standing program's trigger: Theorem's runner fires it, saved with the program. */
function TriggerEditor() {
  const trigger = useProgramDoc((doc) => doc.program?.trigger)
  const setTrigger = useProgramDoc((doc) => doc.setTrigger)
  if (!trigger) return null
  return (
    <>
      <Choice
        label="When this runs"
        value={trigger.kind}
        options={TRIGGER_KINDS}
        onChange={(kind) => {
          if (kind !== trigger.kind) setTrigger(NEW_TRIGGER[kind])
        }}
      />
      {trigger.kind === 'graph_change' && (
        <>
          <TriggerField
            key={`labels:${trigger.labels.join()}`}
            label="Labels"
            hint="A change has to carry all of these. Leave empty for any."
            placeholder="Spec, Deliverable"
            value={trigger.labels.join(', ')}
            onCommit={(next) => setTrigger({ ...trigger, labels: words(next) })}
          />
          <TriggerField
            key={`properties:${trigger.properties.join()}`}
            label="Properties"
            hint="A change has to touch one of these. Leave empty for any."
            placeholder="status, title"
            value={trigger.properties.join(', ')}
            onCommit={(next) =>
              setTrigger({ ...trigger, properties: words(next) })
            }
          />
        </>
      )}
      {trigger.kind === 'schedule' && (
        <TriggerField
          key={trigger.cron}
          label="Cron schedule"
          placeholder="0 9 * * *"
          value={trigger.cron}
          onCommit={(cron) => setTrigger({ kind: 'schedule', cron })}
        />
      )}
      {trigger.kind === 'coordination_stream' && (
        <TriggerField
          key={trigger.stream}
          label="Stream"
          value={trigger.stream}
          onCommit={(stream) =>
            setTrigger({ kind: 'coordination_stream', stream })
          }
        />
      )}
    </>
  )
}
