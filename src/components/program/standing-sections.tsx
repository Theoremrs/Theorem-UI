// SOURCING: @tanstack/react-query over Theorem's standing-program doors
// (programmable_graph triggers, materialize, set_trigger_paused, agency_proposals,
// stream_read, and the person-only program approval and grant routes), coss ui NumberField
// and Frame, ui Button and ./effect-quotes. Theorem's runner fires programs and its agency
// kernel holds approvals; everything shown here is what those said.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import type {
  AgencyProposalRow,
  StreamEvent,
  TriggerState,
} from '@/lib/program/api'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { eachGraphemeCluster, visibleText } from '@/lib/theorem/visible-text'
import { FramePanel } from '@/components/coss/frame'
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from '@/components/coss/number-field'
import { Button } from '@/components/ui/button'
import { useAllowSettle } from '@/components/ui/use-allow-settle'
import { VisibleText } from '@/components/ui/visible-text'
import {
  activateProgram,
  dismissProposal,
  issueGrant,
  listGrants,
  listProgramApprovals,
  listTriggers,
  loadProgram,
  programGrantScope,
  programKeys,
  readProgramStreams,
  setTriggerPaused,
  suspendGrant,
} from '@/lib/program/api'
import {
  authorizationFrom,
  openGraph,
  openRunOptions,
  startProgramRun,
} from '@/lib/program/run'
import { useProgramDoc } from '@/lib/program/store'
import {
  DOLLAR_DIGITS,
  EffectQuotes,
  dollars,
  shownTweakFields,
} from './effect-quotes'
import { formatDisplayLabel } from '@/lib/program/parameters'
import { Choice, Labeled, Section, ToolError } from './section'

const POLL_MS = 15_000
const NOTICE_LIMIT = 200
const NOTICES_SHOWN = 8

const when = (ms: number | null | undefined) =>
  typeof ms === 'number' ? new Date(ms).toLocaleString() : undefined

function Fact({ label, value }: { label: string; value: string | undefined }) {
  if (!value) return null
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0">{label}</dt>
      <dd className="min-w-0 break-words text-ink">
        <VisibleText text={value} />
      </dd>
    </div>
  )
}

function TriggerFacts({ state }: { state: TriggerState }) {
  const last = state.last
  return (
    <>
      <dl className="flex flex-col gap-1">
        <Fact
          label="State"
          value={
            state.paused
              ? 'Paused'
              : state.pending?.status === 'awaiting_approval'
                ? 'Waiting for approval'
                : state.pending
                  ? 'Running'
                  : 'Active'
          }
        />
        {!state.paused && (
          <Fact label="Next due" value={when(state.next_due_ms)} />
        )}
        <Fact
          label="Last run"
          value={
            last
              ? [
                  last.status ? formatDisplayLabel(last.status) : undefined,
                  when(last.at_ms),
                ]
                  .filter(Boolean)
                  .join(', ')
              : undefined
          }
        />
        <Fact label="Fired" value={state.fired?.toString()} />
        <Fact
          label="Missed slots"
          value={state.missed_slots ? state.missed_slots.toString() : undefined}
        />
        <Fact
          label="Skipped for budget"
          value={
            state.budget_skipped ? state.budget_skipped.toString() : undefined
          }
        />
      </dl>
      <ToolError error={last?.message} />
    </>
  )
}

/** An edit is a new program by content; the version it replaces stops firing. */
async function pauseEarlierVersions(
  name: string,
  contentId: string | undefined,
  triggers: Array<TriggerState>,
) {
  const earlier = triggers.filter(
    (state) =>
      state.name === name && state.program_id !== contentId && !state.paused,
  )
  await Promise.all(
    earlier.map((state) =>
      loadProgram(state.program_id).then((loaded) =>
        setTriggerPaused(loaded.program, true),
      ),
    ),
  )
}

