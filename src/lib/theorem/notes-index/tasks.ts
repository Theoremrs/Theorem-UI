// SOURCING: the register's record verbs (components/records/api invokeRecordVerb, for the Task class's complete_task and skip_occurrence), theoremJson (lib/theorem/passthrough) for the reminders route the SDK does not cover yet, the SDK's files client for the `reminder.due` feed (events) and the checkbox items of every note (tasks, taskStatus), the library's filter model (lib/objects/views FilterGroup, evaluated by objects/views/query) for Inbox and Today, @tanstack/react-query. Contract: docs/plans/notes-port/contracts.md, "Tasks (NP-TASK-02 ...)".
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { invokeRecordVerb } from '@/components/records/api'
import type { ObjectType, RecordRow } from '@/components/records/contract'
import { recordKeys } from '@/components/records/queries'
import type { ObjectClass } from '@/lib/objects/classes'
import { defaultLibraryQuery } from '@/lib/objects/views'
import type { FilterGroup, SavedView } from '@/lib/objects/views'
import { mutate, theorem } from '@/lib/theorem/client'
import type { Theorem } from '@/lib/theorem/client'
import { theoremJson } from '@/lib/theorem/passthrough'
import type { WorkspaceClient } from '@/lib/workspace/types'

export const TASK_CATEGORIES = [
  'not_started',
  'in_progress',
  'done',
  'cancelled',
] as const
export type TaskCategory = (typeof TASK_CATEGORIES)[number]

/** The labels a Task class ships with, in each category (the contract's defaults). */
export const DEFAULT_STATUS_LABELS: ReadonlyArray<{
  label: string
  category: TaskCategory
}> = [
  { label: 'To do', category: 'not_started' },
  { label: 'Doing', category: 'in_progress' },
  { label: 'Done', category: 'done' },
  { label: 'Cancelled', category: 'cancelled' },
]

export const PRIORITIES = [
  { value: 0, label: 'None' },
  { value: 1, label: 'Low' },
  { value: 2, label: 'Medium' },
  { value: 3, label: 'High' },
] as const

export type Outcome = 'done' | 'skipped' | 'excused'
export type Occurrence = { date: string; outcome: Outcome; at?: string }

/** A Task record's fields, read once, in the shapes the UI uses. */
export type TaskView = {
  id: string
  title: string
  status: string
  category: TaskCategory
  priority: number
  date?: string
  deadline?: string
  context: string[]
  source?: { documentId: string; blockId: string }
  recurrence?: string
  occurrences: Occurrence[]
  document?: string
}

export const isTaskType = (type: Pick<ObjectType, 'name_singular'>) =>
  type.name_singular.toLowerCase() === 'task'

/** The labels of a category, from the class's own `status` choices when it declares them. */
export function statusLabels(
  type: Pick<ObjectType, 'fields'> | undefined,
  category: TaskCategory,
): string[] {
  const declared = type?.fields.find((f) => f.key === 'status')?.field_type
  const known =
    declared?.kind === 'enum'
      ? declared.variants.filter((v) => categoryOfLabel(v) === category)
      : []
  return known.length
    ? known
    : DEFAULT_STATUS_LABELS.filter((l) => l.category === category).map(
        (l) => l.label,
      )
}

/** Which category a label is in; a label the class added counts as not started. */
export function categoryOfLabel(label: string): TaskCategory {
  const lower = label.trim().toLowerCase()
  const known = DEFAULT_STATUS_LABELS.find(
    (l) => l.label.toLowerCase() === lower,
  )
  if (known) return known.category
  if (/^(done|complete|completed|finished)$/.test(lower)) return 'done'
  if (/^(cancel|cancelled|canceled|dropped|won't do)$/.test(lower))
    return 'cancelled'
  if (/^(doing|in progress|started|active)$/.test(lower)) return 'in_progress'
  return 'not_started'
}

/** `doc:<id>#^<block>`, the block a task was converted from. */
export const sourceRef = (documentId: string, blockId: string) =>
  `doc:${documentId}#^${blockId}`

export function parseSource(value: unknown) {
  const match = /^doc:([^#]+)#\^(.+)$/.exec(String(value ?? ''))
  return match ? { documentId: match[1]!, blockId: match[2]! } : undefined
}

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value : undefined
const list = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : typeof value === 'string' && value
      ? [value]
      : []

function occurrencesOf(value: unknown): Occurrence[] {
  const raw = typeof value === 'string' ? safeJson(value) : value
  return (Array.isArray(raw) ? raw : []).flatMap((item) => {
    const entry = item as Partial<Occurrence> | null
    return entry && typeof entry.date === 'string' && entry.outcome
      ? [{ date: entry.date, outcome: entry.outcome, at: entry.at }]
      : []
  })
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

export function taskOf(type: ObjectType, row: RecordRow): TaskView {
  const v = row.values
  const status = text(v.status) ?? DEFAULT_STATUS_LABELS[0]!.label
  return {
    id: row.id,
    title: String(v[type.label_identifier_field] ?? '') || 'Untitled task',
    status,
    category: categoryOfLabel(status),
    priority: Number(v.priority ?? 0) || 0,
    date: text(v.date),
    deadline: text(v.deadline),
    context: [...list(v.context), ...(row.relations.context ?? [])],
    source: parseSource(v.source),
    recurrence: text(v.recurrence),
    occurrences: occurrencesOf(v.occurrences),
    document: text(v.body),
  }
}

// -------------------------------------------------------------- the verbs

const refresh = (client: ReturnType<typeof useQueryClient>, type: ObjectType) =>
  Promise.all([
    client.invalidateQueries({ queryKey: recordKeys.rows(type.node_label) }),
    client.invalidateQueries({ queryKey: ['theorem', 'records', 'record'] }),
  ])

/** Ticks a task: it is done, or, if it recurs, its dates move on and the occurrence is logged. */
export function useCompleteTask(type: ObjectType) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, at }: { id: string; at?: string }) =>
      invokeRecordVerb(type.object_type_id, 'complete_task', {
        id,
        at: at ?? new Date().toISOString(),
      }),
    onSettled: () => refresh(client, type),
  })
}

