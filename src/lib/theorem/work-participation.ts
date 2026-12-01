// SOURCING: zod (already the wire reader in lib/appearance and lib/blocks/bridge) reads the owner's contract; the command and consequence vocabulary mirrors theorem-surface-contracts participation.rs and is pinned to the same table by src/lib/blocks/artifact-runtime/master-implementation-cor-015.test.ts. This is the pure projection the run and work controls render from; no component library is involved because no component lives here.
import { z } from 'zod'

// ── The vocabulary (IMP-COR-015; COP-01..COP-04, FND-07) ────────────────────

export const COMMAND_KINDS = [
  'pause',
  'stop',
  'cancel',
  'decline',
  'abandon',
] as const
const commandKind = z.enum(COMMAND_KINDS)
export type CommandKind = z.infer<typeof commandKind>

const targetKind = z.enum(['step', 'run', 'assignment', 'work_item'])
export type TargetKind = z.infer<typeof targetKind>

/** `immediate` exists on the wire so it can be refused; no owner supports it and nothing here offers it. */
const boundary = z.enum(['after_current_effect', 'immediate'])
export type Boundary = z.infer<typeof boundary>

const deliveryStatus = z.enum([
  'pending',
  'held',
  'stopped',
  'cancelled',
  'declined',
  'abandoned',
  'refused',
])
export type DeliveryStatus = z.infer<typeof deliveryStatus>

const consequences = z.strictObject({
  step: z.enum([
    'unchanged',
    'held_at_boundary',
    'ends_at_boundary',
    'not_dispatched',
  ]),
  children: z.enum(['unchanged', 'policy_applied']),
  assignment: z.enum(['preserved', 'released']),
  durableState: z.enum(['retained', 'responsibility_released']),
})
export type Consequences = z.infer<typeof consequences>

/** What a command that has not happened, or was refused, did: nothing. */
export const NOTHING: Consequences = {
  step: 'unchanged',
  children: 'unchanged',
  assignment: 'preserved',
  durableState: 'retained',
}

const RETAINED_RUN: Pick<Consequences, 'assignment' | 'durableState'> = {
  assignment: 'preserved',
  durableState: 'retained',
}

/** The consequence table, pinned in the cor-015 test against the same vector Rust pins on both sides. */
export const CONSEQUENCE_TABLE: ReadonlyArray<
  readonly [CommandKind, TargetKind, Consequences]
> = [
  [
    'pause',
    'run',
    { step: 'held_at_boundary', children: 'unchanged', ...RETAINED_RUN },
  ],
  [
    'stop',
    'run',
    { step: 'ends_at_boundary', children: 'unchanged', ...RETAINED_RUN },
  ],
  [
    'cancel',
    'run',
    { step: 'ends_at_boundary', children: 'policy_applied', ...RETAINED_RUN },
  ],
  [
    'decline',
    'step',
    { step: 'not_dispatched', children: 'unchanged', ...RETAINED_RUN },
  ],
  [
    'abandon',
    'assignment',
    {
      step: 'unchanged',
      children: 'unchanged',
      assignment: 'released',
      durableState: 'responsibility_released',
    },
  ],
  [
    'abandon',
    'work_item',
    {
      step: 'unchanged',
      children: 'unchanged',
      assignment: 'released',
      durableState: 'responsibility_released',
    },
  ],
]

export function consequencesOf(
  command: CommandKind,
  target: TargetKind,
): Consequences | undefined {
  return CONSEQUENCE_TABLE.find(([c, t]) => c === command && t === target)?.[2]
}

// ── The wire, read from untrusted JSON ──────────────────────────────────────

const text = z
  .string()
  .refine((value) => value.trim() !== '', { message: 'blank' })
const count = z.number().int().nonnegative()
const commandTarget = z.strictObject({ kind: targetKind, id: text })
export type CommandTarget = z.infer<typeof commandTarget>