/** Whether Theorem's runner fires this program, and what it last did. */
export function ScheduleStatus() {
  const program = useProgramDoc((doc) => doc.program)!
  const contentId = useProgramDoc((doc) => doc.contentId)
  const client = useQueryClient()
  const triggers = useQuery({
    queryKey: programKeys.triggers(),
    queryFn: listTriggers,
    refetchInterval: POLL_MS,
  })
  const refresh = () =>
    client.invalidateQueries({ queryKey: programKeys.triggers() })
  const activate = useMutation({
    // The earlier version keeps firing until this one is admitted; a refused or
    // failed activation leaves it running.
    mutationFn: async () => {
      const activated = await activateProgram(program)
      // What Theorem activated may be newer than the last save, so it is the one kept.
      await pauseEarlierVersions(
        program.name,
        activated.program_id,
        triggers.data ?? [],
      )
      return activated
    },
    onSettled: () => {
      void refresh()
      // Its nodes have graph records now, so a neighborhood can start from them.
      void client.invalidateQueries({
        queryKey: ['programs', 'node-records'],
      })
    },
  })
  // Pause and Resume act on the version shown running, not on edits not saved yet.
  const pause = useMutation({
    mutationFn: async ({
      programId,
      paused,
    }: {
      programId: string
      paused: boolean
    }) => setTriggerPaused((await loadProgram(programId)).program, paused),
    onSettled: refresh,
  })
  // Editing an active graph leaves the earlier version firing until it is stopped.
  const pauseRunning = useMutation({
    mutationFn: () =>
      pauseEarlierVersions(program.name, contentId, triggers.data ?? []),
    onSettled: refresh,
  })
  const state = triggers.data?.find(
    (candidate) => candidate.program_id === contentId,
  )
  // A program a person starts has nothing for the runner to fire, pause or activate.
  if (program.trigger.kind === 'manual')
    return <p className="text-xs text-ink-muted">Started by you</p>
  const replaces = triggers.data?.some(
    (candidate) =>
      candidate.name === program.name &&
      candidate.program_id !== contentId &&
      !candidate.paused,
  )
  return (
    <>
      <ToolError
        error={
          triggers.error ?? activate.error ?? pause.error ?? pauseRunning.error
        }
      />
      {state ? (
        <>
          <TriggerFacts state={state} />
          {/* Activated, but an earlier version still fires: the switch is not done. */}
          {replaces && (
            <p className="text-xs text-ink-muted">
              An earlier version is still running alongside this one.
            </p>
          )}
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={pause.isPending}
              onClick={() =>
                pause.mutate({
                  programId: state.program_id,
                  paused: !state.paused,
                })
              }
            >
              {state.paused ? 'Resume' : 'Pause'}
            </Button>
            {replaces && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pauseRunning.isPending}
                onClick={() => pauseRunning.mutate()}
              >
                Pause earlier version
              </Button>
            )}
          </div>
        </>
      ) : (
        <div className="flex gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={activate.isPending || !triggers.data}
            onClick={() => activate.mutate()}
          >
            {replaces ? 'Activate this version' : 'Activate'}
          </Button>
          {replaces && (
            <Button
              size="sm"
              variant="ghost"
              disabled={pauseRunning.isPending}
              onClick={() => pauseRunning.mutate()}
            >
              Pause running version
            </Button>
          )}
        </div>
      )}
    </>
  )
}

const LONG_RUN_VALUE_CHARS = 120

export type RunExtraItem =
  | { kind: 'pin'; key: string; step: string }
  | { kind: 'empty'; key: string; step: string }
  | { kind: 'value'; key: string; step: string; field: string; value: string }

function stepNameOf(program: ProgramDefinition | undefined, nodeId: string) {
  const node = program?.nodes.find((candidate) => candidate.id === nodeId)
  const label = (node as { contract?: { name?: string } } | undefined)?.contract
    ?.name
  return label && label !== nodeId ? `${label} (${nodeId})` : nodeId
}

function formatRunOptionValue(value: unknown): string {
  if (typeof value === 'string') return value.length === 0 ? '""' : value
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  ) {
    return String(value)
  }
  return JSON.stringify(value)
}

