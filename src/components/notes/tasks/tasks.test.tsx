// SOURCING: none — bun:test over happy-dom, the CRM's in-memory register (components/crm/fixture, with a Task class added) behind window.fetch and installFakeTheorem for the Files and reminders routes, and a real EditorView for the live task plugin. One test per acceptance ID: NP-TASK-02, NP-TASK-03, NP-TASK-04, NP-TASK-05, NP-TASK-06
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { Schema } from '@milkdown/kit/prose/model'
import { EditorState } from '@milkdown/kit/prose/state'
import { EditorView } from '@milkdown/kit/prose/view'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import type { ObjectType } from '@/components/records/contract'
import { matchesFilter } from '@/components/objects/views/query'
import type { ViewField } from '@/components/objects/views/query'
import type { ObjectEntry } from '@/lib/objects/library'
import {
  builtInTaskViews,
  followReminders,
  inboxFilter,
  reminderOf,
  TASK_VIEW_IDS,
  useNoteTasks,
  useTickNoteTask,
  taskOf,
  todayFilter,
} from '@/lib/theorem/notes-index/tasks'
import type { TaskView } from '@/lib/theorem/notes-index/tasks'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { OccurrenceLog, RecurrenceEditor } from './recurrence-editor'
import { buildRule, describeRule, parseRule } from './recurrence'
import { ReminderControl } from './reminders'
import { ContextTasks, DayTasks } from './task-list'
import { useNotesCommands } from '../commands/registry'
import { trackViews } from '../editor-plugins/editor-views'
import { useNotesWorkspace } from '../notes-workspace-state'
import { installTaskCommands } from './task-commands'
import { convertTodoCommand, taskLivePlugin } from './task-live-plugin'
import type { TaskLiveHost } from './task-live-plugin'
import { useTaskLive } from './use-task-live'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
const realFetch = window.fetch
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

const TASK_ID = 'objtype:demo:task'
const taskType: ObjectType = {
  object_type_id: TASK_ID,
  tenant_id: 'demo',
  name_singular: 'Task',
  name_plural: 'Tasks',
  label_singular: 'Task',
  label_plural: 'Tasks',
  node_label: 'Task',
  label_identifier_field: 'title',
  fields: [
    ['title', 'Title', { kind: 'text' }],
    [
      'status',
      'Status',
      { kind: 'enum', variants: ['To do', 'Doing', 'Done', 'Cancelled'] },
    ],
    ['priority', 'Priority', { kind: 'integer' }],
    ['date', 'Date', { kind: 'date' }],
    ['deadline', 'Deadline', { kind: 'date' }],
    [
      'context',
      'Context',
      {
        kind: 'relation',
        target_object_type_id: FIXTURE_TYPE.person,
        cardinality: 'many',
      },
    ],
    ['source', 'Source', { kind: 'text' }],
    ['recurrence', 'Repeat', { kind: 'text' }],
  ].map(([key, label, field_type]) => ({
    key: key as string,
    label: label as string,
    field_type: field_type as ObjectType['fields'][number]['field_type'],
    required: false,
    system: false,
  })),
  enforcement: 'warn',
  system: false,
  content_anchor: 'anchor:task:1',
}

let server: ReturnType<typeof createFixtureServer>
const seed = (input: Record<string, unknown>) =>
  server.handle({
    query: 'mutation { invokeRecordVerb }',
    variables: { objectTypeId: TASK_ID, verb: 'create_one', input },
  })
const verbs = (name: string) =>
  server.state.verbs.filter((v) => v.verb === name)

