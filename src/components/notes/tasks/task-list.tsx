// SOURCING: ui/button and ui/input, the repo's useOpenObject for opening a task, the register's useCreateRecord for a new task; the rows are the Task class's own records read through use-task-live. NP-TASK-04
import { useState } from 'react'
import { useOpenObject } from '@/components/objects/object-actions'
import { recordItemId } from '@/components/records/model'
import type { ObjectType } from '@/components/records/contract'
import { useCreateRecord } from '@/components/records/queries'
import { Input } from '@/components/ui/input'
import { describeError } from '@/lib/theorem/client'
import { dayKey } from '@/lib/theorem/notes-index/periodic'
import { useVaultClient } from '@/components/vault/vault-panels'
import {
  statusLabels,
  useCompleteTask,
  useNoteTasks,
  useTickNoteTask,
} from '@/lib/theorem/notes-index/tasks'
import type { TaskView } from '@/lib/theorem/notes-index/tasks'
import { cn } from '@/lib/utils'
import { useTasks } from './use-task-live'

/** Tasks as rows: a box that completes the task, its title, which opens it, and its date. */
export function TaskRows({
  type,
  tasks,
  label,
}: {
  type: ObjectType
  tasks: readonly TaskView[]
  label: string
}) {
  const complete = useCompleteTask(type)
  const open = useOpenObject()
  if (!tasks.length) return null
  return (
    <ul aria-label={label} className="flex flex-col">
      {tasks.map((task) => {
        const done = task.category === 'done' || task.category === 'cancelled'
        return (
          <li key={task.id} className="flex items-center gap-2 py-0.5 text-sm">
            <input
              type="checkbox"
              aria-label={`Complete ${task.title}`}
              checked={done}
              disabled={done || complete.isPending}
              onChange={() => complete.mutate({ id: task.id })}
            />
            <button
              type="button"
              onClick={() => open(recordItemId(type, task.id))}
              className={cn(
                'min-w-0 flex-1 truncate text-start outline-hidden hover:underline focus-visible:outline-2 focus-visible:outline-focus',
                done && 'text-ink-faint line-through',
              )}
            >
              {task.title}
            </button>
            {task.date && (
              <span className="text-xs text-ink-faint tabular-nums">
                {task.date}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** The tasks dated one day, done ones included: what a daily note lists. */
export function DayTasks({ date }: { date: Date }) {
  const { type, tasks } = useTasks()
  const day = dayKey(date)
  const dated = tasks.filter((t) => t.date === day)
  if (!type || !dated.length) return null
  return <TaskRows type={type} tasks={dated} label="Tasks dated this day" />
}

/** A context object's tasks, and a line to add one under it. */
export function ContextTasks({ recordId }: { recordId: string }) {
  const { type, tasks } = useTasks()
  const create = useCreateRecord(
    type ?? ({ object_type_id: '', node_label: '' } as ObjectType),
  )
  const [title, setTitle] = useState('')
  if (!type) return null
  const mine = tasks.filter((t) => t.context.includes(recordId))
  return (
    <section aria-label="Tasks" className="flex flex-col gap-1.5">
      <TaskRows type={type} tasks={mine} label="Tasks of this object" />
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const name = title.trim()
          if (!name) return
          create.mutate(
            {
              [type.label_identifier_field]: name,
              status: statusLabels(type, 'not_started')[0],
              context: [recordId],
            },
            { onSuccess: () => setTitle('') },
          )
        }}
      >
        <Input
          aria-label="New task"
          placeholder="Add a task"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </form>
      {create.error != null && (
        <p role="alert" className="text-sm wrap-anywhere text-error-ink">
          {describeError(create.error)}
        </p>
      )}
    </section>
  )
}

/** Every open `- [ ]` item of every note; ticking one writes the note. */
export function OpenTasks() {
  const tasks = useNoteTasks('open')
  const tick = useTickNoteTask(useVaultClient())
  const items = tasks.data ?? []
  if (!items.length) return null
  return (
    <ul aria-label="Open tasks" className="flex flex-col">
      {items.map((task) => (
        <li
          key={`${task.path}:${task.line}`}
          className="flex items-center gap-2 py-0.5 text-sm"
        >
          <input
            type="checkbox"
            aria-label={`Complete ${task.text}`}
            checked={false}
            disabled={tick.isPending}
            onChange={() => tick.mutate(task)}
          />
          <span className="min-w-0 flex-1 truncate">{task.text}</span>
          {task.due && <span className="text-ink-muted">{task.due}</span>}
        </li>
      ))}
    </ul>
  )
}
