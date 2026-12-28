// SOURCING: bun:test over StudioRegion and Version for S11 paid-action quoting,
// changed-quote invalidation, preview non-dispatch, and uncertain-outcome reconciliation.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import type { ReactNode } from 'react'
import { ASSET, installMediaFake, png } from '../../../test/media-theorem'
import { buttonNamed, cleanup, click, render, waitFor } from '../../../test/blocks/render'
import type { AgencyProposalRow } from '@/lib/program/api'
import type { ProgramDefinition, ProgramRunReceipt } from '@/lib/program/contracts'
import type { RunResult as MediaRunResult } from '@/lib/program/media-contracts'
import { bindingsOf, defaultChoice, makeInterface } from '@/lib/studio/interface'
import { exposables } from '@/lib/studio/expose'
import { compilePlan } from '@/lib/studio/plan'
import { createRunner } from '@/lib/studio/runner'
import type { RunOptions, RunPort } from '@/lib/studio/runner'
import { openStudioView } from '@/lib/studio/view'
import { resolveView } from '@/lib/blocks/running-apps'
import { call } from '@/lib/blocks/sandbox/protocol'
import type { SandboxMethods } from '@/lib/blocks/sandbox/protocol'
import { StudioRegion } from './region'
import { Version } from './review'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
afterEach(async () => {
  await cleanup()
  fake?.restore()
  fake = undefined
})

const view = (node: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {node}
    </QueryClientProvider>,
  )

const MEDIA_PROGRAM = {
  name: 'Image to mixed artifact',
  authority: 'authorization_commit',
  approval: { mode: 'require_side_effects', grant_ids: [] },
  trigger: { kind: 'manual' },
  environment: { bindings: [] },
  metadata: {},
  nodes: [
    {
      id: 'generate',
      block_id: 'theorem.media.image_generate',
      kind: 'sink',
      effect: 'external',
      bypassed: false,
      muted: false,
      parameters: { prompt: 'A quiet stone courtyard A', model_id: 'google/gemini-2.5-flash-image' },
      contract: {
        id: 'contract:theorem.media.image_generate',
        name: 'Generate Image',
        version: '1.0.0',
        description: '',
        capabilities: [
          {
            name: 'image_generate',
            description: '',
            has_side_effects: true,
            input_schema: {
              type: 'object',
              properties: {
                prompt: { type: 'string', title: 'Prompt', default: '', 'x-control': 'textarea' },
              },
            },
          },
        ],
      },
      inputs: [{ id: 'prompt', shape_id: 'theorem.text.v1' }],
      outputs: [{ id: 'asset', shape_id: 'theorem.media.asset.v1' }],
    },
  ],
  edges: [],
} as unknown as ProgramDefinition

const SOURCE = `sha256:${'b'.repeat(64)}`
const held = makeInterface(
  'Image to mixed artifact',
  { record: 'program-draft:img', content: 'program:sha256:img' },
  exposables(MEDIA_PROGRAM).offered.map(defaultChoice),
)
const plan = compilePlan(held.design, bindingsOf(held, SOURCE))

const proposal = (id: string): AgencyProposalRow => ({
  id,
  program_id: 'program:sha256:img',
  what_changed: 'Run Image to mixed artifact',
  action_class: 'program.run',
  target_identity: 'program:Image to mixed artifact',
  disclosures: [],
  risk_tier: 'low',
  reversibility: 'irreversible',
  expires_at_ms: Date.now() + 60_000,
  authoritative_state: 'awaiting_approval',
  trigger_refs: ['manual:1'],
  effects: [
    {
      nodeId: 'generate',
      operation: 'image_generate',
      modelId: 'google/gemini-2.5-flash-image',
      endpointHost: 'openrouter.ai',
      outputCount: 1,
      inputs: [],
      maxCostMicroUsd: 38_000,
      billable: true,
    },
  ],
})

