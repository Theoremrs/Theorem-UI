// SOURCING: bun:test with the workspace render harness (test/workspace) under a memory router, as inline-app.test mounts one; spyOn on the records and CRM api modules (restored after each test) for Move and the composer's second read of a record; the shared context menu (./context-menu) with its defaults, the composer request it opens (canvas/composer-state) and the composer itself (canvas/agent-composer). Design amendment 1.2 §5 (W06): right-click, the menu key and Shift+F10 reach one owner, a question carries only its target, a stale record is refused before anything is sent, and Move does by keyboard what a drag does.
import { afterEach, expect, spyOn, test } from 'bun:test'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act } from 'react'
import type { ReactNode } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { AgentComposer } from '@/components/canvas/agent-composer'
import { useComposer } from '@/components/canvas/composer-state'
import * as crm from '@/components/crm/api'
import * as records from '@/components/records/api'
import type { ObjectType } from '@/components/records/contract'
import * as agent from '@/lib/theorem/canvas-agent'
import type { RecordSource } from '@/lib/theorem/canvas-agent'
import { NOTES_EXTENSION } from '@/lib/objects/classes'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import {
  contextMenuHandlers,
  keepsBrowserMenu,
  registerContextAction,
  useContextMenu,
} from './context-actions'
import type { ContextTarget } from './context-actions'
import { ContextActionsMenu } from './context-menu'

const restores: Array<() => void> = []
afterEach(() => {
  for (const restore of restores.splice(0)) restore()
  act(() => {
    useContextMenu.getState().close()
    useComposer.getState().close()
  })
  cleanup()
})

/** A class made at test time, with a board on its status. */
const benchmark = {
  object_type_id: 'schema:object-type:t:benchmark',
  node_label: 'Benchmark',
  name_singular: 'Benchmark',
  label_identifier_field: 'name',
  fields: [
    { key: 'name', label: 'Name', field_type: { kind: 'text' } },
    {
      key: 'status',
      label: 'Status',
      field_type: { kind: 'enum', variants: ['Planned', 'Running', 'Done'] },
    },
  ],
  extensions: {
    [NOTES_EXTENSION]: { board: { enabled: true, field: 'status' } },
  },
} as unknown as ObjectType

const entry: ObjectEntry = {
  ref: 'record:Benchmark/r1',
  cls: { id: benchmark.object_type_id, type: benchmark } as ObjectClass,
  title: 'Run 1',
  record: {
    id: 'r1',
    values: { name: 'Run 1', status: 'Running' },
    relations: {},
  },
  origin: 'unknown',
}

const recordSource: RecordSource = {
  objectTypeId: benchmark.object_type_id,
  objectType: 'Benchmark',
  objectId: 'r1',
  title: 'Run 1',
  observed: { name: 'Run 1', status: 'Running' },
}

/** What a collection block resolves for its row: the record alone, in its view. */
const recordTarget = (): ContextTarget => ({
  origin: 'collection',
  sources: [],
  records: [recordSource],
  entry,
  scope: { collection: 'class:benchmark', view: 'kanban' },
})

async function mount(ui: ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <>{ui}</> }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(<RouterProvider router={router} />)
}

function Surface() {
  const handlers = contextMenuHandlers((element) =>
    element.closest('[data-object-ref]') ? recordTarget() : undefined,
  )
  return (
    <>
      <div {...handlers}>
        <p data-plain="">Ordinary text</p>
        <div data-object-ref={entry.ref}>
          <button type="button">Run 1</button>
        </div>
      </div>
      <ContextActionsMenu />
    </>
  )
}

const rightClick = (element: Element) => {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX: 40,
    clientY: 60,
  })
  act(() => {
    element.dispatchEvent(event)
  })
  return event
}

const menu = () => document.querySelector('[data-context-actions]')
const item = (id: string) =>
  document.querySelector<HTMLElement>(`[data-action="${id}"]`)

test('a right-click on a record opens one menu in Edit, Connect and Theorem groups; ordinary text keeps the browser menu', async () => {
  const view = await mount(<Surface />)
  const plain = view.container.querySelector('[data-plain]')!
  expect(rightClick(plain).defaultPrevented).toBe(false)
  expect(menu()).toBeNull()

  const card = view.container.querySelector('[data-object-ref] button')!
  expect(rightClick(card).defaultPrevented).toBe(true)
  const popup = await waitFor(menu)
  const text = popup.textContent
  expect(text.indexOf('Edit')).toBeLessThan(text.indexOf('Connect'))
  expect(text.indexOf('Connect')).toBeLessThan(
    text.indexOf('Work with Theorem'),
  )
  for (const id of [
    'edit.move',
    'connect.open',
    'connect.copy-reference',
    'theorem.ask',
    'theorem.evidence',
  ])
    expect(item(id)).not.toBeNull()
  // Formatting is a page selection's, not a record's.
  expect(item('edit.bold')).toBeNull()
})

test('Find evidence asks Theorem about the right-clicked record alone', async () => {
  const view = await mount(<Surface />)
  rightClick(view.container.querySelector('[data-object-ref] button')!)
  const evidence = await waitFor(() => item('theorem.evidence'))
  act(() => evidence.click())
  const request = await waitFor(() => useComposer.getState().request)
  expect(request.start).toBe('evidence')
  expect(request.sources).toEqual([])
  expect(request.records).toEqual([recordSource])
})

