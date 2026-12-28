// SOURCING: none — bun:test over the settlement panel and resume, with test/media-theorem's
// typed fixtures in the shape of the engine's run_result and resolve route (contracts.md
// C11, C12). These show what the page does with those answers, not what Theorem produces.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { installMediaFake, problem } from '../../../test/media-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { SidebarProvider } from '@/components/coss/sidebar'
import { resumeRun } from '@/lib/program/api'
import type { ProgramDefinition } from '@/lib/program/contracts'
import type { ProgramEffect, RunResult } from '@/lib/program/media-contracts'
import { startProgramRun } from '@/lib/program/run'
import { useProgramDoc } from '@/lib/program/store'
import { RunRail } from './run-rail'
import { CancelNotice, RunSettlement as Settlement } from './run-settlement'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
afterEach(async () => {
  await cleanup()
  useProgramDoc.getState().close()
  fake?.restore()
  fake = undefined
})

const view = (node: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SidebarProvider>{node}</SidebarProvider>
    </QueryClientProvider>,
  )

/** Resume is of no interest to most of these. */
function RunSettlement({
  onResume = async () => {},
  ...props
}: Partial<ComponentProps<typeof Settlement>> & {
  result: ComponentProps<typeof Settlement>['result']
}) {
  return <Settlement onResume={onResume} {...props} />
}

const effect = (more: Partial<ProgramEffect>): ProgramEffect => ({
  nodeId: 'generate',
  effectId: 'effect:sha256:abc',
  state: 'effect_unknown',
  outcome: null,
  reservedMicroUsd: 40_000,
  actualCostMicroUsd: null,
  resolution: null,
  ...more,
})

const result = (
  effects: Array<ProgramEffect>,
  status: RunResult['status'] = 'failed',
): RunResult => ({
  run_id: 'run-1',
  program_id: 'content-1',
  status,
  outputs: [],
  effects,
})

const RESOLVE = 'POST /api/environment/v1/program-effects/:effect/resolve'
const RESUMED = '/api/environment/v1/program-runs/run-12/resume'
const RESOLVED =
  '/api/environment/v1/program-effects/effect%3Asha256%3Aabc/resolve'
const RUNS = '/api/environment/v1/program-runs'

test('an uncertain request says what is held and is settled without sending', async () => {
  fake = installMediaFake({ routes: { [RESOLVE]: () => ({}) } })
  const { container } = await view(
    <RunSettlement result={result([effect({})])} />,
  )
  expect(container.textContent).toContain(
    'may or may not have been carried out',
  )
  expect(container.textContent).toContain('$0.04 is held')
  expect(buttonNamed(container, 'Check the invoice')).toBeDefined()
  expect(buttonNamed(container, 'Settle as charged')).toBeDefined()
  // Nothing here offers to send again.
  expect(
    [...container.querySelectorAll('button')].map((b) => b.textContent),
  ).toEqual([
    'Check the invoice',
    'It was not carried out',
    'Settle as charged',
  ])
  await click(buttonNamed(container, 'It was not carried out')!)
  await waitFor(() => fake!.at('POST', RESOLVED).length === 1)
  const [sent] = fake.at('POST', RESOLVED)
  expect(sent!.body).toEqual({ resolution: 'not_carried_out' })
  expect(sent!.headers.get('x-csrf-token')).toBe('csrf-fixture')
  expect(fake.at('POST', RUNS)).toEqual([])
})

test('an answered request with no cost offers the invoice or an amount only', async () => {
  fake = installMediaFake({ routes: { [RESOLVE]: () => ({}) } })
  const { container } = await view(
    <RunSettlement result={result([effect({ state: 'acknowledged' })])} />,
  )
  expect(container.textContent).toContain('what it charged is not known')
  expect(buttonNamed(container, 'It was not carried out')).toBeUndefined()
  const amount = container.querySelector('input')!
  await act(async () => {
    const input = amount
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!
    input.focus()
    set.call(input, '0.01')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.blur()
  })
  await click(buttonNamed(container, 'Settle as charged')!)
  await waitFor(() => fake!.at('POST', RESOLVED).length === 1)
  expect(fake.at('POST', RESOLVED)[0]!.body).toEqual({
    resolution: 'charged',
    amount_micro_usd: 10_000,
  })
})