const USAGE_KEYS = [
  'cpuMillis',
  'vmMillis',
  'wallWaitMillis',
  'modelCalls',
  'hostCalls',
  'bytes',
  'loadedWeightBytes',
  'outstandingRequests',
  'paidMicros',
] as const
const usage = z.strictObject({
  cpuMillis: count.optional(),
  vmMillis: count.optional(),
  wallWaitMillis: count.optional(),
  modelCalls: count.optional(),
  hostCalls: count.optional(),
  bytes: count.optional(),
  loadedWeightBytes: count.optional(),
  outstandingRequests: count.optional(),
  paidMicros: count.optional(),
})
type Usage = z.infer<typeof usage>

const effectStatus = z.enum(['completed', 'failed', 'unknown'])
export type EffectStatus = z.infer<typeof effectStatus>
const effectRef = z.strictObject({ effectId: text, status: effectStatus })
export type EffectRef = z.infer<typeof effectRef>

const childState = z.strictObject({
  runId: text,
  charge: z.enum(['open', 'uncertain', 'settled', 'released']),
  disposition: z.enum([
    'continuing',
    'cancel_propagating',
    'closed',
    'uncertain_held',
  ]),
})
export type ChildState = z.infer<typeof childState>

const budgetOutcome = z.strictObject({
  phase: z.enum(['open', 'awaiting_children', 'closed']),
  held: usage,
  released: usage,
  uncertain: usage,
  openChildren: z.array(text).optional(),
})
export type BudgetOutcome = z.infer<typeof budgetOutcome>

const settlement = z.strictObject({
  actor: text,
  delivery: deliveryStatus,
  inFlightEffect: text.optional(),
  lastEffect: effectRef.optional(),
  consequences,
  children: z.array(childState).optional(),
  budget: budgetOutcome.optional(),
  uncertainEffects: z.array(text).optional(),
  refusal: text.optional(),
})
export type Settlement = z.infer<typeof settlement>

const approvalBinding = z.strictObject({
  approvalId: text,
  grantId: text.optional(),
  action: commandKind,
  target: commandTarget,
  scope: text,
  effect: text,
})
export type ApprovalBinding = z.infer<typeof approvalBinding>

const commandSchema = z.strictObject({
  commandId: text,
  command: commandKind,
  target: commandTarget,
  requestedBoundary: boundary.optional(),
  reason: text.optional(),
  approval: approvalBinding.optional(),
  settlement: settlement.optional(),
})
export type ParticipationCommand = z.infer<typeof commandSchema>

const runPhase = z.enum(['active', 'held', 'stopped', 'cancelled'])
export type RunPhase = z.infer<typeof runPhase>

const statusSchema = z.strictObject({
  runId: text,
  phase: runPhase,
  supportedBoundaries: z.array(boundary),
  declinedSteps: z.array(text).optional(),
  lastEffect: effectRef.optional(),
  uncertainEffects: z.array(text).optional(),
  children: z.array(childState).optional(),
  budget: budgetOutcome.optional(),
  pending: z.array(text).optional(),
  commands: z.array(commandSchema).optional(),
})
export type ParticipationStatus = z.infer<typeof statusSchema>

/** The delivery each command settles as, once the owner has acted. */
const SETTLES_AS: Record<CommandKind, DeliveryStatus> = {
  pause: 'held',
  stop: 'stopped',
  cancel: 'cancelled',
  decline: 'declined',
  abandon: 'abandoned',
}
const TAKES_BOUNDARY = new Set<CommandKind>(['pause', 'stop', 'cancel'])

const amount = (value: Usage, key: (typeof USAGE_KEYS)[number]) =>
  value[key] ?? 0

function uncertainCostRefunded(budget: BudgetOutcome | undefined): boolean {
  return (
    budget !== undefined &&
    USAGE_KEYS.some(
      (key) => amount(budget.uncertain, key) > amount(budget.held, key),
    )
  )
}

/**
 * Why a command that parsed is still not one an owner could have produced, or
 * undefined. The same rules as the contract's `validate`: a pair no owner
 * defines, a boundary on a command that takes none, an approval for another
 * action or target, a delivery the command cannot produce, consequences other
 * than the table's, and uncertain cost reported outside what the run holds.
 */