test('Shift+F10 opens the same menu at the focused card, and Escape gives focus back', async () => {
  const view = await mount(<Surface />)
  const card = view.container.querySelector<HTMLElement>(
    '[data-object-ref] button',
  )!
  act(() => card.focus())
  act(() => {
    card.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'F10',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await waitFor(menu)
  expect(useContextMenu.getState().request?.target.records).toEqual([
    recordSource,
  ])
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  await waitFor(() => !useContextMenu.getState().request)
  await waitFor(() => document.activeElement === card)
})

test('an action nobody foresaw is offered only where it applies', async () => {
  act(() => {
    restores.push(
      registerContextAction({
        id: 'test.reschedule',
        group: 'edit',
        label: 'Reschedule',
        applies: (t) => t.records.some((r) => r.objectType === 'Benchmark'),
        run: () => undefined,
      }),
    )
  })
  const view = await mount(<Surface />)
  rightClick(view.container.querySelector('[data-object-ref] button')!)
  await waitFor(() => item('test.reschedule'))
})

test('Move to is the board drag by keyboard: the same record update, at the chosen column', async () => {
  const update = spyOn(records, 'updateRecord').mockResolvedValue(undefined)
  restores.push(() => update.mockRestore())
  const view = await mount(<Surface />)
  rightClick(view.container.querySelector('[data-object-ref] button')!)
  const move = await waitFor(() => item('edit.move'))
  act(() => {
    move.focus()
    move.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    )
  })
  const done = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (el) => el.textContent === 'Done',
    ),
  )
  act(() => done.click())
  await waitFor(() => update.mock.calls.length > 0)
  expect(update.mock.calls[0]).toEqual([
    benchmark.object_type_id,
    'r1',
    { status: 'Done' },
  ])
})

test('a record changed since it was right-clicked is refused before a conversation starts', async () => {
  const ask = spyOn(agent, 'askOnCanvas')
  restores.push(() => ask.mockRestore())
  const read = spyOn(crm, 'findRecord').mockResolvedValue({
    id: 'r1',
    values: { name: 'Run 1', status: 'Done' },
    relations: {},
    version: 4,
    labels: [],
  })
  restores.push(() => read.mockRestore())
  await mount(<AgentComposer projectId="project-1" />)
  act(() =>
    useComposer.getState().open({
      anchor: { x: 10, y: 10 },
      sources: [],
      records: [recordSource],
      start: 'explain',
    }),
  )
  await waitFor(() =>
    document.body.textContent.includes(
      'Run 1 changed after it was chosen. Choose it again.',
    ),
  )
  expect(ask).not.toHaveBeenCalled()
})

test('a record unchanged since it was chosen is asked about by reference, and a proposed change draws its approval card', async () => {
  const read = spyOn(crm, 'findRecord').mockResolvedValue({
    id: 'r1',
    values: { name: 'Run 1', status: 'Running' },
    relations: {},
    version: 3,
    labels: [],
  })
  restores.push(() => read.mockRestore())
  const ask = spyOn(agent, 'askOnCanvas').mockImplementation(
    async function* () {
      yield {
        threadId: 'thread-1',
        runId: 'run-1',
        text: 'It would be done if its last run passed.',
        parts: [
          {
            type: 'data',
            name: 'theorem-record_change_proposal',
            data: {
              proposal: {
                proposalId: 'proposal:1',
                threadId: 'thread-1',
                branchId: 'branch-1',
                runId: 'run-1',
                recordId: 'r1',
                objectTypeId: benchmark.object_type_id,
                objectType: 'Benchmark',
                baseRevision: 3,
                fields: [
                  {
                    key: 'status',
                    label: 'Status',
                    from: 'Running',
                    to: 'Done',
                  },
                ],
                reason: 'The last run passed.',
                evidence: [],
                status: 'pending_approval',
                applied: false,
                decision: null,
                createdAtMs: 1,
              },
            },
          },
        ],
        done: true,
        failed: false,
      }
    },
  )
  restores.push(() => ask.mockRestore())
  await mount(<AgentComposer projectId="project-1" />)
  act(() =>
    useComposer.getState().open({
      anchor: { x: 10, y: 10 },
      sources: [],
      records: [recordSource],
      start: 'improve',
    }),
  )
  await waitFor(() => ask.mock.calls.length > 0)
  expect(ask.mock.calls[0]![0]).toMatchObject({
    sources: [],
    records: [recordSource],
  })
  // No note is placed for a collection's question; the answer stays here.
  await waitFor(() =>
    document.body.textContent.includes(
      'It would be done if its last run passed.',
    ),
  )
  await waitFor(() =>
    [...document.querySelectorAll('button')].some(
      (b) => b.textContent === 'Approve',
    ),
  )
  expect(document.body.textContent).not.toContain('Added to the canvas')
})

test('a surface-wide menu leaves drafts, fields, links, media, selections and text to the browser', () => {
  const host = document.createElement('div')
  host.innerHTML = `
    <section data-chrome><div data-pad></div>
      <div contenteditable="true"><p data-draft>half a thought</p></div>
      <input data-field /><a href="/x" data-link><span data-link-text>link</span></a>
      <img data-img alt="" /><p data-text>An answer paragraph.</p>
      <button data-button>Send</button>
    </section>`
  document.body.append(host)
  const at = (name: string) => host.querySelector(`[data-${name}]`)!
  for (const name of ['draft', 'field', 'link-text', 'img', 'text'])
    expect([name, keepsBrowserMenu(at(name))]).toEqual([name, true])
  for (const name of ['chrome', 'pad', 'button'])
    expect([name, keepsBrowserMenu(at(name))]).toEqual([name, false])
  // A selection to copy keeps the browser menu even over chrome.
  const range = document.createRange()
  range.selectNodeContents(at('text'))
  window.getSelection()!.removeAllRanges()
  window.getSelection()!.addRange(range)
  expect(keepsBrowserMenu(at('pad'))).toBe(true)
  window.getSelection()!.removeAllRanges()
  host.remove()
})
