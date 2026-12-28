// SOURCING: @tanstack/react-query over lib/theorem/passthrough (theoremJson, isNotServed) and lib/theorem/client (mutate with X-CSRF-Token and Idempotency-Key), zustand for the admission dialog opener; mirrors theorem-harness-core AutomaticRunView and admit_automatic / lint_contract (SPEC-THEOREM-AUTOMATIC-INTERACTIVE-WORKFLOW-1.0 §5, §8, §9, §10, S10)
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { mutate } from './client'
import { isNotServed, theoremJson } from './passthrough'

export type WorkflowMode = 'interactive' | 'automatic'
export type EnvelopePreset = 'advisory' | 'ask_side_effects' | 'full_access_isolated'
export type OracleClass =
  | 'in_memory'
  | 'contract'
  | 'policy_property'
  | 'local_process'
  | 'network_client'
  | 'integration'
  | 'db_backed'
  | 'substrate'

export type AutomaticObligationSummary = {
  discharged: number
  total: number
}

export type AutomaticFindingsBySeverity = {
  blocker: number
  major: number
  minor: number
  nit: number
}

export type AutomaticBudgetRemaining = {
  max_output_tokens?: number
  output_tokens_used?: number
  output_tokens_remaining?: number
  max_cost_microunits?: number
  paid_cost_microunits?: number
  cost_microunits_remaining?: number
  max_steps?: number
  steps_used?: number
  steps_remaining?: number
}

export type AutomaticLastReceipt = {
  receipt_id: string
  kind: string
  round: number
  actor: string
  timestamp_ms: number
  summary?: string
}

export type AutomaticActiveEscalation = {
  request_id: string
  cause: string
  summary: string
  command?: string
  proposal_digest?: string
  risk?: 'default' | 'high'
  expires_at_ms?: number
}

export type AutomaticFinishSummary = {
  light: 'green' | 'yellow' | 'red'
  self_verified: boolean
  unverified: boolean
  reasons: string[]
  final_commit?: string
  source_implemented: string[]
  locally_tested: string[]
  integrated: string[]
  deployed: string[]
  bounds_hit: string[]
  guesses: string[]
}

export type AutomaticRunView = {
  workflow_mode: WorkflowMode
  phase: string
  phase_detail: Record<string, unknown>
  intent_id: string
  intent_revision: number
  envelope_id: string
  envelope_digest: string
  envelope_preset?: string
  round: number
  rounds_opened: number
  max_correction_rounds: number
  stall_count: number
  stall_rounds: number
  deadline_ms: number
  reserve_point_ms: number
  escalations_used: number
  max_escalations: number
  auto_resumes_used: number
  max_auto_resumes: number
  best_round?: number
  best_workspace_revision?: string
  terminal_outcome?: Record<string, unknown>
  obligations?: AutomaticObligationSummary
  open_findings_by_severity?: AutomaticFindingsBySeverity
  budget_remaining?: AutomaticBudgetRemaining
  last_receipt?: AutomaticLastReceipt
  active_escalation?: AutomaticActiveEscalation
  finish_report?: AutomaticFinishSummary
}

export type AutomaticLimitsInput = {
  max_output_tokens: number
  max_cost_microunits: number
  max_steps: number
  max_correction_rounds: number
  stall_rounds: number
  max_plan_attempts: number
  max_verifier_resubmits: number
  max_escalations: number
  max_auto_resumes: number
  max_store_retries: number
  cancel_ack_timeout_ms: number
  escalation_timeout_ms: number
  retry_ceiling: number
  max_turns_per_task: number
  max_parallel: number
  max_delegations: number
  verifier_time_budget_ms: number
  wrap_up_reserve_ms: number
  host_heavy_jobs: number
}

export type CriterionCheckDraft = {
  criterion_id: string
  criterion_text: string
  command: string
  pass_criterion: string
  oracle_class: OracleClass
}

export type AutomaticContractDraft = {
  goal: string
  criteria: CriterionCheckDraft[]
  non_goals: string[]
  non_goals_none_reason?: string
  /** Intentionally undefined until the person selects a preset (AIW-P02). */
  preset?: EnvelopePreset
  baseline_repo: string
  baseline_commit: string
  deadline_ms: number
  now_ms?: number
  on_stall: 'close' | 'escalate'
  limits: Partial<AutomaticLimitsInput>
}

export type ContractLintDefect = {
  code: string
  field: string
  message: string
}