export function participationProblem(
  command: ParticipationCommand,
): string | undefined {
  const table = consequencesOf(command.command, command.target.kind)
  if (!table)
    return `${command.command} has no meaning at a ${command.target.kind} target`
  if (
    command.requestedBoundary !== undefined &&
    !TAKES_BOUNDARY.has(command.command)
  )
    return `${command.command} takes no boundary`
  const approval = command.approval
  if (approval) {
    if (approval.action !== command.command)
      return 'the approval names another action than the command'
    if (
      approval.target.kind !== command.target.kind ||
      approval.target.id !== command.target.id
    )
      return 'the approval names another target than the command'
  }
  const observed = command.settlement
  if (!observed) return undefined
  const { delivery } = observed
  if (
    delivery !== 'pending' &&
    delivery !== 'refused' &&
    delivery !== SETTLES_AS[command.command]
  )
    return `${command.command} cannot settle as ${delivery}`
  const expected =
    delivery === 'pending' || delivery === 'refused' ? NOTHING : table
  const got = observed.consequences
  if (
    got.step !== expected.step ||
    got.children !== expected.children ||
    got.assignment !== expected.assignment ||
    got.durableState !== expected.durableState
  )
    return 'the consequences are not those this command defines'
  if ((delivery === 'refused') !== (observed.refusal !== undefined))
    return 'a refusal code goes with a refused delivery and nothing else'
  if (observed.inFlightEffect !== undefined && delivery !== 'pending')
    return 'only a pending command waits on an in-flight effect'
  if (uncertainCostRefunded(observed.budget))
    return 'uncertain cost is part of what the run holds; it is not refunded'
  return undefined
}

/** A command read from JSON, or undefined when it is malformed or contradicts itself. */
export function readParticipationCommand(
  value: unknown,
): ParticipationCommand | undefined {
  const parsed = commandSchema.safeParse(value)
  return parsed.success && participationProblem(parsed.data) === undefined
    ? parsed.data
    : undefined
}

/** A run's participation status read from JSON, or undefined. */
export function readParticipationStatus(
  value: unknown,
): ParticipationStatus | undefined {
  const parsed = statusSchema.safeParse(value)
  if (!parsed.success) return undefined
  const status = parsed.data
  if (uncertainCostRefunded(status.budget)) return undefined
  return (status.commands ?? []).every(
    (command) => participationProblem(command) === undefined,
  )
    ? status
    : undefined
}

// ── What a control may offer ────────────────────────────────────────────────

/** The commands the run owner settles, and the ones the work owner settles. */
export const RUN_OWNER_COMMANDS: ReadonlyArray<
  readonly [CommandKind, TargetKind]
> = [
  ['pause', 'run'],
  ['stop', 'run'],
  ['cancel', 'run'],
  ['decline', 'step'],
]
export const WORK_OWNER_COMMANDS: ReadonlyArray<
  readonly [CommandKind, TargetKind]
> = [
  ['abandon', 'assignment'],
  ['abandon', 'work_item'],
]

const CONSEQUENCE_LINES = {
  step: {
    unchanged: 'Step: unchanged',
    held_at_boundary: 'Step: held at the next boundary',
    ends_at_boundary: 'Step: ends at the next boundary',
    not_dispatched: 'Step: not dispatched',
  },
  children: {
    unchanged: 'Child runs: unchanged',
    policy_applied: "Child runs: follow the owner's policy",
  },
  assignment: {
    preserved: 'Assignment: stays where it is',
    released: 'Assignment: released',
  },
  durableState: {
    retained: 'Stored work: kept',
    responsibility_released:
      'Stored work: kept; responsibility released and who released it recorded',
  },
} as const

/** The four explicit consequences of a command, one line each. */
export function consequenceLines(value: Consequences): string[] {
  return [
    CONSEQUENCE_LINES.step[value.step],
    CONSEQUENCE_LINES.children[value.children],
    CONSEQUENCE_LINES.assignment[value.assignment],
    CONSEQUENCE_LINES.durableState[value.durableState],
  ]
}

const LABELS: Record<CommandKind, string> = {
  pause: 'Pause',
  stop: 'Stop',
  cancel: 'Cancel',
  decline: 'Decline',
  abandon: 'Abandon',
}

export interface CommandOffer {
  command: CommandKind
  target: CommandTarget
  label: string
  /** The command's own consequences, so the person reads them before choosing. */
  consequences: string[]
  /** The boundary the request will name; absent for a command that takes none. */
  boundary?: Boundary
}