test('a refusal to settle is said in words', async () => {
  fake = installMediaFake({
    routes: {
      [RESOLVE]: () =>
        new Response(
          JSON.stringify({
            code: -32602,
            message: 'invoice_unavailable: no invoice',
            data: { code: 'invoice_unavailable' },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
    },
  })
  const { container } = await view(
    <RunSettlement result={result([effect({})])} />,
  )
  await click(buttonNamed(container, 'Check the invoice')!)
  await waitFor(() =>
    container.textContent.includes('No invoice can be read from the provider'),
  )
})

test('a request still under way, or already settled, offers nothing', async () => {
  const under = await view(
    <RunSettlement
      result={result([effect({ state: 'dispatch_recorded' })], 'running')}
    />,
  )
  expect(under.container.querySelector('button')).toBeNull()
  const done = await view(
    <RunSettlement
      result={result([
        effect({
          state: 'reconciled',
          actualCostMicroUsd: 0,
          reservedMicroUsd: 0,
          resolution: { resolution: 'not_carried_out' },
        }),
      ])}
    />,
  )
  expect(done.container.textContent).toContain('recorded as not carried out')
  expect(done.container.querySelector('button')).toBeNull()
})

const program = {
  name: 'Courtyard',
  authority: 'authorization_commit',
  approval: { mode: 'require_each_run', grant_ids: [] },
  trigger: { kind: 'manual' },
  environment: { bindings: [] },
  metadata: {},
  nodes: [],
  edges: [],
} as unknown as ProgramDefinition

const RESUME = 'POST /api/environment/v1/program-runs/:run/resume'

test('an interrupted run says so and Theorem resumes it, never a second start', async () => {
  fake = installMediaFake({
    tools: {
      triggers: () => ({ triggers: [] }),
      list: () => ({ programs: [] }),
      catalog: () => ({ catalog: { entries: [] }, published_blocks: [] }),
      run_receipt: () => problem(404, 'program_run_not_found', 'no receipt'),
      run_result: () => ({ ...result([], 'interrupted'), run_id: 'run-12' }),
    },
    routes: {
      [`POST ${RUNS}`]: () => ({ run_id: 'run-12' }),
      [RESUME]: () => ({ run_id: 'run-12', started: true }),
      // As the engine closes a stream whose run died: a status and no settlement.
      'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
        new Response(
          `data: ${JSON.stringify({ status: 'interrupted', settlement: null })}\n\n`,
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    },
  })
  useProgramDoc
    .getState()
    .open(
      { node_id: 'graph-1', content_id: 'content-1', program, layout: null },
      {},
    )
  await startProgramRun({}, { approval_receipt_id: 'receipt-1' })
  expect(useProgramDoc.getState().run?.failure).toContain('interrupted')
  const { container } = await view(<RunRail />)
  await waitFor(() => buttonNamed(container, 'Resume'))
  // No text about where it can be resumed: Theorem kept the start.
  expect(container.textContent).not.toContain('only where it was started')
  await click(buttonNamed(container, 'Resume')!)
  await waitFor(() => fake!.at('POST', RESUMED).length === 1)
  expect(fake.at('POST', RESUMED)[0]!.headers.get('x-csrf-token')).toBe(
    'csrf-fixture',
  )
  expect(fake.at('POST', RUNS)).toHaveLength(1)
  await waitFor(() => useProgramDoc.getState().run?.active === false)
})

test('a resume Theorem refuses is said in words, for each code it names', async () => {
  const said: Record<string, string> = {
    program_run_not_found: 'kept no start',
    program_run_live: 'under way',
    program_run_parked: 'waiting on a person',
    program_run_settled: 'already ended',
    program_run_start_withheld: 'credential',
  }
  for (const [code, words] of Object.entries(said)) {
    fake = installMediaFake({
      routes: { [RESUME]: () => problem(409, code, 'engine words') },
    })
    const { container } = await view(
      <RunSettlement
        result={result([], 'interrupted')}
        onResume={() => resumeRun('run-1')}
      />,
    )
    await click(buttonNamed(container, 'Resume')!)
    await waitFor(() => container.textContent.includes(words))
    expect(container.textContent).not.toContain('engine words')
    await cleanup()
    fake.restore()
    fake = undefined
  }
})

test('a run that ended on a person’s settlement says what they decided', async () => {
  const { container } = await view(
    <RunSettlement
      result={{
        ...result(
          [
            effect({
              state: 'reconciled',
              reservedMicroUsd: 0,
              actualCostMicroUsd: 0,
              resolution: { resolution: 'not_carried_out' },
            }),
          ],
          'failed',
        ),
        settlement: { status: 'failed', code: 'effect_resolved' },
      }}
    />,
  )
  expect(container.textContent).toContain(
    'This run ended with your decision. generate: you said it was not carried out',
  )
  expect(container.textContent).not.toContain('failed')
})

test('a ceiling held by an uncertain request is stated and settled to the micro-dollar', async () => {
  fake = installMediaFake({ routes: { [RESOLVE]: () => ({}) } })
  const { container } = await view(
    <RunSettlement result={result([effect({ reservedMicroUsd: 69_424 })])} />,
  )
  expect(container.textContent).toContain('$0.069424 is held')
  expect(container.textContent).toContain('at most $0.069424')
  const input = container.querySelector('input')!
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!
    input.focus()
    set.call(input, '0.069424')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.blur()
  })
  expect(input.value).toContain('0.069424')
  await click(buttonNamed(container, 'Settle as charged')!)
  await waitFor(() => fake!.at('POST', RESOLVED).length === 1)
  expect(fake.at('POST', RESOLVED)[0]!.body).toEqual({
    resolution: 'charged',
    amount_micro_usd: 69_424,
  })
})

test('a cancel says what became of the run, for either answer Theorem gives', async () => {
  const said = async (cancel_requested: boolean, status: RunResult['status']) =>
    (
      await view(
        <CancelNotice
          answer={{
            run_id: 'run-1',
            cancel_requested,
            ...(!cancel_requested && { status }),
          }}
          status={status}
        />,
      )
    ).container.textContent
  // The run had ended: the engine says so and how (contracts.md C15).
  expect(await said(false, 'finished')).toContain(
    'nothing to cancel: it finished',
  )
  expect(await said(false, 'failed')).toContain('nothing to cancel: it failed')
  // Accepted: waiting, then either it took or the run got there first.
  expect(await said(true, 'running')).toContain('Cancel requested')
  expect(await said(true, 'finished')).toContain('finished before the cancel')
  expect(await said(true, 'cancelled')).not.toContain('Cancel')
})