/** Skips or excuses the current occurrence of a recurring task. */
export function useSkipOccurrence(type: ObjectType) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      outcome,
    }: {
      id: string
      outcome: 'skipped' | 'excused'
    }) =>
      invokeRecordVerb(type.object_type_id, 'skip_occurrence', { id, outcome }),
    onSettled: () => refresh(client, type),
  })
}

// ----------------------------------------------------------- reminders

const REMINDERS = '/api/reminders/v1/reminders'
export type Reminder = {
  id: string
  object_id: string
  field: string
  at: string
}

/** A reminder on one date-time field of an object; completing or retiring the object cancels it. */
export const createReminder = (input: {
  object_id: string
  field: string
  at: string
}) =>
  mutate((headers) =>
    theoremJson<Reminder>(REMINDERS, { method: 'POST', headers, body: input }),
  )

export const remindersKey = (objectId: string) =>
  ['theorem', 'reminders', objectId] as const

/** The reminders set on one object (GET /api/reminders/v1/reminders?object_id=). */
export const useObjectReminders = (objectId: string) =>
  useQuery({
    queryKey: remindersKey(objectId),
    queryFn: async () =>
      (
        await theoremJson<{ reminders: Reminder[] }>(
          `${REMINDERS}?object_id=${encodeURIComponent(objectId)}`,
        )
      ).reminders,
    staleTime: 30_000,
  })

