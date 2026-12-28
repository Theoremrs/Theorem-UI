import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { theorem } from '@/lib/theorem/client'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
import {
  useAutomaticContractDialog,
} from '@/lib/theorem/automatic-runs'
import type { AutomaticRunView } from '@/lib/theorem/automatic-runs'
import { AutomaticContractDialog } from './automatic-contract-dialog'
import { AutomaticRunCard } from './automatic-run-card'

const client = theorem() as unknown as {
  fetch: typeof fetch
  session: { bootstrap: () => Promise<{ csrfToken: string }> }
}
let originalFetch: typeof fetch
let originalBootstrap: () => Promise<{ csrfToken: string }>
const requests: Array<{ pathname: string; method: string; body: unknown }> = []
let serverStatus = 200
let serverAutomatic: AutomaticRunView | undefined
let serverMode: 'interactive' | 'automatic' = 'automatic'

function baseView(overrides: Partial<AutomaticRunView> = {}): AutomaticRunView {
  return {
    workflow_mode: 'automatic',
    phase: 'executing',
    phase_detail: { phase: 'executing', round: 2 },
    intent_id: 'intent:aiw-1',
    intent_revision: 1,
    envelope_id: 'env:1',
    envelope_digest: 'sha256:env',
    envelope_preset: 'full_access_isolated',
    round: 2,
    rounds_opened: 2,
    max_correction_rounds: 4,
    stall_count: 1,
    stall_rounds: 2,
    deadline_ms: 1_700_003_600_000,
    reserve_point_ms: 1_700_003_300_000,
    escalations_used: 0,
    max_escalations: 2,
    auto_resumes_used: 0,
    max_auto_resumes: 1,
    ...overrides,
  }
}