const typeInput = (container: HTMLElement, label: string, value: string) =>
  act(async () => {
    const labelEl = [...container.querySelectorAll('label')].find((one) => one.textContent === label)!
    const input = container.querySelector<HTMLInputElement>(`#${CSS.escape(labelEl.htmlFor)}`)!
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

const isDisabledButton = (button: HTMLButtonElement) =>
  button.disabled || button.getAttribute('aria-disabled') === 'true'

test('S11: preview (Version) and Design (arranging) disable Run and cannot dispatch', async () => {
  const started: Array<RunOptions> = []
  const runner = createRunner(() => held.controls, {
    start: async (options) => {
      started.push(options)
      return 'run-never'
    },
    settled: async () => ({}),
    receipt: async () => ({ run_id: 'run-never', receipt_id: 'r', inspections: {} }) as unknown as ProgramRunReceipt,
  })
  const designView = await view(
    <StudioRegion title={held.title} plan={plan} controls={held.controls} runner={runner} arranging />,
  )
  const designRun = buttonNamed(designView.container, 'Run')!
  expect(isDisabledButton(designRun)).toBe(true)
  await click(designRun)
  expect(started).toEqual([])
  await designView.unmount()

  const previewView = await view(<Version held={held} from={runner} />)
  const previewRun = buttonNamed(previewView.container, 'Run')!
  expect(isDisabledButton(previewRun)).toBe(true)
  expect(previewView.container.textContent).toContain('Nothing runs here.')
  await click(previewRun)
  expect(started).toEqual([])

  // Programmatic invoke via openStudioView is also refused when held (Design / Preview).
  const tracked = openStudioView({
    id: 'img-preview',
    title: held.title,
    controls: () => held.controls,
    labels: () => ({}),
    runner,
    held: () => 'Nothing runs in the preview until you use it on this page.',
  })
  try {
    await new Promise((r) => setTimeout(r, 0))
    const resolved = resolveView({ viewId: tracked.viewId })
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) throw new Error('expected view')
    await expect(
      call<SandboxMethods, 'controls.act'>(resolved.rpc, 'controls.act', {
        name: 'run',
        action: 'invoke',
      }),
    ).rejects.toThrow('Nothing runs in the preview')
    expect(started).toEqual([])
  } finally {
    tracked.untrack()
  }
})

test('S11: StudioRegion quotes paid action, invalidates on input change, approves to render image, and blocks retry until reconciled', async () => {
  let settledState: MediaRunResult | undefined
  fake = installMediaFake({
    routes: {
      'GET /api/media/v1/assets/:asset': png,
      'POST /api/environment/v1/program-effects/:effect/resolve': () => {
        if (settledState) {
          settledState = {
            ...settledState,
            effects: settledState.effects.map((e) => ({
              ...e,
              state: 'reconciled',
              reservedMicroUsd: 0,
              actualCostMicroUsd: 0,
              resolution: { resolution: 'not_carried_out' },
            })),
            settlement: { status: 'failed', code: 'effect_resolved' },
          }
        }
        return {}
      },
    },
  })

  const started: Array<RunOptions> = []
  let quoteCount = 0
  let dropNext = false
  const port: RunPort = {
    authorize: async () => ({
      kind: 'approval',
      proposal: proposal(`prop-${++quoteCount}`),
      program: MEDIA_PROGRAM,
    }),
    approve: async (row) => ({ approval_receipt_id: `receipt-${row.id}`, agency_proposal_id: row.id }),
    decline: async () => {},
    start: async (options) => {
      started.push(options)
      return `run-${started.length}`
    },
    settled: async () => {
      if (dropNext) {
        settledState = {
          run_id: `run-${started.length}`,
          program_id: 'program:sha256:img',
          status: 'failed',
          outputs: [],
          effects: [
            {
              nodeId: 'generate',
              effectId: 'effect:sha256:drop',
              state: 'effect_unknown',
              outcome: null,
              reservedMicroUsd: 38_000,
              actualCostMicroUsd: null,
              resolution: null,
            },
          ],
        }
        return { failure: 'generate: No answer came back.' }
      }
      settledState = {
        run_id: `run-${started.length}`,
        program_id: 'program:sha256:img',
        status: 'finished',
        outputs: [],
        effects: [],
      }
      return {}
    },
    settlement: async () => settledState,
    receipt: async (runId) =>
      ({
        run_id: runId,
        receipt_id: 'program-receipt:img',
        inspections: {
          generate: {
            node_id: 'generate',
            outputs: {
              storage: 'inline',
              value: { assetId: ASSET, mediaType: 'image/png', prompt: 'A sunlit cedar pavilion B' },
            },
            pinned: false,
            stale: false,
          },
        },
      }) as unknown as ProgramRunReceipt,
  }

  const runner = createRunner(() => held.controls, port)
  const { container } = await view(
    <StudioRegion title={held.title} plan={plan} controls={held.controls} runner={runner} />,
  )

  // 1. Press Run -> shows quote for Prompt A, nothing sent.
  await click(buttonNamed(container, 'Run')!)
  await waitFor(() => buttonNamed(container, 'Approve and run'))
  expect(container.textContent).toContain('Prompt: A quiet stone courtyard A')
  expect(container.textContent).toContain('Nothing has been sent')
  expect(container.textContent).toContain('Up to $0.038')
  expect(started).toHaveLength(0)

  // 2. Edit Prompt -> invalidates quote, disables/replaces Approve and run with Get new quote.
  await typeInput(container, 'Prompt', 'A sunlit cedar pavilion B')
  await waitFor(() => container.textContent.includes('The inputs changed since this quote'))
  expect(buttonNamed(container, 'Approve and run')).toBeUndefined()
  expect(buttonNamed(container, 'Get new quote')).toBeDefined()
  expect(started).toHaveLength(0)

  // 3. Get new quote -> Approve and run -> image renders in StudioRegion output!
  await click(buttonNamed(container, 'Get new quote')!)
  await waitFor(() => buttonNamed(container, 'Approve and run'))
  expect(container.textContent).toContain('Prompt: A sunlit cedar pavilion B')
  await click(buttonNamed(container, 'Approve and run')!)
  await waitFor(() => container.querySelector('img'))
  expect(started).toHaveLength(1)

  // 4. Uncertain outcome blocks retry until reconciled via RunSettlement.
  dropNext = true
  await typeInput(container, 'Prompt', 'A misty basalt coastline C')
  await click(buttonNamed(container, 'Run')!)
  await waitFor(() => buttonNamed(container, 'Approve and run'))
  await click(buttonNamed(container, 'Approve and run')!)
  await waitFor(() => container.querySelector('[data-slot="run-settlement"]'))
  expect(container.textContent).toContain('may or may not have been carried out')
  expect(isDisabledButton(buttonNamed(container, 'Run')!)).toBe(true)
  expect(buttonNamed(container, 'Try again')).toBeUndefined()
  expect(started).toHaveLength(2)

  // Reconcile without sending another request.
  await click(buttonNamed(container, 'It was not carried out')!)
  await waitFor(() => container.textContent.includes('This run ended with your decision'))
  expect(isDisabledButton(buttonNamed(container, 'Run')!)).toBe(false)
  expect(started).toHaveLength(2)
})
