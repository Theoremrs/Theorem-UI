// Settings navigation and production file-route view, with the real native client and a fixture HTTP boundary.
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { Window } from 'happy-dom'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { Route } from '@/routes/settings/generations'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { SettingsLayout } from './settings-frame'

const dom = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let restore = () => {}
afterEach(async () => {
  await cleanup()
  restore()
  dom.setURL('about:blank')
})

async function openFromSettings(routes: FakeRoutes) {
  dom.setURL('http://localhost:3000/')
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({
      schema: 'theorem.chat/1',
      tenantId: 'tenant',
      principalId: 'owner',
      csrfToken: 'csrf-test',
      projects: [],
    }),
    ...routes,
  })
  const root = createRootRoute({
    component: () => (
      <SettingsLayout>
        <Outlet />
      </SettingsLayout>
    ),
  })
  const profile = createRoute({
    getParentRoute: () => root,
    path: '/settings/profile',
    component: () => <p>Profile</p>,
  })
  const section = createRoute({
    getParentRoute: () => root,
    path: '/settings/generations',
    component: Route.options.component,
  })
  const router = createRouter({
    routeTree: root.addChildren([profile, section]),
    history: createMemoryHistory({ initialEntries: ['/settings/profile'] }),
  })
  const { container } = await render(<RouterProvider router={router} />)
  await act(() => router.load())
  const link = await waitFor(() =>
    container.querySelector('nav a[href="/settings/generations"]'),
  )
  expect(link.textContent).toContain('Harness Generations')
  await click(link)
  await waitFor(
    () => router.state.location.pathname === '/settings/generations',
  )
  return container
}

const base = '/api/generations/v1'
const member = `${base}/harnesses/test-harness`
const identity = {
  harness_id: 'test-harness',
  tenant_id: 'tenant',
  owner_principal: 'owner',
  deployment_id: 'test-deployment',
  current_generation_ordinal: 2,
  current_adopted_composition_digest: 'sha256:incumbent',
  current_platform_release: '1.5.0',
  genesis_cohort: { cohort_id: 'original-cohort' },
  evolution_enabled: false,
}
const pkg = {
  package_id: 'context-kit',
  version: '3',
  publisher_id: 'publisher',
  license: 'MIT',
  signature_hex: 'signed-package-not-catalog-metadata',
  content_sha256: 'sha256:pkg',
  declared_capabilities: ['read'],
  documented_effects: ['No write effects'],
  evaluation_summary: {
    task_family: 'coding',
    verdict_summary: 'Qualified for coding only',
    known_limitations: ['Limited sample'],
    evaluated_model_binding: 'local/model',
    independent_pairs_evaluated: 3,
  },
}