const VAGUE_GOALS = new Set([
  'fix it',
  'make it better',
  'clean up',
  'cleanup',
  'do your best',
  'improve',
  'improve it',
  'handle it',
  'take care of it',
  'polish',
  'refactor',
  'tbd',
  'todo',
])

const COMMIT_HEX_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/

const BARE_NONE_RE = /^(none|n\/a|na|nil)[\s:;\-.]*$/i

const LIMIT_FIELDS: ReadonlyArray<keyof AutomaticLimitsInput> = [
  'max_output_tokens',
  'max_cost_microunits',
  'max_steps',
  'max_correction_rounds',
  'stall_rounds',
  'max_plan_attempts',
  'max_verifier_resubmits',
  'max_escalations',
  'max_auto_resumes',
  'max_store_retries',
  'cancel_ack_timeout_ms',
  'escalation_timeout_ms',
  'retry_ceiling',
  'max_turns_per_task',
  'max_parallel',
  'max_delegations',
  'verifier_time_budget_ms',
  'wrap_up_reserve_ms',
  'host_heavy_jobs',
]

function hasMeasurablePassCriterion(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (/\d/.test(trimmed)) return true
  const lower = trimmed.toLowerCase()
  return (
    lower.includes('exit 0') ||
    lower.includes('zero ') ||
    lower.includes('all ') ||
    lower.includes('==') ||
    lower.includes('<=') ||
    lower.includes('>=') ||
    lower.includes('passes') ||
    lower.includes('passed')
  )
}

/**
 * Live admission lint mirroring `theorem_harness_core::automatic_run::lint_contract`
 * and `admit_automatic` (AIW-C02, AIW-P02, AIW-R01, AIW-U06).
 */
export function lintAutomaticContractDraft(
  draft: AutomaticContractDraft,
): ContractLintDefect[] {
  const defects: ContractLintDefect[] = []
  const now = draft.now_ms ?? Date.now()
  const goal = draft.goal.trim()
  const normalizedGoal = goal
    .toLowerCase()
    .replace(/[.!?]+$/g, '')
    .trim()

  if (!goal) {
    defects.push({
      code: 'empty_goal',
      field: 'goal',
      message: 'State a concrete goal before running automatically.',
    })
  } else if (goal.split(/\s+/).length < 3 || VAGUE_GOALS.has(normalizedGoal)) {
    defects.push({
      code: 'vague_goal',
      field: 'goal',
      message: 'Goal is too vague for unattended execution; name the concrete outcome.',
    })
  }

  if (draft.criteria.length === 0) {
    defects.push({
      code: 'empty_criteria',
      field: 'criteria',
      message: 'Declare at least one measurable success criterion and check.',
    })
  }

  draft.criteria.forEach((criterion, index) => {
    if (!criterion.criterion_text.trim()) {
      defects.push({
        code: 'empty_criterion_text',
        field: `criteria[${index}].criterion_text`,
        message: `Criterion ${index + 1} needs a concrete acceptance statement.`,
      })
    }
    if (!criterion.command.trim()) {
      defects.push({
        code: 'check_missing_command',
        field: `criteria[${index}].command`,
        message: `Criterion ${index + 1} must name an executable check command.`,
      })
    }
    if (!hasMeasurablePassCriterion(criterion.pass_criterion)) {
      defects.push({
        code: 'check_missing_pass_criterion',
        field: `criteria[${index}].pass_criterion`,
        message: `Criterion ${index + 1} needs a visible pass/fail count or threshold.`,
      })
    }
  })

  const nonGoals = draft.non_goals.map((g) => g.trim()).filter(Boolean)
  const noneReason = draft.non_goals_none_reason?.trim() ?? ''
  if (nonGoals.length === 0) {
    if (!noneReason || BARE_NONE_RE.test(noneReason) || noneReason.length < 8) {
      defects.push({
        code: 'non_goals_undeclared',
        field: 'non_goals',
        message:
          'Declare at least one non-goal, or give an explicit rationale why none apply.',
      })
    }
  }

  if (!draft.preset) {
    defects.push({
      code: 'preset_unselected',
      field: 'preset',
      message: 'Select a permission envelope preset explicitly; none is assumed.',
    })
  } else if (draft.preset === 'ask_side_effects') {
    defects.push({
      code: 'preset_illegal_for_automatic',
      field: 'preset',
      message:
        'ask_side_effects cannot run unattended because every side effect would escalate.',
    })
  }

  if (!draft.baseline_repo.trim()) {
    defects.push({
      code: 'baseline_repo_missing',
      field: 'baseline_repo',
      message: 'Name the baseline repository.',
    })
  }
  if (!COMMIT_HEX_RE.test(draft.baseline_commit.trim())) {
    defects.push({
      code: 'baseline_commit_invalid',
      field: 'baseline_commit',
      message: 'Bind a lowercase 40-character (or 64-character) git commit SHA.',
    })
  }

  if (!Number.isFinite(draft.deadline_ms) || draft.deadline_ms <= now) {
    defects.push({
      code: 'deadline_not_in_future',
      field: 'deadline_ms',
      message: 'Deadline must be in the future.',
    })
  } else {
    const reserve = draft.limits.wrap_up_reserve_ms ?? 0
    if (draft.deadline_ms - reserve <= now) {
      defects.push({
        code: 'reserve_point_not_in_future',
        field: 'limits.wrap_up_reserve_ms',
        message: 'Wrap-up reserve leaves no execution time before the deadline.',
      })
    }
  }

  for (const field of LIMIT_FIELDS) {
    const val = draft.limits[field]
    if (val === undefined || !Number.isFinite(val)) {
      defects.push({
        code: 'limit_missing',
        field: `limits.${field}`,
        message: `Explicit bound required for ${field}.`,
      })
    } else if (val <= 0) {
      defects.push({
        code: 'limit_must_be_positive',
        field: `limits.${field}`,
        message: `${field} must be greater than zero.`,
      })
    }
  }

  return defects
}

