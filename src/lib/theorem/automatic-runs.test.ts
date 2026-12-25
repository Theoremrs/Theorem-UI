import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { bootstrap, theorem } from './client'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
import {
  admitAutomaticRun,
  inspectRunWorkflow,
  lintAutomaticContractDraft,
  resolveAutomaticEscalation,
  retryAutomaticRun,
  resumeAutomaticRun,
  stopAutomaticRun,
  takeOverAutomaticRun,
} from './automatic-runs'
import type { AutomaticContractDraft, AutomaticLimitsInput } from './automatic-runs'

const FULL_LIMITS: AutomaticLimitsInput = {
  max_output_tokens: 32_000,
  max_cost_microunits: 2_000_000,
  max_steps: 40,
  max_correction_rounds: 3,
  stall_rounds: 2,
  max_plan_attempts: 2,
  max_verifier_resubmits: 1,
  max_escalations: 2,
  max_auto_resumes: 1,
  max_store_retries: 2,
  cancel_ack_timeout_ms: 5_000,
  escalation_timeout_ms: 300_000,
  retry_ceiling: 2,
  max_turns_per_task: 10,
  max_parallel: 2,
  max_delegations: 4,
  verifier_time_budget_ms: 300_000,
  wrap_up_reserve_ms: 300_000,
  host_heavy_jobs: 1,
}

function validDraft(): AutomaticContractDraft {
  const now = 1_700_000_000_000
  return {
    goal: 'Implement and verify Automatic run controls in Theorem UI',
    criteria: [
      {
        criterion_id: 'SC1',
        criterion_text: 'Truthful progress renders without invented percentages',
        command: 'bun test src/components/chat/automatic-run-card.test.tsx',
        pass_criterion: 'exit 0 and 0 failed tests',
        oracle_class: 'local_process',
      },
    ],
    non_goals: ['Do not introduce an attention inbox or unread badge'],
    preset: 'full_access_isolated',
    baseline_repo: 'Theoremrs/Theorem-UI',
    baseline_commit: '90b21a3b1df6130f4633ac37f112e15cae9573a2',
    deadline_ms: now + 3_600_000,
    now_ms: now,
    on_stall: 'close',
    limits: { ...FULL_LIMITS },
  }
}

describe('lintAutomaticContractDraft', () => {
  test('accepts a complete bounded contract and rejects vague, unbounded, or unchosen-preset drafts', () => {
    expect(lintAutomaticContractDraft(validDraft())).toEqual([])

    const vague = { ...validDraft(), goal: 'fix it' }
    expect(lintAutomaticContractDraft(vague).map((d) => d.code)).toContain(
      'vague_goal',
    )

    const noPreset = { ...validDraft(), preset: undefined }
    expect(lintAutomaticContractDraft(noPreset).map((d) => d.code)).toContain(
      'preset_unselected',
    )

    const askSideEffects = {
      ...validDraft(),
      preset: 'ask_side_effects' as const,
    }
    expect(
      lintAutomaticContractDraft(askSideEffects).map((d) => d.code),
    ).toContain('preset_illegal_for_automatic')

    const bareNone = {
      ...validDraft(),
      non_goals: [],
      non_goals_none_reason: 'none',
    }
    expect(lintAutomaticContractDraft(bareNone).map((d) => d.code)).toContain(
      'non_goals_undeclared',
    )

    const explainedNone = {
      ...validDraft(),
      non_goals: [],
      non_goals_none_reason: 'none: isolated test fixture with zero callers',
    }
    expect(lintAutomaticContractDraft(explainedNone)).toEqual([])

    const missingLimit = {
      ...validDraft(),
      limits: { ...FULL_LIMITS, host_heavy_jobs: undefined },
    }
    expect(
      lintAutomaticContractDraft(missingLimit).map((d) => d.code),
    ).toContain('limit_missing')
  })
})

