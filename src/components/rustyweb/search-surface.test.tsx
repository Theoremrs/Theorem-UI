// Browser transport fixture. The React surface and the SDK transport are real.
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { bootstrap, resetSessionBootstrap } from '@/lib/theorem/client'
import { operationsPath } from '@/lib/theorem/rustyweb'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { readySession, theoremServer } from '../../../test/theorem-server'
import SearchSurface from './search-surface'

const plan = {
  schema: 'rustyweb.plan/3',
  digest: 'preview-digest',
  semantic: { question: 'reviewed search' },
  physical: {
    retained: true,
    providers: [],
    embeddings: false,
    controls: { frozen: true },
  },
  change: { profile: { id: 'default', revision: 1 } },
}
const catalog = (run = true, progress = false, replay: string[] = []) =>
  Response.json({
    schema: 'rustyweb.operations/3',
    program_schema: 'rustyweb.program/3',
    operations: [
      { operation: 'preview', supported: true },
      { operation: 'run', supported: run },
      { operation: 'inspect', supported: true },
      { operation: 'subscribe', supported: progress },
      { operation: 'cancel', supported: progress },
      ...replay.map((operation) => ({ operation, supported: true })),
    ],
  })
const sourceUrl = 'https://example.test/research'
const rows = [
  {
    resource_key: 'post:["network","001:9007199254740993"]',
    fields: { title: 'A post', url: sourceUrl },
  },
  {
    resource_key: `url:${sourceUrl}`,
    fields: { title: 'A page', url: sourceUrl },
  },
  {
    resource_key: 'record:["archive","001"]',
    evidence: 'settled',
    fields: {
      title: 'An archive record',
      url: '',
      snippet: 'The record text.',
      citation: {
        span: {
          snapshot_id: 'snapshot',
          passage_id: 'passage',
          byte_start: 2,
          byte_end: 11,
        },
      },
    },
  },
]
const runResult = () =>
  Response.json({
    run_id: 'run-01',
    plan,
    rows,
    hits: rows.map(({ resource_key }, index) => ({
      resource_key,
      typed: {
        payload: { kind: ['social_post', 'web_page', 'record'][index] },
      },
    })),
    observation: { reason: 'partial' },
  })

let restore: (() => void) | undefined
let previousLocation: string
afterEach(() => {
  cleanup()
  restore?.()
  window.location.href = previousLocation
  resetSessionBootstrap()
})