export const TERMINAL_AUTOMATIC_PHASES: ReadonlySet<string> = new Set([
  'accepted',
  'closed_incomplete',
  'cancelled',
  'failed',
])

export function isTerminalAutomaticPhase(phase: string | undefined): boolean {
  return phase !== undefined && TERMINAL_AUTOMATIC_PHASES.has(phase)
}

const BASE = '/api/chat/v1/runs'

export type RunWorkflowSnapshot =
  | {
      status: 'served'
      runId: string
      runStatus?: string
      terminal?: boolean
      workflowMode: WorkflowMode
      automatic?: AutomaticRunView
    }
  | {
      status: 'not-served'
      runId: string
    }

export type AutomaticMutationResult<T = AutomaticRunView> =
  | { status: 'ok'; runId: string; workflowMode: WorkflowMode; automatic?: T; childRunId?: string }
  | { status: 'not-served' }

const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)

const asStr = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : undefined

const asNum = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined

const asBool = (v: unknown): boolean | undefined =>
  typeof v === 'boolean' ? v : undefined

const asStrArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string') : []

function normalizeBudgetRemaining(raw: unknown): AutomaticBudgetRemaining | undefined {
  if (!isObj(raw)) return undefined
  return {
    max_output_tokens: asNum(raw.max_output_tokens ?? raw.maxOutputTokens),
    output_tokens_used: asNum(raw.output_tokens_used ?? raw.outputTokensUsed),
    output_tokens_remaining: asNum(
      raw.output_tokens_remaining ?? raw.outputTokensRemaining,
    ),
    max_cost_microunits: asNum(raw.max_cost_microunits ?? raw.maxCostMicrounits),
    paid_cost_microunits: asNum(raw.paid_cost_microunits ?? raw.paidCostMicrounits),
    cost_microunits_remaining: asNum(
      raw.cost_microunits_remaining ?? raw.costMicrounitsRemaining,
    ),
    max_steps: asNum(raw.max_steps ?? raw.maxSteps),
    steps_used: asNum(raw.steps_used ?? raw.stepsUsed),
    steps_remaining: asNum(raw.steps_remaining ?? raw.stepsRemaining),
  }
}

function normalizeLastReceipt(raw: unknown): AutomaticLastReceipt | undefined {
  if (!isObj(raw)) return undefined
  const kind = asStr(raw.kind)
  if (!kind) return undefined
  return {
    receipt_id:
      asStr(raw.receipt_id ?? raw.receiptId ?? raw.hash) ?? `${kind}:${asNum(raw.round) ?? 0}`,
    kind,
    round: asNum(raw.round) ?? 0,
    actor: asStr(raw.actor) ?? 'driver',
    timestamp_ms: asNum(raw.timestamp_ms ?? raw.timestampMs) ?? 0,
    summary: asStr(raw.summary),
  }
}