/** The register, with a Task class; complete_task and skip_occurrence are recorded and applied. */
function register() {
  server = createFixtureServer()
  server.state.types.push(taskType)
  const inner = fixtureFetch(server)
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname === '/graphql') {
      const raw =
        input instanceof Request
          ? await input.clone().text()
          : String(init?.body ?? '{}')
      const body = JSON.parse(raw) as {
        variables?: { verb?: string; input?: Record<string, unknown> }
      }
      const verb = body.variables?.verb
      if (verb === 'complete_task' || verb === 'skip_occurrence') {
        server.state.verbs.push({
          objectTypeId: TASK_ID,
          verb,
          input: body.variables?.input ?? {},
        })
        const node = server.state.nodes.find(
          (n) => n.id === body.variables?.input?.id,
        )
        if (node)
          node.properties.status =
            verb === 'complete_task' ? 'Done' : node.properties.status
        return Response.json({
          data: { invokeRecordVerb: { record: node } },
        })
      }
    }
    return inner(input, init)
  }) as typeof fetch
}
const typeOfServer = () =>
  server.state.types.find((t: ObjectType) => t.object_type_id === TASK_ID)!

const text = (container: HTMLElement) => container.textContent

// --------------------------------------------------------------- NP-TASK-03

const FIELDS: ViewField[] = [
  { key: 'date', label: 'Date', kind: 'date' },
  { key: 'status', label: 'Status', kind: 'choice' },
  { key: 'updated', label: 'Last updated', kind: 'date', virtual: true },
]
const NOW = new Date('2026-11-29T12:00:00')
const entry = (
  status: string | undefined,
  date: string | undefined,
  updated = '2026-11-01',
) =>
  ({
    ref: `record:Task/${status}${date}`,
    title: 't',
    cls: { label: 'Task' },
    updatedAt: new Date(`${updated}T10:00:00`).getTime(),
    record: { id: 'x', values: { status, date }, relations: {} },
  }) as unknown as ObjectEntry
const inInbox = (e: ObjectEntry) =>
  matchesFilter(e, inboxFilter(), FIELDS, { now: NOW })
const inToday = (e: ObjectEntry) =>
  matchesFilter(e, todayFilter(), FIELDS, { now: NOW })

test('NP-TASK-03: an undated task with no status is in Inbox; an overdue task is in Today; a task done today stays in Today until tomorrow', () => {
  expect(inInbox(entry(undefined, undefined))).toBe(true)
  expect(inInbox(entry('To do', undefined))).toBe(true)
  expect(inInbox(entry('Done', undefined))).toBe(false)
  expect(inInbox(entry('To do', '2026-11-30'))).toBe(false)

  expect(inToday(entry('To do', '2026-11-20'))).toBe(true)
  expect(inToday(entry('Doing', '2026-11-29'))).toBe(true)
  expect(inToday(entry('To do', '2026-12-02'))).toBe(false)
  expect(inToday(entry('To do', undefined))).toBe(false)
  // Done today stays, whatever its date; done earlier is gone; cancelled is gone.
  expect(inToday(entry('Done', '2026-11-20', '2026-11-29'))).toBe(true)
  expect(inToday(entry('Done', '2026-11-20', '2026-11-28'))).toBe(false)
  expect(inToday(entry('Cancelled', '2026-11-20', '2026-11-01'))).toBe(false)
  // The next day, what was done today has left Today.
  expect(
    matchesFilter(
      entry('Done', '2026-11-29', '2026-11-29'),
      todayFilter(),
      FIELDS,
      {
        now: new Date('2026-11-30T09:00:00'),
      },
    ),
  ).toBe(false)
})

test('NP-TASK-03: the class page lists Inbox and Today as pinned views, and a view Theorem saved under the same name wins', () => {
  const cls = { id: 'task', type: taskType, native: undefined } as never
  const views = builtInTaskViews(cls)
  expect(views.map((v) => v.id)).toEqual([
    TASK_VIEW_IDS.inbox,
    TASK_VIEW_IDS.today,
  ])
  expect(views.every((v) => v.query.pinnedTo?.includes('task'))).toBe(true)
  const saved = { id: 'mine', title: 'inbox', query: views[0]!.query }
  expect(builtInTaskViews(cls, [saved]).map((v) => v.id)).toEqual([
    'mine',
    TASK_VIEW_IDS.today,
  ])
  expect(
    builtInTaskViews({
      ...(cls as object),
      type: { name_singular: 'Person' },
    } as never),
  ).toEqual([])
})