export const cancelReminder = (id: string) =>
  mutate((headers) =>
    theoremJson<void>(`${REMINDERS}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    }),
  )

/** What a `reminder.due` event on the Files feed carries. */
export type ReminderDue = { object_id: string; field: string; at: string }

type FeedEvent = { type?: string } & Partial<ReminderDue> & {
    payload?: Partial<ReminderDue>
  }

/** The reminder a feed event announces, when it is a `reminder.due`. */
export function reminderOf(event: unknown): ReminderDue | undefined {
  const e = event as FeedEvent | null
  if (e?.type !== 'reminder.due') return undefined
  const body = { ...e, ...e.payload }
  return typeof body.object_id === 'string'
    ? { object_id: body.object_id, field: body.field ?? '', at: body.at ?? '' }
    : undefined
}

const SCHEMA = 'theorem-files/1'
const WAIT_MS = 25_000

/**
 * Follows the Files events feed from now and reports each `reminder.due`.
 * It keeps its own position, so it runs beside the workspace's own loop.
 */
export async function followReminders(
  onDue: (due: ReminderDue) => void,
  signal: AbortSignal,
) {
  let position: number | undefined
  while (!signal.aborted) {
    try {
      if (position === undefined)
        position = Number(
          (
            await theorem().files.vault(
              { schema: SCHEMA },
              { abortSignal: signal },
            )
          ).position,
        )
      const page = await theorem().files.events(
        { schema: SCHEMA, after: position, waitMs: WAIT_MS },
        { abortSignal: signal },
      )
      position = Number(page.position)
      for (const event of page.events) {
        const due = reminderOf(event)
        if (due) onDue(due)
      }
    } catch (error) {
      // An aborted read throws AbortError: the follower was stopped.
      if (error instanceof DOMException && error.name === 'AbortError') return
      position = undefined
      await new Promise((resolve) => setTimeout(resolve, 5_000))
    }
  }
}

// ------------------------------------------------------- Inbox and Today

const is = (field: string, value: string) =>
  ({ kind: 'condition', field, op: 'is', value }) as const
const isNot = (field: string, value: string) =>
  ({ kind: 'condition', field, op: 'is_not', value }) as const
const and = (...items: FilterGroup['items']): FilterGroup => ({
  kind: 'group',
  op: 'and',
  items,
})
const or = (...items: FilterGroup['items']): FilterGroup => ({
  kind: 'group',
  op: 'or',
  items,
})

/** Inbox: no date, and no status or one in the not-started category. */
export const inboxFilter = (type?: Pick<ObjectType, 'fields'>): FilterGroup =>
  and(
    { kind: 'condition', field: 'date', op: 'empty' },
    or(
      { kind: 'condition', field: 'status', op: 'empty' },
      ...statusLabels(type, 'not_started').map((l) => is('status', l)),
    ),
  )

/**
 * Today: dated today or earlier and still open, plus what was completed
 * today, which stays until tomorrow.
 */
export const todayFilter = (type?: Pick<ObjectType, 'fields'>): FilterGroup => {
  const closed = [
    ...statusLabels(type, 'done'),
    ...statusLabels(type, 'cancelled'),
  ]
  return or(
    and(
      { kind: 'condition', field: 'date', op: 'lte', value: 'today' },
      ...closed.map((l) => isNot('status', l)),
    ),
    and(or(...statusLabels(type, 'done').map((l) => is('status', l))), {
      kind: 'condition',
      field: 'updated',
      op: 'is',
      value: 'today',
    }),
  )
}

export const TASK_VIEW_IDS = {
  inbox: 'builtin:task-inbox',
  today: 'builtin:task-today',
} as const

/**
 * The two built-in views on the Task class, pinned to it so its page lists
 * them as tabs. A view of the same title that Theorem already saved wins.
 */
export function builtInTaskViews(
  cls: Pick<ObjectClass, 'id' | 'type' | 'native'> | undefined,
  saved: readonly SavedView[] = [],
): SavedView[] {
  if (!cls || cls.native || !isTaskType(cls.type)) return [...saved]
  const make = (id: string, title: string, filter: FilterGroup): SavedView => ({
    id,
    title,
    query: {
      ...defaultLibraryQuery(`class:${cls.id}`),
      layout: 'list',
      filter,
      pinnedTo: [cls.id],
    },
  })
  const kept = new Set(saved.map((v) => v.title.toLowerCase()))
  return [
    ...saved,
    ...[
      make(TASK_VIEW_IDS.inbox, 'Inbox', inboxFilter(cls.type)),
      make(TASK_VIEW_IDS.today, 'Today', todayFilter(cls.type)),
    ].filter((v) => !kept.has(v.title.toLowerCase())),
  ]
}

// ------------------------------------------- checkbox items across notes

const FILES_SCHEMA = 'theorem-files/1'

/**
 * One `- [ ]` item of a note as the Files index lists it (NP-TASK-01); its
 * `status` is the checkbox character, a space while it is open.
 */
export type NoteTask = Omit<Theorem.FilesTask, 'line'> & { line: number }

export type NoteTaskScope = 'open' | 'done' | 'all'

export const noteTasksKey = ['theorem', 'files', 'tasks'] as const

/** The checkbox items of every note, from the index. */
export const fetchNoteTasks = (status: NoteTaskScope = 'open') =>
  theorem()
    .files.tasks({ schema: FILES_SCHEMA, status })
    .then((page) =>
      page.tasks.map((task): NoteTask => ({
        ...task,
        line: Number(task.line),
      })),
    )

export const useNoteTasks = (status: NoteTaskScope = 'open') =>
  useQuery({
    queryKey: [...noteTasksKey, status],
    queryFn: () => fetchNoteTasks(status),
    staleTime: 5_000,
  })

/** Sets one item's checkbox through a merged revision of its note; the receipt carries the note's new hash. */
export const setNoteTaskStatus = (input: {
  path: string
  line: number
  status: string
  expectedHash: string
}) =>
  mutate((headers) =>
    theorem().files.taskStatus({ ...headers, schema: FILES_SCHEMA, ...input }),
  )

/** Ticks an item in its note; the hash it must match is the note's as read just now. */
export function useTickNoteTask(client: WorkspaceClient | undefined) {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: async (task: NoteTask) => {
      if (!client) throw new Error('No folder is open.')
      const { hash } = await client.readText(task.path)
      return setNoteTaskStatus({
        path: task.path,
        line: task.line,
        status: task.status === ' ' ? 'x' : ' ',
        expectedHash: hash,
      })
    },
    onSettled: () => queries.invalidateQueries({ queryKey: noteTasksKey }),
  })
}