describe('Automatic workflow native HTTP client', () => {
  const client = theorem() as unknown as {
    fetch: typeof fetch
    session: { bootstrap: () => Promise<{ csrfToken: string }> }
  }
  let originalFetch: typeof fetch
  let originalBootstrap: () => Promise<{ csrfToken: string }>
  const recorded: Array<{
    url: string
    method: string
    headers: Record<string, string>
    body: unknown
  }> = []
  let statusToReturn = 200
  let responseBody: Record<string, unknown> = {}

  beforeEach(async () => {
    recorded.length = 0
    statusToReturn = 200
    responseBody = {
      runId: 'run-auto-1',
      workflowMode: 'automatic',
      automatic: {
        workflow_mode: 'automatic',
        phase: 'admitted',
        phase_detail: { phase: 'admitted' },
        intent_id: 'intent:1',
        intent_revision: 1,
        envelope_id: 'env:1',
        envelope_digest: 'sha256:env',
        round: 0,
        rounds_opened: 0,
        max_correction_rounds: 3,
        stall_count: 0,
        stall_rounds: 2,
        deadline_ms: 1_700_003_600_000,
        reserve_point_ms: 1_700_003_300_000,
        escalations_used: 0,
        max_escalations: 2,
        auto_resumes_used: 0,
        max_auto_resumes: 1,
      },
    }
    originalFetch = client.fetch
    originalBootstrap = client.session.bootstrap
    client.session.bootstrap = async () => ({ csrfToken: 'csrf-test-token' })
    await bootstrap(true)
    client.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const headers = (init?.headers ?? {}) as Record<string, string>
      const body =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      recorded.push({
        url,
        method: init?.method ?? 'GET',
        headers,
        body,
      })
      return new Response(JSON.stringify(responseBody), {
        status: statusToReturn,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch
  })

  afterEach(() => {
    client.fetch = originalFetch
    client.session.bootstrap = originalBootstrap
  })

  test('calls typed native /api/chat/v1/runs/* endpoints with Idempotency-Key and never touches /mcp', async () => {
    const snap = await inspectRunWorkflow('run-auto-1')
    expect(snap.status).toBe('served')
    if (snap.status === 'served') {
      expect(snap.workflowMode).toBe('automatic')
      expect(snap.automatic?.phase).toBe('admitted')
    }

    const admitted = await admitAutomaticRun('run-auto-1', validDraft(), 'intent:1')
    expect(admitted.status).toBe('ok')
    await takeOverAutomaticRun('run-auto-1')
    await resumeAutomaticRun('run-auto-1')
    await resolveAutomaticEscalation('run-auto-1', 'esc:1', 'allow_once')
    await stopAutomaticRun('run-auto-1')
    responseBody = { ...responseBody, childRunId: 'run-auto-2' }
    const retried = await retryAutomaticRun('run-auto-1')
    expect(retried.status).toBe('ok')
    if (retried.status === 'ok') {
      expect(retried.childRunId).toBe('run-auto-2')
    }

    expect(recorded.some((r) => r.url.includes('/mcp'))).toBe(false)
    const paths = recorded.map((r) => new URL(r.url).pathname)
    expect(paths).toEqual([
      '/api/chat/v1/runs/run-auto-1',
      '/api/chat/v1/runs/run-auto-1/automatic/admit',
      '/api/chat/v1/runs/run-auto-1/automatic/take-over',
      '/api/chat/v1/runs/run-auto-1/automatic/resume',
      '/api/chat/v1/runs/run-auto-1/automatic/escalations/esc%3A1',
      '/api/chat/v1/runs/run-auto-1/cancel',
      '/api/chat/v1/runs/run-auto-1/automatic/retry',
    ])
    for (const post of recorded.filter((r) => r.method === 'POST')) {
      expect(post.headers['X-CSRF-Token']).toBe('csrf-test-token')
      expect(typeof post.headers['Idempotency-Key']).toBe('string')
      expect(post.headers['Idempotency-Key']?.length ?? 0).toBeGreaterThan(8)
    }
  })

  test('maps HTTP 404/405 unserved routes honestly to not-served without fabricating state', async () => {
    statusToReturn = 404
    responseBody = { title: 'Not Found', status: 404 }
    const snap = await inspectRunWorkflow('run-missing')
    expect(snap).toEqual({ status: 'not-served', runId: 'run-missing' })

    const mut = await takeOverAutomaticRun('run-missing')
    expect(mut).toEqual({ status: 'not-served' })
  })

  test('normalizes Rust camelCase AutomaticRunView wire payloads across budget, findings, escalation, and finish report', async () => {
    responseBody = {
      runId: 'run-camel-1',
      workflowMode: 'automatic',
      automatic: {
        workflowMode: 'automatic',
        phase: 'escalated',
        contractHash: 'sha256:contract',
        intentId: 'intent:camel:1',
        intentRevision: 2,
        envelopeId: 'env:camel:1',
        envelopeDigest: 'sha256:envcamel',
        envelopePreset: 'full_access_isolated',
        round: 2,
        roundsOpened: 2,
        maxCorrectionRounds: 4,
        roundsRemaining: 2,
        stallCount: 1,
        stallRounds: 2,
        onStall: 'escalate',
        deadlineMs: 1_700_003_600_000,
        reservePointMs: 1_700_003_300_000,
        escalationsUsed: 1,
        maxEscalations: 3,
        escalationsRemaining: 2,
        autoResumesUsed: 0,
        maxAutoResumes: 1,
        autoResumesRemaining: 1,
        bestRound: 1,
        bestWorkspaceRevision: '90b21a3b1df6130f4633ac37f112e15cae9573a2',
        terminalOutcome: 'closed_incomplete:stalled',
        obligations: { discharged: 2, total: 3 },
        openFindingsBySeverity: { blocker: 0, major: 1, minor: 2, nit: 0 },
        budgetRemaining: {
          maxOutputTokens: 32_000,
          outputTokensUsed: 12_000,
          outputTokensRemaining: 20_000,
          maxCostMicrounits: 2_000_000,
          paidCostMicrounits: 500_000,
          costMicrounitsRemaining: 1_500_000,
          maxSteps: 40,
          stepsUsed: 10,
          stepsRemaining: 30,
        },
        lastReceipt: {
          kind: 'round',
          round: 2,
          actor: 'verifier:1',
          timestampMs: 1_700_001_000_000,
          hash: 'rcpt:round:2',
        },
        activeEscalation: {
          requestId: 'esc:camel:1',
          proposedAction: 'Authorize destructive git clean',
          trigger: 'destructive_action',
          evidence: 'git clean -fd',
          onAllow: 'Resume executing',
          onDeny: 'Enter wrap-up',
          expiresAtMs: 1_700_003_300_000,
          destructive: true,
        },
        finishReport: {
          statusLight: 'yellow',
          selfVerified: false,
          unverified: false,
          reasons: ['closed_incomplete:Stalled'],
          workspaceBranch: 'auto/run-camel-1',
          finalCommit: '90b21a3b1df6130f4633ac37f112e15cae9573a2',
          handoffLocation: '/worktrees/automatic/run-camel-1',
          sourceImplemented: ['S10 controls'],
          locallyTested: ['bun test automatic-runs'],
          integrated: [],
          deployed: [],
          boundHits: ['stall_rounds'],
          guesses: ['assumed default port'],
        },
      },
    }

    const snap = await inspectRunWorkflow('run-camel-1')
    expect(snap.status).toBe('served')
    if (snap.status === 'served') {
      const auto = snap.automatic
      expect(auto?.intent_id).toBe('intent:camel:1')
      expect(auto?.intent_revision).toBe(2)
      expect(auto?.envelope_preset).toBe('full_access_isolated')
      expect(auto?.max_correction_rounds).toBe(4)
      expect(auto?.budget_remaining?.output_tokens_remaining).toBe(20_000)
      expect(auto?.budget_remaining?.cost_microunits_remaining).toBe(1_500_000)
      expect(auto?.open_findings_by_severity?.major).toBe(1)
      expect(auto?.last_receipt?.receipt_id).toBe('rcpt:round:2')
      expect(auto?.active_escalation).toEqual({
        request_id: 'esc:camel:1',
        cause: 'destructive_action',
        summary: 'Authorize destructive git clean',
        command: 'git clean -fd',
        proposal_digest: undefined,
        risk: 'high',
        expires_at_ms: 1_700_003_300_000,
      })
      expect(auto?.finish_report).toEqual({
        light: 'yellow',
        self_verified: false,
        unverified: false,
        reasons: ['closed_incomplete:Stalled'],
        final_commit: '90b21a3b1df6130f4633ac37f112e15cae9573a2',
        source_implemented: ['S10 controls'],
        locally_tested: ['bun test automatic-runs'],
        integrated: [],
        deployed: [],
        bounds_hit: ['stall_rounds'],
        guesses: ['assumed default port'],
      })
    }
  })
})