// --------------------------------------------------------------- NP-TASK-04

beforeEach(register)

test("NP-TASK-04: a task dated today shows in today's note, and a context object lists its tasks", async () => {
  seed({ title: 'Call Rosa', status: 'To do', date: '2026-11-29' })
  seed({ title: 'Pay kiln', status: 'Done', date: '2026-11-29' })
  seed({ title: 'Later', status: 'To do', date: '2026-12-01' })
  seed({ title: 'Brief Noor', status: 'To do', context: ['person:noor'] })
  const day = await mountAt('/', () => (
    <DayTasks date={new Date('2026-11-29T12:00:00')} />
  ))
  await waitFor(() => text(day.container).includes('Call Rosa'))
  expect(text(day.container)).toContain('Pay kiln')
  expect(text(day.container)).not.toContain('Later')
  expect(text(day.container)).not.toContain('Brief Noor')
  await cleanup()
  const context = await mountAt('/', () => (
    <ContextTasks recordId="person:noor" />
  ))
  await waitFor(() => text(context.container).includes('Brief Noor'))
  expect(text(context.container)).not.toContain('Call Rosa')
})

// --------------------------------------------------------------- NP-TASK-02

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    bullet_list: {
      group: 'block',
      content: 'list_item+',
      toDOM: () => ['ul', 0],
    },
    list_item: {
      content: 'paragraph',
      attrs: { checked: { default: null } },
      toDOM: () => ['li', 0],
    },
    text: {},
  },
})
const todo = (value: string, checked: boolean | null = false) =>
  schema.node('list_item', { checked }, [
    schema.node('paragraph', null, [schema.text(value)]),
  ])
const mount = (items: string[], host: TaskLiveHost) => {
  const dom = document.createElement('div')
  document.body.append(dom)
  const view: EditorView = new EditorView(dom, {
    state: EditorState.create({
      doc: schema.node('doc', null, [
        schema.node(
          'bullet_list',
          null,
          items.map((i) => todo(i)),
        ),
      ]),
      plugins: [taskLivePlugin(host)],
    }),
    dispatchTransaction: (tr) => view.updateState(view.state.apply(tr)),
  })
  return view
}
const doing: TaskView = {
  id: 'task:1',
  title: 'call Rosa',
  status: 'Doing',
  category: 'in_progress',
  priority: 3,
  date: '2026-11-30',
  deadline: '2026-12-05',
  context: [],
  occurrences: [],
}

test('NP-TASK-02: a converted to-do shows its task live in the note, with status, priority, date and deadline, and ticking it completes the task', () => {
  const toggled: string[] = []
  const view = mount(['call Rosa ^abc123', 'plain to-do'], {
    taskFor: (id) => (id === 'abc123' ? doing : undefined),
    subscribe: () => () => undefined,
    toggle: (t) => toggled.push(t.id),
    open: () => undefined,
    convert: () => undefined,
  })
  const live = view.dom.querySelectorAll('[data-task-live]')
  expect(live).toHaveLength(1)
  expect(live[0]!.textContent).toContain('Doing')
  expect(live[0]!.textContent).toContain('High')
  expect(live[0]!.textContent).toContain('2026-11-30')
  expect(live[0]!.textContent).toContain('Due 2026-12-05')
  live[0]!.querySelector<HTMLElement>('[aria-label="Complete task"]')!.click()
  expect(toggled).toEqual(['task:1'])
})