/** Boundaries to offer: the owner's own list, without `immediate`, which no owner honours. */
export function offeredBoundaries(
  status: ParticipationStatus | undefined,
): Boundary[] {
  const listed = status?.supportedBoundaries ?? ['after_current_effect']
  return listed.filter((entry) => entry !== 'immediate')
}

/**
 * The commands a control may offer for `target`. A run target offers what its
 * phase leaves open (a held run is not paused again; a stopped run can still be
 * cancelled; a cancelled run is finished) and only at a boundary the owner
 * supports. A step offers decline. An assignment or work item offers abandon,
 * which is the work owner's and which a run command never stands in for.
 */
export function offersFor(
  target: CommandTarget,
  status?: ParticipationStatus,
): CommandOffer[] {
  const boundaries = offeredBoundaries(status)
  const first = boundaries[0]
  const phase: RunPhase = status?.phase ?? 'active'
  const open: CommandKind[] =
    target.kind === 'run'
      ? first === undefined
        ? []
        : phase === 'active'
          ? ['pause', 'stop', 'cancel']
          : phase === 'held'
            ? ['stop', 'cancel']
            : phase === 'stopped'
              ? ['cancel']
              : []
      : target.kind === 'step'
        ? (status?.declinedSteps ?? []).includes(target.id)
          ? []
          : ['decline']
        : ['abandon']
  return open.flatMap((command) => {
    const own = consequencesOf(command, target.kind)
    if (!own) return []
    return [
      {
        command,
        target,
        label: LABELS[command],
        consequences: consequenceLines(own),
        ...(TAKES_BOUNDARY.has(command) && first ? { boundary: first } : {}),
      },
    ]
  })
}

/**
 * The request for an offer. A request for a boundary the owner does not
 * support is not built: the control that would send it has nothing to send.
 */
export function requestFor(
  offer: CommandOffer,
  commandId: string,
  options: { reason?: string; approval?: ApprovalBinding } = {},
): ParticipationCommand | undefined {
  if (offer.boundary === 'immediate') return undefined
  const request: ParticipationCommand = {
    commandId,
    command: offer.command,
    target: offer.target,
    ...(offer.boundary ? { requestedBoundary: offer.boundary } : {}),
    ...(options.reason ? { reason: options.reason } : {}),
    ...(options.approval ? { approval: options.approval } : {}),
  }
  return participationProblem(request) === undefined ? request : undefined
}

// ── What the control shows ──────────────────────────────────────────────────

export interface DeliveryView {
  state: DeliveryStatus
  headline: string
  detail: string
  /** The effect a pending command waits on. */
  waitingOn?: string
  /** The last effect the owner acknowledged. `kept` is true for a completed one: it is not taken back. */
  lastEffect?: { id: string; status: EffectStatus; kept: boolean }
  /** Effects whose outcome is not known; only their owner's reconciliation settles them. */
  uncertain: string[]
  /** The four consequences, once the owner has settled. */
  consequences: string[]
  children: Array<{ runId: string; text: string }>
  budget?: string
  refusal?: string
  /** Ids and receipts for inspection; not part of the headline or detail. */
  details: Array<{ label: string; value: string }>
}

const CHILD_TEXT: Record<ChildState['disposition'], string> = {
  continuing: 'keeps running',
  cancel_propagating: 'takes no new work; its own owner settles what it holds',
  closed: 'closed',
  uncertain_held: 'holds cost whose outcome is not known yet',
}

const REFUSAL_TEXT: Record<string, string> = {
  participation_boundary_unsupported:
    'That boundary is not supported. A step that already started runs to its own receipt.',
  participation_unsupported: 'The owner does not support this command here.',
  participation_command_conflict:
    'That command id was already used for a different command.',
  run_owner_mismatch: 'This adapter is not the run’s recorded owner.',
}

const PENDING_HEADLINE: Record<CommandKind, string> = {
  pause: 'Pause requested',
  stop: 'Stop requested',
  cancel: 'Cancel requested',
  decline: 'Decline requested',
  abandon: 'Abandon requested',
}

