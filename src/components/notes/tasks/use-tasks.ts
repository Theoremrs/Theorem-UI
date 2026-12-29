// SOURCING: the register's own hooks (records/queries useDataModel, useRecords) for the Task class and its rows
import { useMemo } from 'react'
import {
  flattenRows,
  useDataModel,
  useRecords,
} from '@/components/records/queries'
import { isTaskType, taskOf } from '@/lib/theorem/notes-index/tasks'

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