beforeEach(() => {
  requests.length = 0
  serverStatus = 200
  serverMode = 'automatic'
  serverAutomatic = baseView()
  useAutomaticContractDialog.setState({ open: false, seed: undefined })
  originalFetch = client.fetch
  originalBootstrap = client.session.bootstrap
  client.session.bootstrap = async () => ({ csrfToken: 'csrf-ui-test' })
  client.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const body =
      typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    requests.push({ pathname: decodeURIComponent(url.pathname), method, body })
    if (serverStatus !== 200) {
      return new Response(JSON.stringify({ status: serverStatus }), {
        status: serverStatus,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(
      JSON.stringify({
        runId: 'run:ui-1',
        workflowMode: serverMode,
        automatic: serverAutomatic,
        childRunId: url.pathname.endsWith('/retry') ? 'run:ui-2' : undefined,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch
})

afterEach(async () => {
  client.fetch = originalFetch
  client.session.bootstrap = originalBootstrap
  await cleanup()
})

function mountWithQuery(node: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchInterval: false } },
  })
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>)
}

test('AIW-U03: shows truthful progress with dashes for unmeasured values and zero invented percentages', async () => {
  const unmeasured = baseView({
    obligations: undefined,
    open_findings_by_severity: undefined,
    budget_remaining: undefined,
    last_receipt: undefined,
  })
  serverAutomatic = unmeasured
  const { container } = await mountWithQuery(
    <AutomaticRunCard runId="run:ui-1" seed={unmeasured} />,
  )

  expect(container.querySelector('[data-field="phase"]')?.textContent).toBe(
    'Executing',
  )
  expect(container.querySelector('[data-field="round"]')?.textContent).toBe(
    '2 / 4',
  )
  expect(
    container.querySelector('[data-field="obligations"]')?.textContent,
  ).toBe('—')
  expect(container.querySelector('[data-field="findings"]')?.textContent).toBe(
    '—',
  )
  expect(
    container.querySelector('[data-field="remaining-limits"]')?.textContent,
  ).toContain('— tokens')
  expect(
    container.querySelector('[data-field="last-receipt"]')?.textContent,
  ).toBe('—')
  expect(container.textContent).not.toContain('%')
  expect(container.querySelector('progress')).toBeNull()

  await cleanup()

  const measured = baseView({
    obligations: { discharged: 3, total: 5 },
    open_findings_by_severity: { blocker: 0, major: 1, minor: 2, nit: 0 },
    budget_remaining: {
      output_tokens_remaining: 18_500,
      cost_microunits_remaining: 1_250_000,
      steps_remaining: 22,
    },
    last_receipt: {
      receipt_id: 'rcpt:1',
      kind: 'verification',
      round: 2,
      actor: 'verifier:independent',
      timestamp_ms: 1_700_000_050_000,
      summary: 'cargo test passed',
    },
  })
  serverAutomatic = measured
  const second = await mountWithQuery(
    <AutomaticRunCard runId="run:ui-1" seed={measured} />,
  )
  expect(
    second.container.querySelector('[data-field="obligations"]')?.textContent,
  ).toBe('3 / 5')
  expect(
    second.container.querySelector('[data-field="findings"]')?.textContent,
  ).toBe('0 blocker · 1 major · 2 minor · 0 nit')
  expect(
    second.container.querySelector('[data-field="remaining-limits"]')
      ?.textContent,
  ).toContain('$1.25')
  expect(
    second.container.querySelector('[data-field="last-receipt"]')?.textContent,
  ).toContain('verification (round 2) — cargo test passed')
  expect(second.container.textContent).not.toContain('%')
})

test('AIW-S02 & AIW-U04: renders escalation once inline via ApprovalCard without Always allow or inbox badges', async () => {
  const escalated = baseView({
    phase: 'escalated',
    phase_detail: {
      phase: 'escalated',
      request_id: 'esc:run:ui-1:r2',
      return_to: { phase: 'executing', round: 2 },
    },
    active_escalation: {
      request_id: 'esc:run:ui-1:r2',
      cause: 'out_of_envelope',
      summary: 'Approve git push to origin/feat-branch',
      command: 'git push origin feat-branch',
      proposal_digest: 'sha256:prop-1',
      risk: 'high',
    },
  })
  serverAutomatic = escalated
  const { container } = await mountWithQuery(
    <AutomaticRunCard runId="run:ui-1" seed={escalated} />,
  )

  const cards = container.querySelectorAll('[data-slot="approval-card"]')
  expect(cards.length).toBe(1)
  expect(
    container.querySelector('[data-slot="approval-card-always-allow"]'),
  ).toBeNull()
  expect(container.querySelector('[data-badge]')).toBeNull()

  const allowBtn = container.querySelector<HTMLButtonElement>(
    '[data-slot="approval-card-allow-once"]',
  )
  expect(allowBtn).not.toBeNull()
  await act(async () => {
    allowBtn!.click()
  })
  await waitFor(() =>
    requests.some((r) =>
      r.pathname.includes('/automatic/escalations/esc:run:ui-1:r2'),
    ),
  )
})

test('AIW-S05, AIW-S07 & AIW-U05: Stop shows Stop requested until cancelled, and detaching/unmounting never stops or pauses the run', async () => {
  const running = baseView()
  serverAutomatic = running
  const mounted = await mountWithQuery(
    <AutomaticRunCard runId="run:ui-1" seed={running} />,
  )

  // Detach / unmount view first: zero stop or take-over requests may fire!
  await mounted.unmount()
  expect(
    requests.filter(
      (r) => r.pathname.endsWith('/cancel') || r.pathname.endsWith('/take-over'),
    ),
  ).toEqual([])

  // Remount while still running, then press explicit Stop: card immediately reflects "Stop requested".
  const second = await mountWithQuery(
    <AutomaticRunCard runId="run:ui-1" seed={running} />,
  )
  const stopBtn = second.container.querySelector<HTMLButtonElement>(
    '[data-action="stop"]',
  )!
  expect(stopBtn.disabled).toBe(false)
  serverAutomatic = baseView({ phase: 'cancelling' })
  await act(async () => {
    stopBtn.click()
  })
  await waitFor(
    () =>
      second.container.querySelector('[data-field="phase"]')?.textContent ===
        'Stop requested' &&
      requests.some((r) => r.pathname === '/api/chat/v1/runs/run:ui-1/cancel'),
  )
})

test('AIW-M05 & AIW-U06: Take over, Resume automatically, Retry, live contract lint, and honest Unavailable state', async () => {
  // 1. Paused run shows Resume automatically.
  const paused = baseView({
    workflow_mode: 'interactive',
    phase: 'paused',
    phase_detail: {
      phase: 'paused',
      cause: 'by_user',
      resume_to: { phase: 'executing', round: 2 },
    },
  })
  serverMode = 'interactive'
  serverAutomatic = paused
  const pausedView = await mountWithQuery(
    <AutomaticRunCard runId="run:ui-1" seed={paused} />,
  )
  const resumeBtn = pausedView.container.querySelector<HTMLButtonElement>(
    '[data-action="resume-automatically"]',
  )
  expect(resumeBtn).not.toBeNull()
  await act(async () => {
    resumeBtn!.click()
  })
  await waitFor(() =>
    requests.some(
      (r) => r.pathname === '/api/chat/v1/runs/run:ui-1/automatic/resume',
    ),
  )
  await cleanup()

  // 2. Terminal run shows Retry with lineage.
  const accepted = baseView({
    phase: 'accepted',
    finish_report: {
      light: 'green',
      self_verified: false,
      unverified: false,
      reasons: [],
      final_commit: '90b21a3b1df6130f4633ac37f112e15cae9573a2',
      source_implemented: ['S10 Theorem-UI controls'],
      locally_tested: ['bun test automatic-run-card'],
      integrated: [],
      deployed: [],
      bounds_hit: [],
      guesses: [],
    },
  })
  serverAutomatic = accepted
  let retriedChild: string | undefined
  const terminalView = await mountWithQuery(
    <AutomaticRunCard
      runId="run:ui-1"
      seed={accepted}
      onRetryCreated={(id) => {
        retriedChild = id
      }}
    />,
  )
  const retryBtn = terminalView.container.querySelector<HTMLButtonElement>(
    '[data-action="retry"]',
  )!
  await act(async () => {
    retryBtn.click()
  })
  await waitFor(() => retriedChild === 'run:ui-2')
  await cleanup()

  // 3. Unserved server route (404) renders Unavailable honestly.
  serverStatus = 404
  const unserved = await mountWithQuery(<AutomaticRunCard runId="run:unserved" />)
  await waitFor(
    () =>
      unserved.container
        .querySelector('[data-slot="automatic-run-card"]')
        ?.getAttribute('data-state') === 'unavailable',
  )
  expect(unserved.container.textContent).toContain('Unavailable')
  await cleanup()

  // 4. Contract admission dialog keeps Admit button disabled while lint defects remain.
  serverStatus = 200
  useAutomaticContractDialog.getState().openDialog({
    runId: 'run:ui-1',
    goal: 'fix it',
  })
  await mountWithQuery(<AutomaticContractDialog fallbackRunId="run:ui-1" />)
  const admitBtn = await waitFor(() =>
    document.querySelector<HTMLButtonElement>('[data-action="admit-automatic"]'),
  )
  expect(admitBtn.disabled).toBe(true)
  expect(
    document.querySelector('[data-defect-code="vague_goal"]'),
  ).not.toBeNull()
  expect(
    document.querySelector('[data-defect-code="preset_unselected"]'),
  ).not.toBeNull()
})