function normalizeActiveEscalation(
  raw: unknown,
): AutomaticActiveEscalation | undefined {
  if (!isObj(raw)) return undefined
  const requestId = asStr(raw.request_id ?? raw.requestId)
  if (!requestId) return undefined
  const risk: 'default' | 'high' =
    raw.risk === 'high' || raw.destructive === true ? 'high' : 'default'
  return {
    request_id: requestId,
    cause: asStr(raw.cause ?? raw.trigger) ?? 'escalation_required',
    summary:
      asStr(raw.summary ?? raw.proposedAction ?? raw.proposed_action) ??
      'Automatic run paused on an out-of-envelope or ambiguous decision',
    command: asStr(raw.command ?? raw.evidence),
    proposal_digest: asStr(raw.proposal_digest ?? raw.proposalDigest),
    risk,
    expires_at_ms: asNum(raw.expires_at_ms ?? raw.expiresAtMs),
  }
}

function normalizeFinishReport(raw: unknown): AutomaticFinishSummary | undefined {
  if (!isObj(raw)) return undefined
  const lightRaw = asStr(raw.light ?? raw.status_light ?? raw.statusLight)
  const light: AutomaticFinishSummary['light'] =
    lightRaw === 'green' || lightRaw === 'yellow' || lightRaw === 'red'
      ? lightRaw
      : 'yellow'
  return {
    light,
    self_verified: asBool(raw.self_verified ?? raw.selfVerified) ?? false,
    unverified: asBool(raw.unverified) ?? false,
    reasons: asStrArr(raw.reasons),
    final_commit: asStr(raw.final_commit ?? raw.finalCommit),
    source_implemented: asStrArr(raw.source_implemented ?? raw.sourceImplemented),
    locally_tested: asStrArr(raw.locally_tested ?? raw.locallyTested),
    integrated: asStrArr(raw.integrated),
    deployed: asStrArr(raw.deployed),
    bounds_hit: asStrArr(raw.bounds_hit ?? raw.bound_hits ?? raw.boundHits),
    guesses: asStrArr(raw.guesses),
  }
}

export function readAutomaticRunView(raw: unknown): AutomaticRunView | undefined {
  if (!isObj(raw)) return undefined
  const phase = asStr(raw.phase)
  const intentId = asStr(raw.intent_id ?? raw.intentId)
  if (!phase || !intentId) {
    return undefined
  }
  const workflowRaw = asStr(raw.workflow_mode ?? raw.workflowMode)
  const workflowMode: WorkflowMode =
    workflowRaw === 'interactive' ? 'interactive' : 'automatic'

  const obligationsRaw = raw.obligations
  const obligations: AutomaticObligationSummary | undefined = isObj(obligationsRaw)
    ? {
        discharged: asNum(obligationsRaw.discharged) ?? 0,
        total: asNum(obligationsRaw.total) ?? 0,
      }
    : undefined

  const findingsRaw = raw.open_findings_by_severity ?? raw.openFindingsBySeverity
  const openFindings: AutomaticFindingsBySeverity | undefined = isObj(findingsRaw)
    ? {
        blocker: asNum(findingsRaw.blocker) ?? 0,
        major: asNum(findingsRaw.major) ?? 0,
        minor: asNum(findingsRaw.minor) ?? 0,
        nit: asNum(findingsRaw.nit) ?? 0,
      }
    : undefined

  const terminalRaw = raw.terminal_outcome ?? raw.terminalOutcome
  const terminalOutcome: Record<string, unknown> | undefined = isObj(terminalRaw)
    ? terminalRaw
    : typeof terminalRaw === 'string'
      ? { outcome: terminalRaw }
      : undefined

  const phaseDetail = isObj(raw.phase_detail ?? raw.phaseDetail)
    ? ((raw.phase_detail ?? raw.phaseDetail) as Record<string, unknown>)
    : { phase }

  return {
    workflow_mode: workflowMode,
    phase,
    phase_detail: phaseDetail,
    intent_id: intentId,
    intent_revision: asNum(raw.intent_revision ?? raw.intentRevision) ?? 1,
    envelope_id: asStr(raw.envelope_id ?? raw.envelopeId) ?? '',
    envelope_digest: asStr(raw.envelope_digest ?? raw.envelopeDigest) ?? '',
    envelope_preset: asStr(raw.envelope_preset ?? raw.envelopePreset),
    round: asNum(raw.round) ?? 0,
    rounds_opened: asNum(raw.rounds_opened ?? raw.roundsOpened) ?? 0,
    max_correction_rounds:
      asNum(raw.max_correction_rounds ?? raw.maxCorrectionRounds) ?? 0,
    stall_count: asNum(raw.stall_count ?? raw.stallCount) ?? 0,
    stall_rounds: asNum(raw.stall_rounds ?? raw.stallRounds) ?? 0,
    deadline_ms: asNum(raw.deadline_ms ?? raw.deadlineMs) ?? 0,
    reserve_point_ms: asNum(raw.reserve_point_ms ?? raw.reservePointMs) ?? 0,
    escalations_used: asNum(raw.escalations_used ?? raw.escalationsUsed) ?? 0,
    max_escalations: asNum(raw.max_escalations ?? raw.maxEscalations) ?? 0,
    auto_resumes_used: asNum(raw.auto_resumes_used ?? raw.autoResumesUsed) ?? 0,
    max_auto_resumes: asNum(raw.max_auto_resumes ?? raw.maxAutoResumes) ?? 0,
    best_round: asNum(raw.best_round ?? raw.bestRound),
    best_workspace_revision: asStr(
      raw.best_workspace_revision ?? raw.bestWorkspaceRevision,
    ),
    terminal_outcome: terminalOutcome,
    obligations,
    open_findings_by_severity: openFindings,
    budget_remaining: normalizeBudgetRemaining(
      raw.budget_remaining ?? raw.budgetRemaining,
    ),
    last_receipt: normalizeLastReceipt(raw.last_receipt ?? raw.lastReceipt),
    active_escalation: normalizeActiveEscalation(
      raw.active_escalation ?? raw.activeEscalation,
    ),
    finish_report: normalizeFinishReport(raw.finish_report ?? raw.finishReport),
  }
}