test('Settings mounts card, Evolution and Catalog, and sends account-bound native commands', async () => {
  let enabled = false
  let ordinal = 2
  let incumbent = 'sha256:incumbent'
  let adopted = false
  let published = false
  let experiment: unknown
  let rejected = false
  const signed = {
    ...pkg,
    package_id: 'my-derivative',
    content_sha256: 'sha256:derived',
    component_ids: [],
    components: { context: {} },
    config_refs: {},
    parent_package_digest: 'sha256:pkg',
  }
  const receipt = {
    receipt_id: 'receipt-1',
    candidate_digest: 'sha256:candidate',
    incumbent_digest: incumbent,
    verdict: { status: 'qualified' },
    task_family: 'coding',
    plan_id: 'plan-1',
    plan_digest: 'sha256:plan',
    observations_digest: 'sha256:stored-observations',
    resolved_pairs: 3,
    missing_cost_observations: 0,
    model_binding_key: 'local/model',
    candidate_ci95: [0.6, 0.9],
    hard_gate_failures: [],
  }
  const initialCatalog = { content_sha256: pkg.content_sha256, package: pkg }
  const requests: { name: string; headers: Headers; body: unknown }[] = []
  const audiences: string[] = []
  const current = () => ({
    ...identity,
    evolution_enabled: enabled,
    current_generation_ordinal: ordinal,
    current_adopted_composition_digest: incumbent,
  })
  const capture = async (request: Request, name: string) => {
    const body = await request.json()
    requests.push({ name, headers: request.headers, body })
    return body
  }
  const container = await openFromSettings({
    [`GET ${base}/harnesses`]: () => ({ harnesses: [current()] }),
    [`GET ${base}/packages/catalog`]: () => ({
      packages: published
        ? [
            initialCatalog,
            { content_sha256: signed.content_sha256, package: signed },
          ]
        : [initialCatalog],
    }),
    [`POST ${base}/packages/export`]: async (_, request) => {
      await capture(request, 'export')
      return {
        package: signed,
        excluded: [{ key: 'hidden', reason: 'not reviewed' }],
      }
    },
    [`POST ${base}/packages/catalog`]: async (_, request) => {
      await capture(request, 'publish')
      published = true
      return {
        package_id: signed.package_id,
        version: signed.version,
        package: signed,
      }
    },
    [`GET ${member}`]: () => ({
      identity: current(),
      active_composition: {
        components: {
          context: { role: 'context', content_digest: 'sha256:active' },
        },
        provider_bindings: {
          primary: { provider: 'local', model_id: 'model' },
        },
        config_refs: {},
      },
    }),
    [`GET ${member}/card`]: (_, request) => {
      const audience = new URL(request.url).searchParams.get('audience')
      audiences.push(audience ?? '')
      expect(request.headers.get('X-Theorem-Expected-Principal')).toBe('owner')
      return {
        front: {
          audience,
          generation_ordinal: ordinal,
          platform_release: '1.5.0',
          genesis_cohort_id: 'original-cohort',
          presentation_id: 'share-safe',
          accessible_summary:
            audience === 'private' ? 'private test-harness' : 'share-safe card',
          ...(audience === 'private'
            ? { private_harness_id: 'test-harness' }
            : {}),
          visual: { seed_hex: 'seed', svg_markup: '<svg />' },
        },
        lineage: { audience, nodes: [], edges: [] },
      }
    },
    [`GET ${member}/experiences`]: () => ({
      history: [],
      eligibility: {
        total_retained_records: 1,
        distinct_causal_lineages: 1,
        unknown_outcome_lineages: 0,
        opted_out_records: 0,
        eligible_experience_ids: [],
      },
    }),
    [`GET ${member}/candidates`]: () => ({
      candidates: [
        {
          candidate_digest: 'sha256:candidate',
          parent_composition_digests: ['sha256:incumbent'],
          qualification: {
            status: 'qualified',
            evaluation_receipt_id: 'receipt-1',
          },
          selection_state: adopted
            ? { status: 'adopted', generation_ordinal: 3 }
            : { status: 'selectable' },
        },
        {
          candidate_digest: 'sha256:uncertain',
          parent_composition_digests: ['sha256:incumbent'],
          qualification: {
            status: 'inconclusive',
            evaluation_receipt_id: 'receipt-2',
            reason: 'too few cases',
          },
          selection_state: { status: rejected ? 'rejected' : 'selectable' },
        },
      ],
    }),
    [`GET ${member}/evaluations/:id`]: ({ id }) => ({
      incumbent_ordinal: 2,
      receipt:
        id === 'receipt-1'
          ? receipt
          : {
              ...receipt,
              receipt_id: id,
              candidate_digest: 'sha256:uncertain',
              verdict: { status: 'inconclusive' },
            },
    }),
    [`GET ${member}/lineage`]: () => ({
      generations: [
        { ordinal: 1, adopted_composition_digest: 'sha256:baseline' },
        { ordinal: 2, adopted_composition_digest: 'sha256:incumbent' },
      ],
      adoption_receipts_by_id: {
        'receipt-baseline': {
          receipt_id: 'receipt-baseline',
          prior_ordinal: null,
          new_ordinal: 1,
          kind: { kind: 'genesis_enrollment' },
          adopted_composition_digest: 'sha256:baseline',
          active_ref_commit_hash: 'sha256:graph-ref',
        },
      },
      compositions_by_digest: {
        'sha256:incumbent': {
          components: {
            context: { content_digest: 'sha256:before' },
            removed: { content_digest: 'sha256:old' },
            unchanged: { content_digest: 'sha256:same' },
          },
        },
        'sha256:candidate': {
          components: {
            context: { content_digest: 'sha256:after' },
            added: { content_digest: 'sha256:new-component' },
            unchanged: { content_digest: 'sha256:same' },
          },
        },
      },
    }),
    [`GET ${member}/consents`]: () => ({ grants: [] }),
    [`GET ${member}/experiments`]: () => ({
      experiments: experiment ? [experiment] : [],
    }),
    [`POST ${member}/experiments`]: async (_, request) => {
      const body = (await capture(request, 'authorize')) as {
        experiment_id: string
      }
      if (!experiment) {
        experiment = {
          experiment_id: body.experiment_id,
          state: { status: 'authorized_queued' },
          incumbent_ordinal: 2,
        }
        return new Response(null, { status: 502 })
      }
      experiment = {
        experiment_id: body.experiment_id,
        state: { status: 'running' },
        incumbent_ordinal: 2,
      }
      return { experiment }
    },
    [`POST ${member}/candidates/:id/reject`]: async (_, request) => {
      await capture(request, 'reject')
      rejected = true
      return {}
    },
    [`POST ${member}/adopt`]: async (_, request) => {
      await capture(request, 'adopt')
      adopted = true
      ordinal = 3
      incumbent = 'sha256:candidate'
      return { identity: current() }
    },
    [`POST ${member}/restore`]: async (_, request) => {
      await capture(request, 'restore')
      ordinal = 4
      incumbent = 'sha256:baseline'
      return { identity: current() }
    },
    [`POST ${member}/evolution`]: async (_, request) => {
      const body = (await request.json()) as { enabled: boolean }
      requests.push({ name: 'toggle', headers: request.headers, body })
      enabled = body.enabled
      return current()
    },
    [`POST ${member}/packages/import`]: async (_, request) => {
      requests.push({
        name: 'install',
        headers: request.headers,
        body: await request.json(),
      })
      return new Response(
        JSON.stringify({
          candidate_branch: { candidate_digest: 'sha256:new' },
          import_receipt: {
            activated: false,
            package_content_sha256: pkg.content_sha256,
            created_candidate_digest: 'sha256:new',
          },
        }),
        { status: 201 },
      )
    },
  })
  await waitFor(() => container.querySelector('[data-testid="genesis-card"]'))
  expect(audiences.sort()).toEqual(['private', 'public_redacted'])
  await click(buttonNamed(container, 'Switch to Public Redacted')!)
  expect(
    container.querySelector('[data-testid="genesis-card"]')?.textContent,
  ).not.toContain('test-harness')
  expect(container.textContent).toContain('share-safe card')
  const anchorClick = HTMLAnchorElement.prototype.click
  let download: URL | undefined
  try {
    HTMLAnchorElement.prototype.click = function () {
      download = new URL(this.href)
    }
    await click(buttonNamed(container, 'Share Redacted Card')!)
  } finally {
    HTMLAnchorElement.prototype.click = anchorClick
  }
  const payload = decodeURIComponent(download?.pathname.split(',')[1] ?? '')
  expect(JSON.parse(payload).front.audience).toBe('public_redacted')
  expect(payload).not.toContain('test-harness')
  await click(buttonNamed(container, 'Evolution')!)
  expect(container.textContent).toContain('1 record(s)')
  expect(container.textContent).toContain('Receipt receipt-baseline')
  expect(payload).not.toContain('receipt-baseline')
  await click(buttonNamed(container, 'Enable Personal Evolution')!)
  await waitFor(() =>
    buttonNamed(container, 'Pause Personal Evolution (Keep Work)'),
  )

  expect(container.textContent).toContain('sha256:before → sha256:after')
  expect(container.textContent).toContain(
    'added: not present → sha256:new-component',
  )
  expect(container.textContent).toContain('removed: sha256:old → removed')
  expect(container.textContent).not.toContain(
    'unchanged: sha256:same → sha256:same',
  )
  expect(container.textContent).toContain('3 resolved pairs')
  expect(container.textContent).toContain('sha256:stored-observations')
  const uncertain = container.querySelector<HTMLButtonElement>(
    '[data-testid="adopt-sha256:uncertain"]',
  )!
  expect(uncertain.disabled).toBe(true)
  await click(
    container.querySelector('[data-testid="reject-sha256:uncertain"]')!,
  )
  await waitFor(() => container.textContent.includes('Candidate rejected.'))
  await click(buttonNamed(container, 'Choose Evolutionary Direction')!)
  await click(buttonNamed(container, 'Cancel')!)
  expect(requests.some(({ name }) => name === 'authorize')).toBe(false)
  await click(buttonNamed(container, 'Choose Evolutionary Direction')!)
  for (const [label, value] of [
    ['Objective', 'Improve context'],
    ['Task family', 'coding'],
    ['Evaluator pin', 'eval-v1'],
    ['Optimizer pin', 'local-discovery/v1'],
    ['Budget Cap (units)', '2.5'],
  ] as const) {
    const field = [...container.querySelectorAll('label')]
      .find((element) => element.textContent.trim() === label)
      ?.querySelector('input')
    if (!field) throw new Error(`Missing ${label}`)
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  await click(buttonNamed(container, 'Authorize Experiment')!)
  await waitFor(() => container.textContent.includes('authorized queued'))
  await click(buttonNamed(container, 'Authorize Experiment')!)
  await waitFor(() =>
    container.textContent.includes('Experiment authorization recorded.'),
  )
  const [first, second] = requests.filter(({ name }) => name === 'authorize')
  expect(first?.body).toMatchObject({
    goal_description: 'Improve context',
    requested_locality: 'local_only',
    selected_experience_ids: [],
    max_budget_units: 2.5,
    target_model_binding_key: 'local/model',
  })
  expect(second?.body).toEqual(first?.body)
  expect(second?.headers.get('Idempotency-Key')).toBe(
    first?.headers.get('Idempotency-Key'),
  )

  await click(buttonNamed(container, 'Catalog')!)
  expect(container.textContent).toContain('No write effects')
  await click(buttonNamed(container, 'Install as Candidate')!)
  await waitFor(() =>
    container.textContent.includes('Installed as a candidate.'),
  )
  expect(container.textContent).toContain('active Generation 2 stays unchanged')
  expect(requests.find(({ name }) => name === 'toggle')?.body).toEqual({
    enabled: true,
  })
  expect(requests.find(({ name }) => name === 'install')?.body).toEqual({
    package: pkg,
  })
  const exportForm = container.querySelector<HTMLFormElement>(
    'section[aria-label="Export and publish a package"] form',
  )!
  for (const [name, value] of [
    ['package', 'my-derivative'],
    ['version', '3'],
    ['license', 'MIT'],
  ] as const) {
    exportForm.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value =
      value
  }
  exportForm.querySelector<HTMLInputElement>(
    'input[name="Components"]',
  )!.checked = true
  exportForm.querySelector<HTMLInputElement>('input[name="review"]')!.checked =
    true
  // The global test setup retains Bun's FormData for Request bodies.
  // This form needs the DOM constructor, just as the browser uses.
  const originalFormData = globalThis.FormData
  try {
    globalThis.FormData = new Window().FormData as unknown as typeof FormData
    await act(async () => {
      exportForm.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      )
    })
  } finally {
    globalThis.FormData = originalFormData
  }
  await waitFor(() =>
    container.textContent.includes('Verified derivative of sha256:pkg'),
  )
  expect(requests.find(({ name }) => name === 'export')?.body).toEqual({
    harness_id: 'test-harness',
    package_id: 'my-derivative',
    version: '3',
    license: 'MIT',
    documented_effects: [],
    allowlist: {
      exportable_component_ids: ['context'],
      exportable_config_keys: [],
      share_review_approved: true,
    },
  })
  expect(requests.some(({ name }) => name === 'publish')).toBe(false)
  await click(buttonNamed(container, 'Publish signed package')!)
  await waitFor(() => container.textContent.includes('Listed my-derivative@3.'))
  expect(requests.find(({ name }) => name === 'publish')?.body).toEqual(signed)

  await click(buttonNamed(container, 'Evolution')!)
  await click(
    container.querySelector('[data-testid="adopt-sha256:candidate"]')!,
  )
  await waitFor(() => container.textContent.includes('Personal Generation 3'))
  const adoption = requests.find(({ name }) => name === 'adopt')!
  expect(adoption.body).toEqual({
    candidate_digest: 'sha256:candidate',
    expected_incumbent_digest: 'sha256:incumbent',
    expected_incumbent_ordinal: 2,
    authorization_id: adoption.headers.get('Idempotency-Key'),
  })
  const earlier = container.querySelector<HTMLSelectElement>(
    'select[aria-label="Earlier generation"]',
  )!
  await act(async () => {
    earlier.value = '1'
    earlier.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await click(buttonNamed(container, 'Restore selected generation')!)
  await waitFor(() => container.textContent.includes('Personal Generation 4'))
  const restoreRequest = requests.find(({ name }) => name === 'restore')!
  expect(restoreRequest.body).toEqual({
    target_composition_digest: 'sha256:baseline',
    restored_from_ordinal: 1,
    expected_incumbent_digest: 'sha256:candidate',
    expected_incumbent_ordinal: 3,
    authorization_id: restoreRequest.headers.get('Idempotency-Key'),
  })
  for (const { headers } of requests) {
    expect(headers.get('X-Theorem-Expected-Tenant')).toBe('tenant')
    expect(headers.get('X-Theorem-Expected-Principal')).toBe('owner')
    expect(headers.get('X-CSRF-Token')).toBeTruthy()
    expect(headers.get('Idempotency-Key')).toBeTruthy()
  }
})

test('an authority refusal does not fall back to a private card or mutation controls', async () => {
  const container = await openFromSettings({
    [`GET ${base}/harnesses`]: () => new Response(null, { status: 403 }),
    [`GET ${base}/packages/catalog`]: () => ({ packages: [] }),
  })
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.querySelector('[data-testid="genesis-card"]')).toBeNull()
  expect(buttonNamed(container, 'Enable Personal Evolution')).toBeUndefined()
})