function previewRunValue(raw: string): {
  previewRaw: string
  truncated: boolean
} {
  let out = ''
  let visibleLen = 0
  for (const cluster of eachGraphemeCluster(raw)) {
    if (cluster.includes('\n')) {
      return { previewRaw: out, truncated: true }
    }
    const renderedLen = visibleText(cluster).length
    if (visibleLen > 0 && visibleLen + renderedLen > LONG_RUN_VALUE_CHARS) {
      return { previewRaw: out, truncated: true }
    }
    out += cluster
    visibleLen += renderedLen
  }
  return { previewRaw: out, truncated: false }
}

/**
 * Builds the list of extra values and pinned steps that `openRunOptions()` will
 * send on a manual run, omitting tweak fields already rendered by `EffectQuotes`.
 * Walks every key returned by `openRunOptions()` so a later field cannot be sent
 * unseen.
 */
export function buildRunExtras(
  options: Record<string, unknown> | undefined,
  program: ProgramDefinition | undefined,
  alreadyShownTweaks: Set<string>,
): Array<RunExtraItem> {
  if (!options) return []
  const items: Array<RunExtraItem> = []
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined || value === null) continue
    if (
      key === 'tweaks' &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      for (const [nodeId, tweak] of Object.entries(
        value as Record<string, unknown>,
      )) {
        if (tweak === undefined) continue
        const step = stepNameOf(program, nodeId)
        if (
          tweak !== null &&
          typeof tweak === 'object' &&
          !Array.isArray(tweak)
        ) {
          const entries = Object.entries(tweak as Record<string, unknown>)
          if (entries.length === 0) {
            items.push({
              kind: 'empty',
              key: `tweak\0${nodeId}`,
              step,
            })
            continue
          }
          for (const [field, fieldVal] of entries) {
            if (fieldVal === undefined) continue
            if (alreadyShownTweaks.has(`${nodeId}\0${field}`)) continue
            items.push({
              kind: 'value',
              key: `tweak\0${nodeId}\0${field}`,
              step,
              field,
              value: formatRunOptionValue(fieldVal),
            })
          }
        } else {
          items.push({
            kind: 'value',
            key: `tweak\0${nodeId}`,
            step,
            field: 'value',
            value: formatRunOptionValue(tweak),
          })
        }
      }
      continue
    }
    if (
      key === 'pinned_nodes' &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      for (const nodeId of Object.keys(value)) {
        items.push({
          kind: 'pin',
          key: `pin\0${nodeId}`,
          step: stepNameOf(program, nodeId),
        })
      }
      continue
    }
    // Any other field added to `openRunOptions()` later is listed rather than hidden.
    if (typeof value === 'object' && !Array.isArray(value)) {
      for (const [entryKey, entryVal] of Object.entries(
        value as Record<string, unknown>,
      )) {
        if (entryVal === undefined) continue
        items.push({
          kind: 'value',
          key: `option\0${key}\0${entryKey}`,
          step: key,
          field: entryKey,
          value: formatRunOptionValue(entryVal),
        })
      }
    } else if (!(Array.isArray(value) && value.length === 0)) {
      items.push({
        kind: 'value',
        key: `option\0${key}`,
        step: key,
        field: 'value',
        value: formatRunOptionValue(value),
      })
    }
  }
  return items
}

const pinObjectTokens = new WeakMap<object, number>()
let nextPinObjectToken = 0

function pinTokenOf(pin: object): number {
  let token = pinObjectTokens.get(pin)
  if (token === undefined) {
    nextPinObjectToken += 1
    token = nextPinObjectToken
    pinObjectTokens.set(pin, token)
  }
  return token
}

/**
 * Compact fingerprint of `openRunOptions()` for the settle wait: identifies
 * pinned results by `value_hash` (or object identity) without serializing
 * potentially megabyte-scale pinned outputs.
 */