test('NP-TASK-02: converting a to-do gives its block an id and makes a Task whose source names that block', async () => {
  const converted: Array<{ text: string; blockId: string }> = []
  const view = mount(['call Rosa'], {
    taskFor: () => undefined,
    subscribe: () => () => undefined,
    toggle: () => undefined,
    open: () => undefined,
    convert: (t) => converted.push(t),
  })
  view.dispatch(
    view.state.tr.setSelection(
      (await import('@milkdown/kit/prose/state')).TextSelection.create(
        view.state.doc,
        4,
      ),
    ),
  )
  const host: TaskLiveHost = {
    taskFor: () => undefined,
    subscribe: () => () => undefined,
    toggle: () => undefined,
    open: () => undefined,
    convert: (t) => converted.push(t),
  }
  expect(convertTodoCommand(host)(view.state, view.dispatch)).toBe(true)
  const [made] = converted
  expect(made!.text).toBe('call Rosa')
  expect(made!.blockId).toMatch(/^[a-z0-9]{6}$/)
  expect(view.state.doc.textContent).toBe(`call Rosa ^${made!.blockId}`)

  // Through the hook: the record is created with the block as its source and
  // then shows live in the note.
  let live: ReturnType<typeof useTaskLive> | undefined
  function Probe() {
    live = useTaskLive('doc:note1')
    return null
  }
  await mountAt('/', () => <Probe />)
  await act(async () =>
    live!.host.convert({ text: 'call Rosa', blockId: 'k3x9ab' }),
  )
  await waitFor(() => verbs('create_one').length > 0)
  expect(verbs('create_one')[0]!.input).toMatchObject({
    title: 'call Rosa',
    status: 'To do',
    source: 'doc:doc:note1#^k3x9ab',
  })
  await waitFor(() => live!.host.taskFor('k3x9ab'))
})

test("NP-TASK-02: Convert to task is a Notes command that converts the to-do at the cursor of the active pane's editor", async () => {
  const { TextSelection } = await import('@milkdown/kit/prose/state')
  const converted: Array<{ text: string; blockId: string }> = []
  const host: TaskLiveHost = {
    taskFor: () => undefined,
    subscribe: () => () => undefined,
    toggle: () => undefined,
    open: () => undefined,
    convert: (t) => converted.push(t),
  }
  const pane = document.createElement('div')
  pane.dataset.notePane = 'note:doc1'
  document.body.append(pane)
  const view: EditorView = new EditorView(pane, {
    state: EditorState.create({
      doc: schema.node('doc', null, [
        schema.node('bullet_list', null, [todo('call Rosa')]),
      ]),
      plugins: [taskLivePlugin(host), trackViews()],
    }),
    dispatchTransaction: (tr) => view.updateState(view.state.apply(tr)),
  })
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)),
  )
  useNotesWorkspace.setState({ active: 'note:doc1' })
  installTaskCommands()
  const command = useNotesCommands.getState().commands.get('notes.convert-todo')
  expect(command?.label).toBe('Convert to task')
  expect(command!.run({ queryClient: new QueryClient() })).toBe(true)
  expect(converted).toHaveLength(1)
  expect(converted[0]!.text).toBe('call Rosa')
  expect(view.state.doc.textContent).toBe(`call Rosa ^${converted[0]!.blockId}`)
  // With no active editor the command does nothing.
  useNotesWorkspace.setState({ active: undefined })
  expect(command!.run({ queryClient: new QueryClient() })).toBe(false)
  view.destroy()
  pane.remove()
})

// --------------------------------------------------------------- NP-TASK-05