const SETTLED_HEADLINE: Partial<Record<DeliveryStatus, string>> = {
  held: 'Held',
  stopped: 'Stopped',
  cancelled: 'Cancelled',
  declined: 'Declined',
  abandoned: 'Responsibility released',
  refused: 'Not done',
}

export interface ProjectionOptions {
  /** A person's name for an effect, when the surface knows one. Ids stay in `details`. */
  label?: (effectId: string) => string | undefined
}

/**
 * What a command looks like to the person: pending while the owner has not
 * reached its boundary (naming the effect it waits on), held or ended once it
 * has, the last effect the owner acknowledged, and what is not known. Nothing
 * here says an effect was undone: the contract has no such state, and the text
 * for a completed effect says it is kept.
 */
export function projectDelivery(
  command: ParticipationCommand,
  options: ProjectionOptions = {},
): DeliveryView {
  const label = (id: string) => options.label?.(id) ?? 'the current step'
  const observed = command.settlement
  const details: Array<{ label: string; value: string }> = [
    { label: 'Command', value: command.commandId },
    { label: 'Target', value: `${command.target.kind} ${command.target.id}` },
  ]
  if (!observed) {
    return {
      state: 'pending',
      headline: PENDING_HEADLINE[command.command],
      detail: 'The owner has not answered yet.',
      uncertain: [],
      consequences: [],
      children: [],
      details,
    }
  }
  const state = observed.delivery
  const last = observed.lastEffect
  const uncertain = [
    ...new Set([
      ...(observed.uncertainEffects ?? []),
      ...(last?.status === 'unknown' ? [last.effectId] : []),
    ]),
  ]
  details.push({ label: 'Acted for', value: observed.actor })
  if (last)
    details.push({
      label: 'Last effect',
      value: `${last.effectId} (${last.status})`,
    })
  for (const id of uncertain)
    details.push({ label: 'Outcome not known', value: id })

  let headline = SETTLED_HEADLINE[state] ?? ''
  let detail = ''
  switch (state) {
    case 'pending':
      headline = PENDING_HEADLINE[command.command]
      detail = observed.inFlightEffect
        ? `Waiting for ${label(observed.inFlightEffect)} to finish. What it does is kept.`
        : 'It takes hold at the next boundary.'
      break
    case 'held':
      detail = !last
        ? 'Held before any step ran.'
        : last.status === 'completed'
          ? `Held after ${label(last.effectId)} completed. That step is kept.`
          : last.status === 'failed'
            ? `Held after ${label(last.effectId)} failed.`
            : `Held after ${label(last.effectId)}, whose outcome is not known yet.`
      break
    case 'stopped':
    case 'cancelled':
      detail = last
        ? `Nothing new runs. ${label(last.effectId)} ${
            last.status === 'completed'
              ? 'completed and is kept'
              : `ended ${last.status}`
          }.`
        : 'Nothing new runs.'
      break
    case 'declined':
      detail = 'That step will not be dispatched.'
      break
    case 'abandoned':
      detail = `Released by ${observed.actor}.`
      break
    case 'refused':
      detail =
        REFUSAL_TEXT[observed.refusal ?? ''] ??
        `The owner refused it (${observed.refusal}).`
      break
  }
  if (observed.inFlightEffect)
    details.push({ label: 'Waiting on', value: observed.inFlightEffect })
  if (observed.refusal)
    details.push({ label: 'Refusal', value: observed.refusal })

  const settled = state !== 'pending' && state !== 'refused'
  const budget = observed.budget
  const uncertainCost =
    budget !== undefined &&
    USAGE_KEYS.some((key) => amount(budget.uncertain, key) > 0)
  return {
    state,
    headline,
    detail,
    ...(observed.inFlightEffect ? { waitingOn: observed.inFlightEffect } : {}),
    ...(last
      ? {
          lastEffect: {
            id: last.effectId,
            status: last.status,
            kept: last.status === 'completed',
          },
        }
      : {}),
    uncertain,
    consequences: settled ? consequenceLines(observed.consequences) : [],
    children: (observed.children ?? []).map((child) => ({
      runId: child.runId,
      text: CHILD_TEXT[child.disposition],
    })),
    ...(budget
      ? {
          budget: uncertainCost
            ? 'Cost that may have been incurred stays reserved until its owner resolves it. It is not refunded.'
            : budget.phase === 'awaiting_children'
              ? 'The run’s budget stays open until its child runs settle.'
              : budget.phase === 'closed'
                ? 'The run’s budget is closed.'
                : 'The run’s budget is open.',
        }
      : {}),
    ...(observed.refusal ? { refusal: observed.refusal } : {}),
    details,
  }
}