export function fingerprintRunOptions(
  options: Record<string, unknown> | undefined,
): unknown {
  if (!options) return null
  return Object.entries(options)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => {
      if (
        key === 'pinned_nodes' &&
        value &&
        typeof value === 'object' &&
        !Array.isArray(value)
      ) {
        const pins = Object.entries(value as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([nodeId, pin]) => {
            if (pin && typeof pin === 'object') {
              const record = pin as { value_hash?: unknown }
              if (typeof record.value_hash === 'string') {
                return [nodeId, record.value_hash]
              }
              return [nodeId, pinTokenOf(pin)]
            }
            return [nodeId, pin]
          })
        return [key, pins]
      }
      return [key, value]
    })
}

function RunExtraRow({ item }: { item: RunExtraItem }) {
  const [expanded, setExpanded] = useState(false)
  const rawValue = item.kind === 'value' ? item.value : null
  const preview = useMemo(
    () => (rawValue !== null ? previewRunValue(rawValue) : null),
    [rawValue],
  )
  if (item.kind === 'pin') {
    return (
      <li className="break-words text-ink">
        <VisibleText text={item.step} /> uses its pinned result
      </li>
    )
  }
  if (item.kind === 'empty') {
    return (
      <li className="break-words text-ink">
        <VisibleText text={item.step} />: no values
      </li>
    )
  }
  const { previewRaw, truncated } = preview!
  const label = `${visibleText(item.step)} ${visibleText(item.field)}`
  return (
    <li className="break-words whitespace-pre-wrap text-ink">
      <VisibleText text={item.step} /> · <VisibleText text={item.field} />:{' '}
      <VisibleText text={truncated && !expanded ? previewRaw : item.value} />
      {truncated && !expanded ? '…' : null}
      {truncated && (
        <>
          {' '}
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? `Show less for ${label}`
                : `Show full value for ${label}`
            }
            onClick={() => setExpanded((was) => !was)}
            className="text-xs text-link underline underline-offset-2"
          >
            {expanded ? 'Show less' : 'Show full value'}
          </button>
        </>
      )}
    </li>
  )
}