test('NP-TASK-05: the recurrence editor writes the RRULE, and the occurrence log lists what was completed and skipped, with the verbs for the next one', async () => {
  expect(buildRule({ freq: 'WEEKLY', interval: 1, days: ['MO'] })).toBe(
    'FREQ=WEEKLY;BYDAY=MO',
  )
  expect(parseRule('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=4')).toEqual(
    {
      freq: 'WEEKLY',
      interval: 2,
      days: ['MO', 'WE'],
      count: 4,
    },
  )
  expect(parseRule('FREQ=WEEKLY;BYSETPOS=1')).toBeUndefined()
  expect(describeRule(parseRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO')!)).toBe(
    'Every 2 weeks on Mon',
  )

  const rules: Array<string | undefined> = []
  const editor = await render(
    <RecurrenceEditor onChange={(r) => rules.push(r)} />,
  )
  await click(editor.container.querySelector('button')!)
  expect(rules.at(-1)).toBe('FREQ=WEEKLY')
  await click(
    [...editor.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Mo',
    )!,
  )
  expect(rules.at(-1)).toBe('FREQ=WEEKLY;BYDAY=MO')
  await cleanup()

  seed({
    title: 'Water the kiln plants',
    status: 'To do',
    date: '2026-12-07',
    recurrence: 'FREQ=WEEKLY;BYDAY=MO',
    occurrences: [
      { date: '2026-11-23', outcome: 'done', at: '2026-11-23T08:00:00Z' },
      { date: '2026-11-30', outcome: 'skipped' },
    ],
  })
  const row = server.state.nodes.find(
    (n) => n.properties.title === 'Water the kiln plants',
  )!
  const task = taskOf(typeOfServer(), {
    id: row.id,
    values: row.properties,
    relations: {},
  })
  expect(task.occurrences).toHaveLength(2)
  const log = await mountAt('/', () => (
    <OccurrenceLog task={task} type={typeOfServer()} />
  ))
  const items = [
    ...log.container.querySelectorAll('[aria-label="Occurrence log"] li'),
  ]
  expect(items.map((li) => li.textContent)).toEqual([
    '2026-11-30Skipped',
    '2026-11-23Done',
  ])
  await click(
    [...log.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Complete',
    )!,
  )
  await click(
    [...log.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Excuse',
    )!,
  )
  await waitFor(() => verbs('skip_occurrence').length > 0)
  expect(verbs('complete_task')[0]!.input.id).toBe(row.id)
  expect(verbs('skip_occurrence')[0]!.input).toMatchObject({
    id: row.id,
    outcome: 'excused',
  })
})

// --------------------------------------------------------------- NP-TASK-06

const reminderClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

/** The wire carries reminder times as milliseconds since the epoch. */
const DUE_AT = Date.UTC(2026, 11, 5, 9)

test("NP-TASK-06: a reminder set earlier shows as Cancel reminder after a reload, from the object's reminders", async () => {
  const sent: string[] = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/reminders/v1/reminders': (_p, request) => {
      expect(new URL(request.url).searchParams.get('object_id')).toBe('task:1')
      return {
        reminders: [
          {
            id: 'rem-9',
            object_id: 'task:1',
            field: 'deadline',
            at: DUE_AT,
          },
        ],
      }
    },
    'DELETE /api/reminders/v1/reminders/:id': (p) => {
      sent.push(p.id!)
      return new Response(null, { status: 204 })
    },
  })
  try {
    // A fresh client: nothing remembered in the page.
    const view = await render(
      <QueryClientProvider client={reminderClient()}>
        <ReminderControl
          objectId="task:1"
          field="deadline"
          label="Deadline"
          value="2026-12-05T10:00:00Z"
        />
      </QueryClientProvider>,
    )
    await click(
      await waitFor(() => buttonNamed(view.container, 'Cancel reminder')),
    )
    await waitFor(() => sent.length === 1)
    expect(sent).toEqual(['rem-9'])
    await waitFor(() => buttonNamed(view.container, 'Remind me'))
  } finally {
    restore()
  }
})