async function open(
  handle: (body: Record<string, unknown>) => Response | Promise<Response> = ({
    operation,
  }) => (operation === 'preview' ? Response.json(plan) : runResult()),
  run = true,
  progress = false,
  replay: string[] = [],
) {
  previousLocation = window.location.href
  window.location.href = 'http://localhost:3000/search'
  resetSessionBootstrap()
  const server = theoremServer(readySession('alice', '1'))
  server.intercept = ({ method, path, text }) => {
    if (path === '/v1/rustyweb/runs' && progress)
      return Response.json({ run_id: 'run-01', status: 'running' })
    if (path !== operationsPath) return undefined
    return method === 'GET'
      ? catalog(run, progress, replay)
      : handle(JSON.parse(text))
  }
  restore = server.install()
  const { container, root } = await render(<SearchSurface />)
  const query = container.querySelector<HTMLInputElement>('input[type=search]')!
  const go = container.querySelector<HTMLButtonElement>('button[type=submit]')!
  const button = (name: string) =>
    [...container.querySelectorAll('button')].find(
      (element) =>
        element.textContent.trim() === name ||
        element.getAttribute('aria-label') === name,
    )!
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(query, value)
      query.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const scope = (value: string) =>
    act(() => {
      const select = container.querySelector('select')!
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
  const submit = async () => {
    await waitFor(() => !go.disabled)
    await act(() => go.click())
  }
  return { server, container, root, go, query, type, scope, submit, button }
}

test('a saved search keeps server order and resource identities across filters and views', async () => {
  const ui = await open()
  const query = '"E0308" FooBar v1.2.0-rc.1 ${literal}'
  await ui.type(query)
  expect(ui.server.sent(operationsPath, 'POST')).toHaveLength(0)
  await ui.submit()
  const list = await waitFor(() => ui.container.querySelector('ol'))
  expect([...list.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
    'A post',
    'A page',
    'An archive record',
  ])
  expect([...list.querySelectorAll('a')].map((a) => a.href)).toEqual([
    sourceUrl,
    sourceUrl,
  ])
  expect(ui.container.textContent).toContain(
    'Some sources could not be searched.',
  )
  const [preview, run] = ui.server
    .sent(operationsPath, 'POST')
    .map(({ text }) => JSON.parse(text))
  expect(preview.arguments).toEqual({ query })
  expect(run).toMatchObject({
    operation: 'run',
    plan,
    idempotency_key: expect.any(String),
  })

  await act(() => ui.button('Source details for An archive record').click())
  expect(ui.container.textContent).toContain('record:["archive","001"]')
  const option = [...ui.container.querySelectorAll('option')].find(
    (entry) => entry.textContent === 'Record (1)',
  )!
  const filter = option.closest('select')!
  await act(() => {
    filter.value = option.value
    filter.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect([...list.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
    'An archive record',
  ])
  await act(() => ui.button('Remove Type filter: Record').click())
  expect(ui.container.querySelectorAll('ol li')).toHaveLength(3)
  await act(() => ui.button('Evidence').click())
  expect(ui.container.querySelector('ol')?.textContent).toContain(
    'An archive record',
  )
  await act(() => ui.button('Results').click())
  expect(ui.container.querySelectorAll('ol li')).toHaveLength(3)
  expect(ui.server.sent(operationsPath, 'POST')).toHaveLength(2)
})

test('Both refuses a saved-only preview without starting a run', async () => {
  const ui = await open()
  await ui.type('transit')
  await ui.scope('both')
  await ui.submit()
  await waitFor(() =>
    ui.container.textContent.includes('Both scopes are unavailable together.'),
  )
  expect(
    ui.server
      .sent(operationsPath, 'POST')
      .map(({ text }) => JSON.parse(text).operation),
  ).toEqual(['preview'])
})

test('an older catalog without run leaves Search disabled', async () => {
  const ui = await open(undefined, false)
  await ui.type('transit')
  await waitFor(() =>
    ui.container.textContent.includes('Search is unavailable on this server.'),
  )
  expect(ui.go.disabled).toBe(true)
  expect(ui.server.sent(operationsPath, 'POST')).toHaveLength(0)
})

test('an account change drops late results and clears the previous query', async () => {
  let release: (value: Response) => void
  const delayed = new Promise<Response>((resolve) => {
    release = resolve
  })
  const ui = await open(({ operation }) =>
    operation === 'preview' ? Response.json(plan) : delayed,
  )
  await ui.type('alice search')
  await ui.submit()
  await waitFor(() => ui.server.sent(operationsPath, 'POST').length === 2)
  ui.server.session = readySession('bob', '2')
  await act(async () => {
    await bootstrap(true)
  })
  await act(() => release!(runResult()))
  expect(
    ui.container.querySelector<HTMLInputElement>('input[type=search]')?.value,
  ).toBe('')
  expect(ui.container.querySelector('ol')).toBeNull()
})

test('returning from a source restores the same authorized run through Inspect', async () => {
  const ui = await open(({ operation }) => {
    if (operation === 'preview') return Response.json(plan)
    if (operation === 'inspect') {
      return Response.json({
        run_id: 'run-01',
        status: 'completed',
        result: {
          run_id: 'run-01',
          plan,
          rows,
          hits: [],
          observation: { reason: 'matched' },
        },
      })
    }
    return runResult()
  })
  try {
    await ui.type('reviewed search')
    await ui.submit()
    const link = await waitFor(() => ui.container.querySelector('ol a'))
    await act(() => {
      link.addEventListener('click', (event) => event.preventDefault(), {
        once: true,
      })
      link.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      )
    })
    await act(() => ui.root.render(null))
    await act(() => ui.root.render(<SearchSurface />))
    const restored = await waitFor(() => ui.container.querySelector('ol a'))
    expect(restored.textContent).toBe('A post')
    expect(document.activeElement).toBe(restored)
    expect(
      ui.container.querySelector<HTMLInputElement>('input[type=search]')?.value,
    ).toBe('reviewed search')
    expect(
      ui.server
        .sent(operationsPath, 'POST')
        .map(({ text }) => JSON.parse(text).operation),
    ).toEqual(['preview', 'run', 'inspect'])
  } finally {
    window.history.replaceState(null, '')
  }
})

test('advertised progress renders a saved hit before the run settles and replaces a cursor gap', async () => {
  let finish!: (response: Response) => void
  let releaseGap!: (response: Response) => void
  const final = new Promise<Response>((resolve) => {
    finish = resolve
  })
  const gap = new Promise<Response>((resolve) => {
    releaseGap = resolve
  })
  const cursors: unknown[] = []
  const base = { run_id: 'run-01', attempt: 1 }
  function reply(sequence: number, title: string, snapshot: boolean) {
    const cursor = { ...base, sequence }
    const batch = {
      ...cursor,
      result_revision: sequence,
      kind: 'batch',
      hits: [
        {
          resource_key: rows[0]!.resource_key,
          url: sourceUrl,
          title,
          snippet: 'Saved preview',
        },
      ],
    }
    return Response.json({
      schema: 'rustyweb.events/1',
      cursor,
      status: 'running',
      events: snapshot ? [] : [batch],
      snapshot: snapshot ? batch : null,
    })
  }
  const ui = await open(
    (asked) => {
      switch (asked.operation) {
        case 'preview':
          return Response.json(plan)
        case 'run':
          return final
        case 'subscribe':
          cursors.push(asked.after)
          if (cursors.length === 1) return reply(2, 'First preview', false)
          return cursors.length === 2 ? gap : new Promise<Response>(() => {})
        default:
          return Response.json({ error: 'invalid_operation' }, { status: 400 })
      }
    },
    true,
    true,
  )
  await ui.type('a retained preview')
  await ui.submit()
  const first = await waitFor(() =>
    ui.container.querySelector<HTMLAnchorElement>('ol a'),
  )
  expect(first.textContent).toBe('First preview')
  await act(() => first.focus())
  await act(() => releaseGap(reply(5, 'Replacement preview', true)))
  await waitFor(() => first.textContent === 'Replacement preview')
  expect(document.activeElement).toBe(first)
  expect(cursors[1]).toEqual({ ...base, sequence: 2 })
  await act(() => finish(runResult()))
  await waitFor(() => ui.container.querySelectorAll('ol li').length === 3)
  expect(first.textContent).toBe('A post')
  expect(document.activeElement).toBe(first)
  expect(
    ui.server
      .sent(operationsPath, 'POST')
      .filter(({ text }) => JSON.parse(text).operation === 'run'),
  ).toHaveLength(1)
})

test('replay and evidence actions use the parent run with no new acquisition', async () => {
  const archived = rows[2]!
  const original = {
    resource_key: archived.resource_key,
    evidence_id: 'proof-01',
    snapshot_id: 'capture-01',
    excerpt: 'Copied only from the verified snapshot.',
    span: { byte_start: 31, byte_end: 62 },
  }
  const ui = await open(
    (body) => {
      const fixture = { schema: 'rustyweb.operations/3', run_id: 'run-01' }
      switch (body.operation) {
        case 'preview':
          return Response.json(plan)
        case 'run':
          return runResult()
        case 'verify':
          expect(body.resource_key).toBe(archived.resource_key)
          return Response.json({
            ...fixture,
            resource_key: archived.resource_key,
            status: 'verified',
            original,
            current_page: null,
            current_change: 'unknown',
          })
        case 'answer':
          return Response.json({
            ...fixture,
            derivation_id: 'answer-only',
            status: 'models_off',
            excerpts: [original],
          })
        case 'explain':
          return Response.json({ ...fixture, reason: 'displayed', position: 3 })
        case 'rerank':
          expect(body.my_web).toBe('off')
          return Response.json({
            ...fixture,
            derivation_id: 'rank-only',
            hits: [
              {
                resource_key: 'record:["archive","before-cutoff"]',
                title: 'Previously below cutoff',
                url: '',
                snippet: 'A kept result',
                providers: [],
              },
            ],
            coverage: {
              retained: 5,
              qualified: 4,
              display_limit: 3,
              truncated: true,
              comparison: 'incomplete',
            },
          })
        default:
          return Response.json({ error: 'invalid_operation' }, { status: 400 })
      }
    },
    true,
    false,
    ['rerank', 'verify', 'answer', 'explain'],
  )
  await ui.type('retained evidence')
  await ui.submit()
  await waitFor(() => ui.container.querySelector('ol'))
  await act(() => ui.button('Source details for An archive record').click())
  await act(() => ui.button('Why this result?').click())
  await waitFor(() =>
    ui.container.textContent.includes('Original result position: 3.'),
  )
  await act(() => ui.button('Open original passage').click())
  await waitFor(() => ui.container.textContent.includes(original.excerpt))
  await act(() => ui.button('Answer').click())
  expect(ui.server.sent(operationsPath, 'POST')).toHaveLength(4)
  await act(() => ui.button('Request answer').click())
  await waitFor(() =>
    ui.container.textContent.includes('Models were off for this run.'),
  )
  await act(() => ui.button('Results').click())
  await act(() => ui.button('Compare without My Web').click())
  await waitFor(() =>
    ui.container
      .querySelector('ol')
      ?.textContent.includes('Previously below cutoff'),
  )
  expect(ui.container.textContent).toContain(
    'The My Web comparison is incomplete.',
  )
  await act(() => ui.button('Restore original order').click())
  expect(ui.container.querySelectorAll('ol li')).toHaveLength(3)
  const operations = ui.server
    .sent(operationsPath, 'POST')
    .map(({ text }) => JSON.parse(text))
  expect(operations.map(({ operation }) => operation)).toEqual([
    'preview',
    'run',
    'explain',
    'verify',
    'answer',
    'rerank',
  ])
  expect(operations.slice(2).map(({ run_id }) => run_id)).toEqual(
    Array(4).fill('run-01'),
  )
})

test('teaching does not approve a rule on preview or retain source identities in export', async () => {
  const picked = [
    ...rows,
    {
      resource_key: 'record:["archive","test-poor"]',
      fields: { title: 'A test counterexample', url: '' },
    },
  ]
  const method = {
    schema: 'rustyweb.portable-preference/1',
    prefer: { documentKind: 'resolution' },
  }
  const ui = await open(
    (body) => {
      if (body.operation === 'preview') return Response.json(plan)
      if (body.operation === 'run')
        return Response.json({
          run_id: 'run-01',
          plan,
          rows: picked,
          hits: [],
          observation: { reason: 'matched' },
        })
      expect(body.operation).toBe('teach')
      expect(body.scope).toBe('run')
      expect(body.run_id).toBe('run-01')
      const change = body.change as { action: string }
      const envelope = {
        schema: 'rustyweb.operations/3',
        run_id: 'run-01',
        scope: 'run',
      }
      switch (change.action) {
        case 'propose':
          return Response.json({
            ...envelope,
            proposal_id: 'proposal',
            alternatives: [
              {
                prefer: method.prefer,
                examples_match: true,
                challenge_passed: true,
                unknown_challenge: 0,
                preview: { hits: [] },
              },
            ],
          })
        case 'approve':
          return Response.json({
            ...envelope,
            revision: 1,
            prefer: method.prefer,
            previous: null,
          })
        case 'export':
          return Response.json({ ...envelope, method })
        case 'undo':
          return Response.json({ ...envelope, active_revision: null })
        default:
          return Response.json({ error: 'invalid_operation' }, { status: 400 })
      }
    },
    true,
    false,
    ['teach'],
  )
  await ui.type('teaching search')
  await ui.submit()
  const summary = await waitFor(() =>
    [...ui.container.querySelectorAll('summary')].find(
      (element) => element.textContent === 'Teach a ranking preference',
    ),
  )
  await act(() => summary.click())
  const fields =
    ui.container.querySelectorAll<HTMLSelectElement>('select[multiple]')
  expect(fields).toHaveLength(4)
  for (const [index, field] of [...fields].entries()) {
    await act(() => {
      field.options.item(index)!.selected = true
      field.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  expect(ui.server.sent(operationsPath, 'POST')).toHaveLength(2)
  await act(() => ui.button('Preview preference').click())
  await waitFor(() => ui.container.textContent.includes('Passes the test.'))
  expect(ui.server.sent(operationsPath, 'POST')).toHaveLength(3)
  await act(() => ui.button('Approve preference').click())
  await waitFor(() =>
    ui.container.textContent.includes('Approved preference, revision 1.'),
  )
  await act(() => ui.button('Export portable preference').click())
  const output = await waitFor(() =>
    ui.container.querySelector<HTMLTextAreaElement>('textarea[readonly]'),
  )
  expect(JSON.parse(output.value)).toEqual(method)
  await act(() => ui.button('Undo').click())
  await waitFor(() => !ui.container.textContent.includes('Approved preference'))
  expect(
    ui.server
      .sent(operationsPath, 'POST')
      .slice(2)
      .map(({ text }) => JSON.parse(text).change.action),
  ).toEqual(['propose', 'approve', 'export', 'undo'])
})

test('Canvas projects URL-less records from the selected run with no acquisition', async () => {
  const ui = await open()
  await ui.type('a search to map')
  await ui.submit()
  await waitFor(() => ui.container.querySelector('ol'))
  await act(() => ui.button('Canvas').click())
  const picker = await waitFor(() =>
    [...ui.container.querySelectorAll('select')].find((field) =>
      [...field.options].some(
        (option) => option.value === rows[2]!.resource_key,
      ),
    ),
  )
  await act(() => {
    picker.value = rows[2]!.resource_key
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitFor(() => ui.button('Source details for An archive record'))
  expect(ui.server.sent(operationsPath, 'POST')).toHaveLength(2)
})

test('Stop uses the server-owned running search ID and withdraws its preview', async () => {
  let stopRun!: (response: Response) => void
  const pendingRun = new Promise<Response>((resolve) => {
    stopRun = resolve
  })
  const cursor = { run_id: 'run-01', attempt: 1, sequence: 2 }
  let polls = 0
  const ui = await open(
    (body) => {
      switch (body.operation) {
        case 'preview':
          return Response.json(plan)
        case 'run':
          return pendingRun
        case 'subscribe':
          if (polls++) return new Promise<Response>(() => {})
          return Response.json({
            schema: 'rustyweb.events/1',
            cursor,
            status: 'running',
            snapshot: null,
            events: [
              {
                ...cursor,
                result_revision: 2,
                kind: 'batch',
                hits: [
                  {
                    resource_key: 'record:preview',
                    url: '',
                    title: 'Preview before stop',
                    snippet: 'A kept hit',
                  },
                ],
              },
            ],
          })
        case 'cancel':
          expect(body.run_id).toBe('run-01')
          stopRun(
            Response.json(
              { error: 'cancelled', reason: 'cancelled' },
              { status: 502 },
            ),
          )
          return Response.json({ run_id: 'run-01', status: 'cancelled' })
        default:
          return Response.json({ error: 'invalid_operation' }, { status: 400 })
      }
    },
    true,
    true,
  )
  await ui.type('stop this search')
  await ui.submit()
  await waitFor(() => ui.container.textContent.includes('Preview before stop'))
  await act(() => ui.button('Stop search').click())
  await waitFor(() => ui.container.textContent.includes('Search stopped.'))
  expect(ui.container.querySelector('ol')).toBeNull()
  expect(
    ui.server
      .sent(operationsPath, 'POST')
      .filter(({ text }) => JSON.parse(text).operation === 'run'),
  ).toHaveLength(1)
})

test('an unidentified session sends no search operation', async () => {
  const ui = await open()
  ui.server.session = { ...readySession('alice', '1'), principalId: '' }
  await ui.type('unowned search')
  await ui.submit()
  await waitFor(() =>
    ui.container.textContent.includes('Search access changed.'),
  )
  expect(ui.server.sent(operationsPath, 'POST')).toHaveLength(0)
})

test('missing-source evidence and explicit refresh preserve the pinned search identity', async () => {
  const refresh = Promise.withResolvers<Response>()
  const ui = await open(
    (body) => {
      switch (body.operation) {
        case 'preview':
          return Response.json(plan)
        case 'run':
          return runResult()
        case 'explain':
          expect(body.target).toEqual({ domain: 'records.example.test' })
          return Response.json({
            schema: 'rustyweb.operations/3',
            run_id: 'run-01',
            reason: 'verification_budget_exhausted',
            coverage: {
              provider_failed: false,
              provider_budget_limited: true,
              qualification_incomplete: true,
            },
          })
        case 'refresh':
          expect(body.run_id).toBe('run-01')
          expect(body.idempotency_key).toBeString()
          return refresh.promise
        default:
          return Response.json({ error: 'invalid_operation' }, { status: 400 })
      }
    },
    true,
    false,
    ['explain', 'refresh'],
  )
  await ui.type('refreshed sources')
  await ui.submit()
  const disclosure = await waitFor(() =>
    [...ui.container.querySelectorAll('summary')].find(
      (element) => element.textContent === 'Check a missing source',
    ),
  )
  await act(() => disclosure.click())
  const field = disclosure.parentElement!.querySelector('input')!
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field, 'records.example.test')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(() => ui.button('Check this run').click())
  await waitFor(() =>
    ui.container.textContent.includes(
      'Verification ended before this source could be checked.',
    ),
  )
  await act(() => ui.button('Refresh results').click())
  expect(ui.container.textContent).toContain('Refreshing results…')
  expect(ui.container.querySelector('ol')).toBeTruthy()
  expect(ui.button('Refresh results').getAttribute('aria-disabled')).toBe(
    'true',
  )
  await act(() =>
    refresh.resolve(
      Response.json({
        schema: 'rustyweb.operations/3',
        run_id: 'run-02',
        parent_run_id: 'run-01',
        plan,
        rows: [],
        hits: [],
        observation: { reason: 'complete_empty' },
      }),
    ),
  )
  await waitFor(() =>
    ui.container.textContent.includes('No matches in saved sources.'),
  )
  expect(
    ui.server
      .sent(operationsPath, 'POST')
      .map(({ text }) => JSON.parse(text).operation),
  ).toEqual(['preview', 'run', 'explain', 'refresh'])
})