export async function inspectRunWorkflow(
  runId: string,
  signal?: AbortSignal,
): Promise<RunWorkflowSnapshot> {
  try {
    const body = await theoremJson<Record<string, unknown>>(
      `${BASE}/${encodeURIComponent(runId)}?limit=1`,
      signal ? { headers: {} } : {},
    )
    const mode: WorkflowMode =
      body.workflowMode === 'automatic' ? 'automatic' : 'interactive'
    return {
      status: 'served',
      runId,
      runStatus: typeof body.status === 'string' ? body.status : undefined,
      terminal: typeof body.terminal === 'boolean' ? body.terminal : undefined,
      workflowMode: mode,
      automatic: readAutomaticRunView(body.automatic),
    }
  } catch (error) {
    if (isNotServed(error)) return { status: 'not-served', runId }
    throw error
  }
}

async function runAutomaticMutation(
  path: string,
  payload: Record<string, unknown>,
): Promise<AutomaticMutationResult> {
  try {
    const response = await mutate((headers) =>
      theoremJson<Record<string, unknown>>(path, {
        method: 'POST',
        headers,
        body: payload,
      }),
    )
    const workflowMode: WorkflowMode =
      response?.workflowMode === 'automatic' ? 'automatic' : 'interactive'
    return {
      status: 'ok',
      runId: typeof response?.runId === 'string' ? response.runId : '',
      workflowMode,
      automatic: readAutomaticRunView(response?.automatic),
      childRunId:
        typeof response?.childRunId === 'string' ? response.childRunId : undefined,
    }
  } catch (error) {
    if (isNotServed(error)) return { status: 'not-served' }
    throw error
  }
}

export function admitAutomaticRun(
  runId: string,
  draft: AutomaticContractDraft,
  intentId?: string,
): Promise<AutomaticMutationResult> {
  return runAutomaticMutation(
    `${BASE}/${encodeURIComponent(runId)}/automatic/admit`,
    {
      intentId,
      goal: draft.goal.trim(),
      criteria: draft.criteria,
      nonGoals: draft.non_goals.map((g) => g.trim()).filter(Boolean),
      nonGoalsNoneReason: draft.non_goals_none_reason?.trim() || undefined,
      preset: draft.preset,
      baselineRepo: draft.baseline_repo.trim(),
      baselineCommit: draft.baseline_commit.trim(),
      deadlineMs: draft.deadline_ms,
      onStall: draft.on_stall,
      limits: draft.limits,
    },
  )
}

export function takeOverAutomaticRun(
  runId: string,
): Promise<AutomaticMutationResult> {
  return runAutomaticMutation(
    `${BASE}/${encodeURIComponent(runId)}/automatic/take-over`,
    {},
  )
}