function ApprovalRow({ proposal }: { proposal: AgencyProposalRow }) {
  // Theorem reads grants only for a program that runs within them; in the other two
  // modes a grant would allow nothing, so none is offered.
  const withinGrants = useProgramDoc(
    (doc) => doc.program?.approval.mode === 'preapproved_within_grants',
  )
  const client = useQueryClient()
  // The request is for the saved graph; unsaved edits are not what it would send.
  const program = useProgramDoc((doc) => doc.program)
  const tweaks = useProgramDoc((doc) => doc.tweaks)
  // Subscribe to layout.pins so changes to what openRunOptions() returns re-render this row.
  useProgramDoc((doc) => doc.layout.pins)
  const edited = useProgramDoc(
    (doc) => doc.definitionRevision !== doc.savedDefinition,
  )
  const refresh = () => {
    void client.invalidateQueries({
      queryKey: programKeys.approvals(proposal.program_id),
    })
    void client.invalidateQueries({ queryKey: programKeys.triggers() })
  }
  // A triggered request resumes on its own once approved; a person's own run is started
  // here. Theorem files that one under `manual:<when>`. Empty trigger_refs is not manual.
  const manual =
    proposal.trigger_refs.length > 0 &&
    proposal.trigger_refs.every((ref) => ref.startsWith('manual:'))
  // Manual approval would run the open graph on screen; hold it while unsaved edits exist.
  const blockedByEdits = manual && edited
  const quotes = proposal.effects ?? []
  const quoted = program && !edited ? { program, tweaks } : undefined
  const runOptions = manual ? openRunOptions() : undefined
  const runExtras = manual
    ? buildRunExtras(runOptions, program, shownTweakFields(quotes, quoted))
    : []
  const approve = useMutation({
    mutationFn: async () => {
      // The graph as approved: it is the one that runs, even if closed meanwhile.
      const graph = openGraph()
      const options = openRunOptions()
      const authorization = await authorizationFrom(
        proposal.id,
        proposal.expires_at_ms,
      )
      if (graph?.still()) useProgramDoc.getState().setRunFailure(undefined)
      // The run is followed by the graph from here on, not by this card.
      if (manual) void startProgramRun(options, authorization, graph)
    },
    onSettled: refresh,
  })
  const dismiss = useMutation({
    mutationFn: () => dismissProposal(proposal.id, 'Declined on the canvas'),
    onSettled: refresh,
  })
  const settleFingerprint = JSON.stringify([
    proposal.id,
    proposal.what_changed,
    quotes,
    proposal.disclosures,
    proposal.risk_tier,
    proposal.reversibility,
    proposal.expires_at_ms,
    program && !edited ? [program.nodes, tweaks] : null,
    manual ? fingerprintRunOptions(runOptions) : null,
  ])
  const { blocked, allowButtonProps } = useAllowSettle(true, settleFingerprint)
  return (
    <li>
      <FramePanel className="flex flex-col gap-2 border-separator bg-raised p-2">
        <p className="break-words whitespace-pre-wrap text-ink">
          <VisibleText text={proposal.what_changed} />
        </p>
        <EffectQuotes quotes={quotes} quoted={quoted} />
        {runExtras.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-ink-muted">
              Also used by this run
            </p>
            <ul
              aria-label="Also used by this run"
              className="flex flex-col gap-1"
            >
              {runExtras.map((item) => (
                <RunExtraRow key={item.key} item={item} />
              ))}
            </ul>
          </div>
        )}
        {proposal.disclosures.map((disclosure) => (
          <p key={disclosure.id} className="break-words whitespace-pre-wrap">
            <VisibleText text={disclosure.text} />
          </p>
        ))}
        <dl className="flex flex-col gap-1">
          <Fact label="Risk" value={formatDisplayLabel(proposal.risk_tier)} />
          <Fact
            label="Reversibility"
            value={formatDisplayLabel(proposal.reversibility)}
          />
          <Fact label="Offer expires" value={when(proposal.expires_at_ms)} />
        </dl>
        <ToolError error={approve.error ?? dismiss.error} />
        {blockedByEdits && (
          <p role="status" className="text-xs text-ink-muted">
            This graph has unsaved edits, so it no longer matches this request.
          </p>
        )}
        <div className="flex gap-1">
          <Button
            size="xs"
            {...allowButtonProps(() => {
              if (!blockedByEdits) approve.mutate()
            }, approve.isPending || blockedByEdits)}
          >
            {manual ? 'Approve and run' : 'Approve'}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={dismiss.isPending}
            onClick={() => dismiss.mutate()}
          >
            Decline
          </Button>
        </div>
        {withinGrants && (
          <GrantForm
            proposal={proposal}
            settleBlocked={blocked}
            allowButtonProps={allowButtonProps}
          />
        )}
      </FramePanel>
    </li>
  )
}

/** Requests waiting on this person, for manual and triggered runs of this exact program. */
export function ApprovalSection() {
  const advisory = useProgramDoc((doc) => doc.program?.authority === 'advisory')
  const contentId = useProgramDoc((doc) => doc.contentId)
  const approvals = useQuery({
    queryKey: programKeys.approvals(contentId),
    queryFn: () => listProgramApprovals(contentId!),
    enabled: !advisory && Boolean(contentId),
    refetchInterval: POLL_MS,
  })
  const waiting = approvals.data?.filter(
    (proposal) => proposal.authoritative_state === 'awaiting_approval',
  )
  if (advisory || (!approvals.error && !waiting?.length)) return null
  return (
    <Section title="Approval">
      <ToolError error={approvals.error} />
      <ul className="flex flex-col gap-2">
        {waiting?.map((proposal) => (
          <ApprovalRow key={proposal.id} proposal={proposal} />
        ))}
      </ul>
    </Section>
  )
}