test('NP-TASK-06: a reminder is set on a date-time property and cancelled, and reminder.due on the Files events feed reaches the app', async () => {
  const sent: Array<{ method: string; path: string; body?: unknown }> = []
  const feed = [
    {
      type: 'deleted',
      position: 8,
      actorId: 'u',
      entryId: 'doc:a',
      path: 'a.md',
    },
    {
      type: 'reminder.due',
      position: 9,
      reminderId: 'rem-1',
      objectId: 'task:1',
      field: 'deadline',
      at: DUE_AT,
    },
  ] as const
  let served = false
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/reminders/v1/reminders': () => ({ reminders: [] }),
    'POST /api/reminders/v1/reminders': async (_p, request) => {
      const body = await request.json()
      sent.push({ method: 'POST', path: 'reminders', body })
      return { id: 'rem-1', ...(body as object) }
    },
    'DELETE /api/reminders/v1/reminders/:id': (p) => {
      sent.push({ method: 'DELETE', path: p.id! })
      return new Response(null, { status: 204 })
    },
    'GET /api/files/v1/vault': () => ({ position: 7 }),
    'GET /api/files/v1/events': async () => {
      if (served) await new Promise((r) => setTimeout(r, 200))
      served = true
      return { position: 8, events: feed, resync: false }
    },
  })
  try {
    const view = await render(
      <QueryClientProvider client={reminderClient()}>
        <ReminderControl
          objectId="task:1"
          field="deadline"
          label="Deadline"
          value="2026-12-05T10:00:00Z"
        />
      </QueryClientProvider>,
    )
    const select = view.container.querySelector('select')!
    await act(async () => {
      select.value = '60'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await click(
      [...view.container.querySelectorAll('button')].find(
        (b) => b.textContent === 'Remind me',
      )!,
    )
    await waitFor(() => sent.length === 1)
    expect(sent[0]!.body).toEqual({
      object_id: 'task:1',
      field: 'deadline',
      at: DUE_AT,
    })
    await click(
      await waitFor(() =>
        [...view.container.querySelectorAll('button')].find(
          (b) => b.textContent === 'Cancel reminder',
        ),
      ),
    )
    await waitFor(() => sent.length === 2)
    expect(sent[1]).toEqual({ method: 'DELETE', path: 'rem-1' })

    expect(reminderOf(feed[0])).toBeUndefined()
    const due: unknown[] = []
    const stop = new AbortController()
    void followReminders((d) => {
      due.push(d)
      stop.abort()
    }, stop.signal)
    await waitFor(() => due.length > 0)
    expect(due[0]).toEqual({
      objectId: 'task:1',
      field: 'deadline',
      at: DUE_AT,
    })
  } finally {
    restore()
  }
})

// --------------------------------------------------------------- NP-TASK-01

test("NP-TASK-01: the open checkbox items of every note are listed from the index, and ticking one posts its line with the note's current hash", async () => {
  const ticks: unknown[] = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/files/v1/tasks': (_p, request) => {
      expect(new URL(request.url).searchParams.get('status')).toBe('open')
      return {
        tasks: [
          {
            path: 'Inbox.md',
            entryId: 'doc:1',
            line: 4,
            text: 'call Rosa',
            status: ' ',
          },
        ],
      }
    },
    'POST /api/files/v1/tasks/status': async (_p, request) => {
      ticks.push(await request.json())
      return {
        schema: 'theorem-files/1',
        path: 'Inbox.md',
        contentHash: 'h2',
        merged: false,
      }
    },
  })
  try {
    let tick: ReturnType<typeof useTickNoteTask> | undefined
    let listed: ReturnType<typeof useNoteTasks> | undefined
    function Probe() {
      listed = useNoteTasks('open')
      tick = useTickNoteTask({
        readText: async () => ({ text: '- [ ] call Rosa', hash: 'h1' }),
      } as never)
      return null
    }
    await mountAt('/', () => <Probe />)
    await waitFor(() => listed!.data?.length)
    expect(listed!.data![0]!.text).toBe('call Rosa')
    await act(async () => tick!.mutate(listed!.data![0]!))
    await waitFor(() => ticks.length > 0)
    expect(ticks[0]).toEqual({
      schema: 'theorem-files/1',
      path: 'Inbox.md',
      line: 4,
      status: 'x',
      expectedHash: 'h1',
    })
  } finally {
    restore()
  }
})
