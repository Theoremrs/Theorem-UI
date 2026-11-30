// SOURCING: ui/button, the register's useUpdateRecord for the rule and for reopening; the editor and log are this folder's (recurrence-editor); the Complete verb is the Task class's complete_task. NP-TASK-02, NP-TASK-05, NP-TASK-06
import type { ObjectType, RecordRow } from '@/components/records/contract'
import { useUpdateRecord } from '@/components/records/queries'
import { Button } from '@/components/ui/button'
import {
  statusLabels,
  taskOf,
  useCompleteTask,
} from '@/lib/theorem/notes-index/tasks'
import { OccurrenceLog, RecurrenceEditor } from './recurrence-editor'

/** A Task record's own controls: complete or reopen it, repeat it, and its log. */
export function TaskDetails({
  type,
  row,
}: {
  type: ObjectType
  row: RecordRow
}) {
  const task = taskOf(type, row)
  const complete = useCompleteTask(type)
  const update = useUpdateRecord(type)
  const done = task.category === 'done'
  return (
    <section aria-label="Task" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        {done ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              update.mutate({
                id: task.id,
                patch: { status: statusLabels(type, 'not_started')[0] },
              })
            }
          >
            Reopen
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={complete.isPending}
            onClick={() => complete.mutate({ id: task.id })}
          >
            Complete
          </Button>
        )}
      </div>
      <RecurrenceEditor
        value={task.recurrence}
        onChange={(rule) =>
          update.mutate({ id: task.id, patch: { recurrence: rule ?? null } })
        }
      />
      {(task.recurrence || task.occurrences.length > 0) && (
        <OccurrenceLog task={task} type={type} />
      )}
    </section>
  )
}