const APPROVAL_MODES = [
  { value: 'require_each_run', label: 'Ask before every run' },
  { value: 'require_side_effects', label: 'Ask when it has side effects' },
  { value: 'preapproved_within_grants', label: 'Run within a grant' },
] as const

const AUTHORITIES = [
  { value: 'advisory', label: 'Only advise' },
  { value: 'authorization_commit', label: 'Act on your approval' },
] as const

const DAY_MS = 24 * 60 * 60 * 1000

function Count({
  label,
  unit,
  value,
  onChange,
  step,
}: {
  label: string
  unit: string
  value: number | null
  onChange: (next: number | null) => void
  step?: 'any'
}) {
  return (
    <Labeled label={label}>
      <NumberField
        size="sm"
        step={step}
        // A dollar field takes what a quote can say.
        format={step === 'any' ? DOLLAR_DIGITS : undefined}
        value={value}
        onValueChange={onChange}
      >
        <NumberFieldGroup>
          <NumberFieldDecrement aria-label={`Fewer ${unit}`} />
          <NumberFieldInput />
          <NumberFieldIncrement aria-label={`More ${unit}`} />
        </NumberFieldGroup>
      </NumberField>
    </Labeled>
  )
}

/** Repeats this request's quote without asking again, within a count and a money limit. */
function GrantForm({
  proposal,
  settleBlocked,
  allowButtonProps,
}: {
  proposal: AgencyProposalRow
  settleBlocked: boolean
  allowButtonProps: ReturnType<typeof useAllowSettle>['allowButtonProps']
}) {
  const approval = useProgramDoc((doc) => doc.program!.approval)
  const client = useQueryClient()
  const quotes = proposal.effects ?? []
  const priced = quotes.every((quote) => quote.maxCostMicroUsd !== null)
  const perRun = quotes.reduce(
    (sum, quote) => sum + (quote.maxCostMicroUsd ?? 0),
    0,
  )
  const [runs, setRuns] = useState<number | null>(10)
  const [days, setDays] = useState<number | null>(30)
  const [limit, setLimit] = useState<number | null>(null)
  const dollarsLimit =
    limit ?? (priced ? (perRun * Number(runs)) / 1_000_000 : null)
  const issue = useMutation({
    mutationFn: () =>
      issueGrant({
        proposalId: proposal.id,
        maximumFrequency: Number(runs),
        maximumCostMicroUsd: Math.round(Number(dollarsLimit) * 1_000_000),
        expiresAtMs: Date.now() + Number(days) * DAY_MS,
      }),
    onSuccess: ({ grant_id }) =>
      useProgramDoc.getState().setApproval({
        ...approval,
        grant_ids: [...approval.grant_ids, grant_id],
      }),
    onSettled: () =>
      client.invalidateQueries({ queryKey: programKeys.grants() }),
  })
  const invalid = !(
    Number(runs) > 0 &&
    Number(days) > 0 &&
    dollarsLimit !== null
  )
  return (
    <form
      className="flex flex-col gap-2 border-t border-separator pt-2"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.repeat || settleBlocked)) {
          event.preventDefault()
        }
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (settleBlocked || issue.isPending || invalid) return
        issue.mutate()
      }}
    >
      <div className="grid grid-cols-3 gap-2">
        <Count
          label="Runs allowed"
          unit="runs"
          value={runs}
          onChange={setRuns}
        />
        <Count label="For days" unit="days" value={days} onChange={setDays} />
        <Count
          label="Up to (USD)"
          unit="dollars"
          // A price is rarely whole dollars; a step of one would refuse the form.
          step="any"
          value={dollarsLimit}
          onChange={setLimit}
        />
      </div>
      <ToolError error={issue.error} />
      <Button
        type="submit"
        size="xs"
        variant="outline"
        {...allowButtonProps(() => {}, issue.isPending || invalid)}
      >
        Allow repeats without asking
      </Button>
      {issue.data && <p role="status">Allowed. Manage it under Permission.</p>}
    </form>
  )
}

