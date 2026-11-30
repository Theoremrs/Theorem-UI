// SOURCING: bun:test with the workspace render harness (test/workspace) under a memory router (the conversation rows are links to /c/:thread), window.fetch stubbed per route as explore/link-lists.test does, and the harness's in-memory vault through NotesVaultContext. NP-AI-01 (review), NP-AI-03 (field setting and filled-by mark), NP-AI-04 (conversations in backlinks).
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, useState } from 'react'
import type { ReactNode } from 'react'
import {
  cleanup,
  fakeWorkspace,
  render,
  settle,
  waitFor,
} from '../../../../test/workspace'
import { NotesVaultContext } from '@/lib/theorem/notes-index/paths'
import type { WorkspaceClient } from '@/lib/workspace/types'
import type { FieldSpec } from '@/components/records/contract'
import type {
  AgentBlockEdit,
  AgentFillsField,
} from '@/lib/theorem/notes-index/ai'
import { BacklinksPane } from '../explore/link-panes'
import { AgentEditReview } from './agent-edit-review'
import { AgentFillsControl, FilledByMark } from './agent-fills'

const { happyDOM } = globalThis as unknown as {
  happyDOM: { setURL: (url: string) => void }
}
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
const fetched = spyOn(window, 'fetch')
afterAll(() => {
  fetched.mockRestore()
  happyDOM.setURL('about:blank')
})
afterEach(() => {
  fetched.mockReset()
  cleanup()
})

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })
const serve = (routes: Record<string, unknown>) =>
  fetched.mockImplementation((async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    return url.pathname in routes
      ? json(routes[url.pathname])
      : new Response('{}', { status: 404 })
  }) as unknown as typeof fetch)

async function mount(ui: ReactNode, client?: WorkspaceClient) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <NotesVaultContext.Provider value={client}>
          {ui}
        </NotesVaultContext.Provider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const view = await render(<RouterProvider router={router} />)
  return { ...view, router }
}

const SUMMARY: FieldSpec = {
  key: 'summary',
  label: 'Summary',
  field_type: { kind: 'long_text' },
  required: false,
  system: false,
}

const filled = (instructions: string): AgentFillsField => ({
  ...SUMMARY,
  agent_fills: { instructions },
})

test('NP-AI-04: a conversation that used the note shows in its backlinks and opens the thread', async () => {
  const ws = fakeWorkspace({ 'Notes/Engine.md': 'The engine' })
  const tree = ws.client.tree
  ws.client.tree = async (...args) =>
    (await tree(...args)).map((entry) => ({
      ...entry,
      id: 'doc:engine',
      theorem: { documentId: 'engine' },
    })) as Awaited<ReturnType<typeof tree>>
  serve({
    '/api/files/v1/backlinks': {
      links: [
        {
          kind: 'conversation',
          thread_id: 't1',
          title: 'Plan the launch',
          at: '2026-11-29T10:00:00Z',
        },
      ],
    },
  })
  const { container, router } = await mount(
    <BacklinksPane
      subject={{ kind: 'note', key: 'engine', paneId: 'note:engine' }}
    />,
    ws.client,
  )
  const row = await waitFor(() =>
    container.querySelector<HTMLAnchorElement>('[data-conversation="t1"]'),
  )
  expect(row.textContent).toContain('Plan the launch')
  expect(
    container.querySelector('section[aria-label="Conversations"]'),
  ).not.toBeNull()
  await act(async () => row.click())
  await settle()
  expect(router.state.location.pathname).toBe('/c/t1')
})

test('NP-AI-03: the class editor control turns "the agent fills this" on with instructions', async () => {
  const changes: FieldSpec[] = []
  const Harness = () => {
    const [field, set] = useState(SUMMARY)
    return (
      <AgentFillsControl
        field={field}
        onChange={(next) => {
          changes.push(next)
          set(next)
        }}
      />
    )
  }
  const { container } = await render(<Harness />)
  expect(container.querySelector('textarea')).toBeNull()
  await act(async () =>
    container
      .querySelector<HTMLInputElement>('input[type="checkbox"]')!
      .click(),
  )
  const box = container.querySelector<HTMLTextAreaElement>('textarea')!
  expect(box.getAttribute('aria-label')).toBe('Instructions for Summary')
  expect(changes[0]).toEqual(filled(''))
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!
    setter.call(box, 'Two sentences.')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(changes.at(-1)).toEqual(filled('Two sentences.'))
  await act(async () =>
    container
      .querySelector<HTMLInputElement>('input[type="checkbox"]')!
      .click(),
  )
  expect('agent_fills' in changes.at(-1)!).toBe(false)
})

test('NP-AI-03: a value the agent filled says so, and one a person set does not', async () => {
  serve({
    '/graphql': {
      data: {
        recordChanges: {
          changes: [
            {
              id: 'c1',
              recordId: 'r1',
              objectTypeId: 't',
              kind: 'updated',
              changed: { summary: { from: null, to: 'S' } },
              actor: 'agent:theorem',
              atMs: 2,
            },
          ],
        },
      },
    },
  })
  const filling = { ...SUMMARY, agent_fills: { instructions: 'x' } }
  const { container } = await render(
    <>
      <FilledByMark recordId="r1" field={filling} />
      <span id="plain">
        <FilledByMark recordId="r1" field={SUMMARY} />
      </span>
    </>,
  )
  const mark = await waitFor(() => container.querySelector('[data-filled-by]'))
  expect(mark.textContent).toBe('Filled by the agent')
  expect(mark.getAttribute('data-filled-by')).toBe('agent')
  expect(container.querySelector('#plain')!.textContent).toBe('')
})

test('NP-AI-01: the review shows the change and who made it, and Undo reverts that block', async () => {
  const edit: AgentBlockEdit = {
    blockId: 'b2',
    actorId: 'agent:theorem',
    before: 'A long, wandering paragraph.',
    after: 'Tight.',
  }
  const undone: AgentBlockEdit[] = []
  let closed = 0
  const { container } = await render(
    <AgentEditReview
      edit={edit}
      onUndo={(e) => undone.push(e)}
      onClose={() => closed++}
    />,
  )
  const review = container.querySelector('[data-agent-review="b2"]')!
  expect(review.textContent).toContain('Agent')
  expect(review.textContent).toContain('1 line added, 1 line removed')
  const undo = [...review.querySelectorAll('button')].find(
    (b) => b.textContent === 'Undo',
  )!
  await act(async () => undo.click())
  expect(undone).toEqual([edit])
  expect(closed).toBe(1)
})