export function resumeAutomaticRun(
  runId: string,
): Promise<AutomaticMutationResult> {
  return runAutomaticMutation(
    `${BASE}/${encodeURIComponent(runId)}/automatic/resume`,
    {},
  )
}

export function steerAutomaticRun(
  runId: string,
  instruction: string,
): Promise<AutomaticMutationResult> {
  return runAutomaticMutation(
    `${BASE}/${encodeURIComponent(runId)}/automatic/steer`,
    { instruction },
  )
}

export type EscalationDecisionChoice = 'allow_once' | 'deny' | 'cancel'

export function resolveAutomaticEscalation(
  runId: string,
  requestId: string,
  decision: EscalationDecisionChoice,
): Promise<AutomaticMutationResult> {
  return runAutomaticMutation(
    `${BASE}/${encodeURIComponent(runId)}/automatic/escalations/${encodeURIComponent(requestId)}`,
    { decision },
  )
}

export function stopAutomaticRun(
  runId: string,
  reason = 'Stopped from Theorem UI',
): Promise<AutomaticMutationResult> {
  return runAutomaticMutation(
    `${BASE}/${encodeURIComponent(runId)}/cancel`,
    { reason, scope: 'automatic_tree' },
  )
}

export function retryAutomaticRun(
  runId: string,
): Promise<AutomaticMutationResult> {
  return runAutomaticMutation(
    `${BASE}/${encodeURIComponent(runId)}/automatic/retry`,
    { parentRunId: runId },
  )
}

export const runWorkflowKey = (runId: string) =>
  ['theorem', 'automatic-run', runId] as const

/**
 * Observes a run's durable WorkflowMode and AutomaticRunView.
 * Unmounting / detaching only unsubscribes the query observer and NEVER stops
 * or pauses the run (AIW-S07, AIW-U05).
 */
export function useRunWorkflow(
  runId: string | undefined,
  seed?: AutomaticRunView,
) {
  return useQuery({
    queryKey: runWorkflowKey(runId ?? ''),
    enabled: Boolean(runId),
    initialData:
      runId && seed
        ? ({
            status: 'served',
            runId,
            workflowMode: seed.workflow_mode,
            automatic: seed,
          } satisfies RunWorkflowSnapshot)
        : undefined,
    queryFn: ({ signal }) => inspectRunWorkflow(runId!, signal),
    retry: (failures, error) => !isNotServed(error) && failures < 1,
    refetchInterval: (query) => {
      const data = query.state.data
      if (!data || data.status === 'not-served') return false
      if (!data.automatic) return false
      if (isTerminalAutomaticPhase(data.automatic.phase)) return false
      return 2_000
    },
  })
}

export function useAutomaticRunControls(runId: string) {
  const client = useQueryClient()
  const invalidate = () =>
    client.invalidateQueries({ queryKey: runWorkflowKey(runId) })

  const takeOver = useMutation({
    mutationFn: () => takeOverAutomaticRun(runId),
    onSuccess: invalidate,
  })
  const resume = useMutation({
    mutationFn: () => resumeAutomaticRun(runId),
    onSuccess: invalidate,
  })
  const stop = useMutation({
    mutationFn: (reason?: string) => stopAutomaticRun(runId, reason),
    onSuccess: invalidate,
  })
  const retry = useMutation({
    mutationFn: () => retryAutomaticRun(runId),
    onSuccess: invalidate,
  })
  const resolveEscalation = useMutation({
    mutationFn: ({
      requestId,
      decision,
    }: {
      requestId: string
      decision: EscalationDecisionChoice
    }) => resolveAutomaticEscalation(runId, requestId, decision),
    onSuccess: invalidate,
  })

  return { takeOver, resume, stop, retry, resolveEscalation }
}

export type AutomaticContractSeed = {
  runId?: string
  intentId?: string
  goal?: string
  criteria?: string[]
  nonGoals?: string[]
}

type AutomaticDialogStore = {
  open: boolean
  seed?: AutomaticContractSeed
  openDialog: (seed?: AutomaticContractSeed) => void
  closeDialog: () => void
}

export const useAutomaticContractDialog = create<AutomaticDialogStore>()(
  (set) => ({
    open: false,
    seed: undefined,
    openDialog: (seed) => set({ open: true, seed }),
    closeDialog: () => set({ open: false }),
  }),
)