/** Whether this program only advises or acts; acting is what runs a side effect. */
export function AuthorityChoice() {
  const authority = useProgramDoc((doc) => doc.program!.authority)
  const setAuthority = useProgramDoc((doc) => doc.setAuthority)
  return (
    <Choice
      label="What this program may do"
      value={authority}
      options={AUTHORITIES}
      onChange={setAuthority}
    />
  )
}

/** How this program is allowed to run: asked each time, or within signed grants. */
export function PermissionSection() {
  const authority = useProgramDoc((doc) => doc.program!.authority)
  const approval = useProgramDoc((doc) => doc.program!.approval)
  const name = useProgramDoc((doc) => doc.program!.name)
  const client = useQueryClient()
  const within = approval.mode === 'preapproved_within_grants'
  const grants = useQuery({
    queryKey: programKeys.grants(),
    queryFn: listGrants,
    enabled: within && authority !== 'advisory',
  })
  const suspend = useMutation({
    mutationFn: (grant: { id: string; suspended: boolean }) =>
      suspendGrant(grant.id, grant.suspended),
    onSettled: () =>
      client.invalidateQueries({ queryKey: programKeys.grants() }),
  })
  const scope = programGrantScope(name)
  const mine = grants.data?.filter((grant) => grant.target_scope === scope)
  return (
    <Section title="Permission">
      <AuthorityChoice />
      {authority !== 'advisory' && (
        <Choice
          label="How this program may run"
          value={approval.mode}
          options={APPROVAL_MODES}
          onChange={(mode) =>
            useProgramDoc.getState().setApproval({ ...approval, mode })
          }
        />
      )}
      {authority !== 'advisory' && within && (
        <>
          <ToolError error={grants.error ?? suspend.error} />
          <ul className="flex flex-col gap-1">
            {mine?.map((grant) => (
              <li key={grant.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 break-words">
                  {grant.program_executions ?? 0} of {grant.maximum_frequency}{' '}
                  runs, until {when(grant.expires_at_ms)}
                  {grant.maximum_cost_micro_usd !== undefined && (
                    <span className="block text-ink">
                      {dollars(grant.spent_micro_usd ?? 0)} spent and{' '}
                      {dollars(grant.reserved_micro_usd ?? 0)} reserved of{' '}
                      {dollars(grant.maximum_cost_micro_usd)}
                    </span>
                  )}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={suspend.isPending}
                  onClick={() =>
                    suspend.mutate({
                      id: grant.id,
                      suspended: !grant.suspended,
                    })
                  }
                >
                  {grant.suspended ? 'Restore' : 'Suspend'}
                </Button>
              </li>
            ))}
          </ul>
          {/* Only a list that loaded can be called empty. */}
          {mine?.length === 0 && (
            <p>Approve a run to allow repeats of it without asking.</p>
          )}
        </>
      )}
    </Section>
  )
}

const noticeText = (event: StreamEvent) => {
  const chip = event.payload?.chip
  if (typeof chip === 'string') return chip
  if (event.kind === 'program.approval_required') return 'Asked for approval'
  return event.kind ?? 'Notice'
}

/** What this program's standing runs told the person, newest first. */
export function NoticesSection() {
  const contentId = useProgramDoc((doc) => doc.contentId)
  const notices = useQuery({
    queryKey: programKeys.streams(),
    queryFn: () => readProgramStreams(NOTICE_LIMIT),
    refetchInterval: POLL_MS,
  })
  const mine = notices.data
    ?.filter((event) => event.payload?.program_id === contentId)
    .reverse()
    .slice(0, NOTICES_SHOWN)
  if (!notices.error && !mine?.length) return null
  return (
    <Section title="Notices">
      <ToolError error={notices.error} />
      <ol className="flex flex-col gap-1">
        {mine?.map((event, index) => (
          <li key={event.id ?? index} className="flex flex-col">
            <span className="break-words text-ink">{noticeText(event)}</span>
            {event.created_at && <span>{event.created_at}</span>}
          </li>
        ))}
      </ol>
    </Section>
  )
}
