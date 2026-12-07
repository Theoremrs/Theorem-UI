// SOURCING: the register's own hooks (records/queries useRecords, useCreateRecord) for the Task class's rows and its new records, useOpenObject (objects/object-actions) to open a task, the tasks lib (notes-index/tasks) for complete_task; a note's tasks are the Task rows whose `source` names it
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useOpenObject } from '@/components/objects/object-actions'
import { recordItemId } from '@/components/records/model'
import {
  flattenRows,
  useCreateRecord,
  useDataModel,
  useRecords,
  useUpdateRecord,
} from '@/components/records/queries'
import type { ObjectType } from '@/components/records/contract'
import {
  isTaskType,
  statusLabels,
  sourceRef,
  taskOf,
  useCompleteTask,
} from '@/lib/theorem/notes-index/tasks'
import type { TaskView } from '@/lib/theorem/notes-index/tasks'
import type { TaskLiveHost } from './task-live-plugin'

const NO_TYPE = { object_type_id: '', node_label: '' } as ObjectType

/** The declared Task class, once the register has answered. */
export function useTaskType() {
  const model = useDataModel()
  return model.data?.objectTypes.find((t) => !t.retired && isTaskType(t))
}

/** Every Task, read once into the shapes the UI draws. */
export function useTasks() {
  const type = useTaskType()
  const rows = useRecords(type)
  const tasks = useMemo(
    () => (type ? flattenRows(rows.data).map((r) => taskOf(type, r)) : []),
    [type, rows.data],
  )
  return { type, tasks, isPending: rows.isPending && !!type }
}

/**
 * The host the editor's task plugin needs, for the note `documentId`:
 *
 *   const live = useTaskLive(documentId)
 *   // in the editor's plugin list:
 *   $prose(() => taskLivePlugin(live.host))
 *
 * `error` is the last refusal from Theorem, for the editor to show.
 */
export function useTaskLive(documentId: string | undefined) {
  const { type, tasks } = useTasks()
  const create = useCreateRecord(type ?? NO_TYPE)
  const complete = useCompleteTask(type ?? NO_TYPE)
  const update = useUpdateRecord(type ?? NO_TYPE)
  const open = useOpenObject()
  const [error, setError] = useState<unknown>()
  const byBlock = useMemo(
    () =>
      new Map(
        tasks.flatMap((t) =>
          t.source && t.source.documentId === documentId
            ? [[t.source.blockId, t] as const]
            : [],
        ),
      ),
    [tasks, documentId],
  )
  // The plugin is made once per editor; it reads the latest through these.
  const latest = useRef({
    byBlock,
    type,
    create,
    complete,
    update,
    open,
    documentId,
  })
  useLayoutEffect(() => {
    latest.current = {
      byBlock,
      type,
      create,
      complete,
      update,
      open,
      documentId,
    }
  })
  const listeners = useRef(new Set<() => void>())
  useEffect(() => {
    for (const listener of listeners.current) listener()
  }, [byBlock])

  const host = useMemo<TaskLiveHost>(
    () => ({
      taskFor: (blockId) => latest.current.byBlock.get(blockId),
      subscribe: (listener) => {
        listeners.current.add(listener)
        return () => void listeners.current.delete(listener)
      },
      // A done task is reopened by its status; anything else is completed
      // by the verb, which moves a recurring task on.
      toggle: (task: TaskView) => {
        const { complete: done, update: edit, type: t } = latest.current
        if (task.category === 'done')
          edit.mutate(
            {
              id: task.id,
              patch: { status: statusLabels(t, 'not_started')[0] },
            },
            { onError: setError },
          )
        else done.mutate({ id: task.id }, { onError: setError })
      },
      open: (task) => {
        const { type: t, open: go } = latest.current
        if (t) go(recordItemId(t, task.id))
      },
      convert: ({ text, blockId }) => {
        const { type: t, create: make, documentId: id } = latest.current
        if (!t || !id) return setError(new Error('There is no Task class.'))
        make.mutate(
          {
            [t.label_identifier_field]: text,
            status: 'To do',
            source: sourceRef(id, blockId),
          },
          { onError: setError },
        )
      },
    }),
    [],
  )
  return { host, error }
}