export interface StatusView {
  phase: RunPhase
  headline: string
  /** The boundaries to offer, never `immediate`. */
  boundaries: Boundary[]
  /** Command ids the owner has not settled. */
  pending: string[]
  lastEffect?: { id: string; status: EffectStatus; kept: boolean }
  uncertain: string[]
  children: Array<{ runId: string; text: string }>
  commands: DeliveryView[]
}

const PHASE_HEADLINE: Record<RunPhase, string> = {
  active: 'Running',
  held: 'Held',
  stopped: 'Stopped',
  cancelled: 'Cancelled',
}

/** The run between commands: its phase, the last acknowledged effect, uncertainty and child state. */
export function projectStatus(
  status: ParticipationStatus,
  options: ProjectionOptions = {},
): StatusView {
  const last = status.lastEffect
  return {
    phase: status.phase,
    headline: PHASE_HEADLINE[status.phase],
    boundaries: offeredBoundaries(status),
    pending: status.pending ?? [],
    ...(last
      ? {
          lastEffect: {
            id: last.effectId,
            status: last.status,
            kept: last.status === 'completed',
          },
        }
      : {}),
    uncertain: [
      ...new Set([
        ...(status.uncertainEffects ?? []),
        ...(last?.status === 'unknown' ? [last.effectId] : []),
      ]),
    ],
    children: (status.children ?? []).map((child) => ({
      runId: child.runId,
      text: CHILD_TEXT[child.disposition],
    })),
    commands: (status.commands ?? []).map((command) =>
      projectDelivery(command, options),
    ),
  }
}

// ── Authority (COP-03) ──────────────────────────────────────────────────────

export interface ExistingGrant {
  grantId: string
  action: CommandKind
  target: CommandTarget
  scope: string
}

export type Authority =
  /** The command carries no approval: nothing more is needed and nothing is asked. */
  | { kind: 'none' }
  /** An existing grant already covers it. Nothing is asked. */
  | { kind: 'covered'; grantId: string }
  /** More authority is needed, and the prompt can say exactly what for. */
  | {
      kind: 'ask'
      action: CommandKind
      target: CommandTarget
      scope: string
      effect: string
    }
  /** More authority is named without a concrete target, scope or effect: no prompt is shown. */
  | { kind: 'cannot_ask'; missing: string[] }

/**
 * Whether to ask the person for authority, and what to say. An existing grant
 * for the same action, target and scope is reused and nothing is asked. A new
 * ask names the concrete action, target, scope and effect, and only those; a
 * request that cannot name them is not shown as a prompt at all.
 */
export function authorityFor(
  command: Pick<ParticipationCommand, 'command' | 'target' | 'approval'>,
  grants: readonly ExistingGrant[],
): Authority {
  const approval = command.approval
  if (!approval) return { kind: 'none' }
  const covers = (grant: ExistingGrant) =>
    grant.action === approval.action &&
    grant.target.kind === approval.target.kind &&
    grant.target.id === approval.target.id &&
    grant.scope === approval.scope
  const reused =
    grants.find(
      (grant) => grant.grantId === approval.grantId && covers(grant),
    ) ?? grants.find(covers)
  if (reused) return { kind: 'covered', grantId: reused.grantId }
  const missing = [
    ...(approval.action === command.command ? [] : ['action']),
    ...(approval.target.kind === command.target.kind &&
    approval.target.id === command.target.id
      ? []
      : ['target']),
    ...(approval.scope.trim() === '' ? ['scope'] : []),
    ...(approval.effect.trim() === '' ? ['effect'] : []),
  ]
  if (missing.length > 0) return { kind: 'cannot_ask', missing }
  return {
    kind: 'ask',
    action: approval.action,
    target: approval.target,
    scope: approval.scope,
    effect: approval.effect,
  }
}
