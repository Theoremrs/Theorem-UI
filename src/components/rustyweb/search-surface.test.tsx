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
const catalog = (run = true, progress = false) =>
  Response.json({
    schema: 'rustyweb.operations/3',
    program_schema: 'rustyweb.program/3',
    operations: [
      { operation: 'preview', supported: true },
      { operation: 'run', supported: run },
      { operation: 'inspect', supported: true },
      { operation: 'subscribe', supported: progress },
      { operation: 'cancel', supported: progress },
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
) {
  previousLocation = window.location.href
  window.location.href = 'http://localhost:3000/search'
  resetSessionBootstrap()
  const server = theoremServer(readySession('alice', '1'))
  server.intercept = ({ method, path, text }) => {
    if (path === '/v1/rustyweb/runs' && progress)
      return Response.json({ run_id: 'run-01', status: 'running' })
    if (path !== operationsPath) return undefined
    return method === 'GET' ? catalog(run, progress) : handle(JSON.parse(text))
  }
  restore = server.install()
  const { container, root } = await render(<SearchSurface />)
  const query = container.querySelector<HTMLInputElement>('input[type=search]')!
  const go = container.querySelector<HTMLButtonElement>('button[type=submit]')!
  const button = (name: string) =>
    [...container.querySelectorAll('button')].find(
      (element) =>
        element.textContent?.trim() === name ||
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
    ui.container.textContent?.includes('Both scopes are unavailable together.'),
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
    ui.container.textContent?.includes('Search is unavailable on this server.'),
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
