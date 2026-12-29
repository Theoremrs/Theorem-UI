// SOURCING: Editorcn's `ActionContribution` (`group: 'structure'` for BlockHandle's grip menu),
// records/queries (`useCreateRecord`, `useUpdateRecord`) and notes/tasks/use-tasks (`useTasks`),
// lib/theorem/notes-index/tasks (`sourceRef`, `statusLabels`, `useCompleteTask`), ./page-task-lines (which
// line a task is made from), ./page-decorations (the chips drawn beside blocks) and objects/object-actions
// (`useOpenObject`).
import { blockView, checkedFlags, outline } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { Button, buttonVariants } from '@/components/ui/button'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type {
  ActionContribution,
  ActionDescriptor,
  ExecuteRequest,
  ExecuteResult,
  SelectionTarget,
} from 'editorjs-cn/controller'
import type { ObjectType } from '@/components/records/contract'
import { recordItemId } from '@/components/records/model'
import {
  useCreateRecord,
  useDeleteRecords,
  useUpdateRecord,
} from '@/components/records/queries'
import { useNotesWorkspace } from '../notes-workspace-state'
import { describeError } from '@/lib/theorem/client'
import {
  sourceRef,
  statusLabels,
  useCompleteTask,
} from '@/lib/theorem/notes-index/tasks'
import type { TaskView } from '@/lib/theorem/notes-index/tasks'
import { useTasks } from '../tasks/use-tasks'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'
import { useBlockDecorations } from './page-decorations'
import { isolateTaskLine, planTaskLine } from './page-task-lines'
import type { TaskLinePlan } from './page-task-lines'

const NO_TYPE = { object_type_id: '', node_label: '' } as ObjectType

export interface TaskDeps {
  readonly tasks?: readonly TaskView[]
  readonly createTask?: (input: {
    title: string
    checked: boolean
    source: string
  }) => Promise<string | void>
  readonly deleteTask?: (taskId: string) => Promise<void>
  readonly toggleTask?: (task: TaskView, nextDone: boolean) => Promise<void>
  readonly openTask?: (task: TaskView) => void
  /** Points a task at the block's new home, `source` being `sourceRef(document, block)`. */
  readonly relinkTask?: (task: TaskView, source: string) => Promise<void>
}

/**
 * Moves the tasks whose source is one of `blockIds` of `documentId` to the same blocks in `toDocumentId`:
 * a block that moves keeps its id, so the task follows it instead of pointing at a trashed block.
 */
export function useTaskRelink(
  documentId: string,
  deps?: Pick<TaskDeps, 'tasks' | 'relinkTask'>,
): (blocks: ReadonlyMap<string, string>, toDocumentId: string) => Promise<void> {
  const { type, tasks: liveTasks } = useTasks()
  const { mutateAsync } = useUpdateRecord(type ?? NO_TYPE)
  const tasks = deps?.tasks ?? liveTasks
  const relink =
    deps?.relinkTask ??
    ((task: TaskView, source: string) =>
      mutateAsync({ id: task.id, patch: { source } }).then(() => undefined))
  // `blocks` says which block each moved block's id names in the other note: a task follows the block it
  // was really written as, not the id it had here.
  return async (blocks, toDocumentId) => {
    const owned = tasks.filter(
      (task) =>
        task.source?.documentId === documentId && blocks.has(task.source.blockId),
    )
    await Promise.all(
      owned.map((task) =>
        relink(task, sourceRef(toDocumentId, blocks.get(task.source!.blockId)!)),
      ),
    )
  }
}

/** The block and offset a selection names, with no read of the page; null when it names none. */
function locationOf(
  target: SelectionTarget | null,
): { blockId: string; offset: number } | null {
  if (target?.kind === 'caret') {
    return { blockId: target.at.blockId, offset: target.at.offset }
  }
  if (target?.kind === 'range') {
    return { blockId: target.start.blockId, offset: target.start.offset }
  }
  if (target?.kind === 'block' && target.blockIds[0]) {
    return { blockId: target.blockIds[0], offset: 0 }
  }
  return null
}

/** The place a task is made from: the selection's, else the start of the page (the one read of its outline). */
function targetBlockAndOffset(
  doc: PageDocument,
  target: SelectionTarget | null,
): { blockId: string; offset: number } | null {
  const named = locationOf(target)
  if (named) return named
  const first = outline(doc).ordered[0]?.[0]
  return first ? { blockId: first, offset: 0 } : null
}

/** The flags `view`'s block should hold for `task`: its first line's box says what the register says. */
function flagsFor(doc: PageDocument, blockId: string, done: boolean): boolean[] | null {
  if (!doc.blocks[blockId]) return null
  const view = blockView(doc, blockId)
  if (view.trashed || view.kind !== 'checklist') return null
  const flags = checkedFlags(view)
  if (flags[0] === done) return null
  const next = flags.length > 0 ? [...flags] : [false]
  next[0] = done
  return next
}

/** Every linked block whose box disagrees with its task's status, with the flags to write: one line changed. */
export function statusChanges(
  doc: PageDocument,
  byBlock: ReadonlyMap<string, TaskView>,
): Array<[string, boolean[]]> {
  const changes: Array<[string, boolean[]]> = []
  for (const [blockId, task] of byBlock) {
    const flags = flagsFor(doc, blockId, task.category === 'done')
    if (flags) changes.push([blockId, flags])
  }
  return changes
}

/** Tasks of this note whose line is no longer in it (joined into another block, or deleted). */
export function orphanedTasks(
  doc: PageDocument,
  byBlock: ReadonlyMap<string, TaskView>,
): TaskView[] {
  return [...byBlock].flatMap(([blockId, task]) =>
    !doc.blocks[blockId] || blockView(doc, blockId).trashed ? [task] : [],
  )
}

/** Writes the register's status into the page as no undo step: the person did not do it. */
function syncStatus(
  doc: NotePageDocument | null,
  byBlock: ReadonlyMap<string, TaskView>,
  editable: boolean,
): void {
  if (!doc || !editable || byBlock.size === 0) return
  const changes = statusChanges(doc.session.doc, byBlock)
  if (changes.length === 0) return
  doc.owner.edit('sync task status', (session) => {
    session.untracked(() => {
      for (const [blockId, flags] of changes) session.setChecked(blockId, flags)
    })
  })
}

/** Draws the status pill beside each linked block and takes away the ones whose task is gone. */
function drawChips(holder: HTMLElement, byBlock: ReadonlyMap<string, TaskView>): void {
  for (const stale of Array.from(
    holder.querySelectorAll<HTMLElement>('button.note-task-chip'),
  )) {
    const blockId = stale.dataset.taskBlock
    if (!blockId || !byBlock.has(blockId)) stale.remove()
  }
  for (const [blockId, task] of byBlock) {
    const blockEl = holder.querySelector<HTMLElement>(
      `.ce-block[data-id="${CSS.escape(blockId)}"]`,
    )
    if (!blockEl) continue
    const contentEl =
      blockEl.querySelector<HTMLElement>('.ce-block__content') ?? blockEl
    let chip = contentEl.querySelector<HTMLButtonElement>(
      `button.note-task-chip[data-task-block="${CSS.escape(blockId)}"]`,
    )
    if (!chip) {
      chip = document.createElement('button')
      chip.type = 'button'
      chip.dataset.pageAside = ''
      chip.className = buttonVariants({ variant: 'outline', size: 'xs', className: 'note-task-chip' })
      chip.dataset.taskBlock = blockId
      contentEl.append(chip)
    }
    chip.dataset.taskId = task.id
    chip.dataset.taskCategory = task.category
    chip.textContent = task.status
    chip.setAttribute('aria-label', `Open task: ${task.title} (${task.status})`)
  }
}

export function usePageTasks({
  documentId,
  editable,
  holderRef,
  documentRef,
  deps,
}: {
  documentId: string
  editable: boolean
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  /** No longer read: chips redraw when the editor draws a block, not when a revision is read at render. */
  revision?: string | undefined
  deps?: TaskDeps
}) {
  const { type, tasks: liveTasks } = useTasks()
  const create = useCreateRecord(type ?? NO_TYPE)
  const deleteRecords = useDeleteRecords(type ?? NO_TYPE)
  const complete = useCompleteTask(type ?? NO_TYPE)
  const update = useUpdateRecord(type ?? NO_TYPE)
  const [taskError, setTaskError] = useState<string>()
  const [orphans, setOrphans] = useState<readonly TaskView[]>([])

  const tasks = deps?.tasks ?? liveTasks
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

  const latest = useRef({ byBlock, type, create, deleteRecords, complete, update, deps, editable })
  useLayoutEffect(() => {
    latest.current = { byBlock, type, create, deleteRecords, complete, update, deps, editable }
  })

  // Status from the register into the page, chips beside the blocks, and a notice for a task whose line left.
  const settle = useCallback(() => {
    const doc = documentRef.current
    syncStatus(doc, byBlock, editable)
    const holder = holderRef.current
    if (holder) drawChips(holder, byBlock)
    const lost = doc ? orphanedTasks(doc.session.doc, byBlock) : []
    setOrphans((was) =>
      was.length === lost.length && was.every((task, i) => task.id === lost[i]?.id)
        ? was
        : lost,
    )
  }, [byBlock, documentRef, editable, holderRef])
  useBlockDecorations(holderRef, settle)

  useTaskClicks(holderRef, documentRef, latest, setTaskError)

  const contribution = useConvertToTask({ documentId, holderRef, documentRef, latest, setTaskError })

  const openTask = (task: TaskView) => {
    if (deps?.openTask) deps.openTask(task)
    else if (type) {
      useNotesWorkspace.getState().open({ kind: 'record', key: recordItemId(type, task.id) })
    }
  }

  return {
    contribution,
    errorElement: (
      <>
        {taskError && (
          <p role="alert" className="text-xs text-error-ink">
            {taskError}
          </p>
        )}
        {orphans.map((task) => (
          <p key={task.id} role="status" className="text-xs text-ink-muted">
            The task “{task.title}” no longer has its line in this note.{' '}
            <Button type="button" variant="link" size="xs" className="h-auto p-0 underline" onClick={() => openTask(task)}>
              Open task
            </Button>
          </p>
        ))}
      </>
    ),
  }
}

/** What the hooks below read at the moment they run, kept current by usePageTasks. */
interface TaskLatest {
  readonly byBlock: ReadonlyMap<string, TaskView>
  readonly type: ObjectType | undefined
  readonly create: ReturnType<typeof useCreateRecord>
  readonly deleteRecords: ReturnType<typeof useDeleteRecords>
  readonly complete: ReturnType<typeof useCompleteTask>
  readonly update: ReturnType<typeof useUpdateRecord>
  readonly deps: TaskDeps | undefined
  readonly editable: boolean
}

/** Asks the register to make `task` done or not; resolves when it has, rejects with why not. */
async function setTaskDone(
  latest: TaskLatest,
  task: TaskView,
  done: boolean,
): Promise<void> {
  if (latest.deps?.toggleTask) return latest.deps.toggleTask(task, done)
  const type = latest.type
  if (!type) return
  if (done) {
    await latest.complete.mutateAsync({ id: task.id })
  } else {
    await latest.update.mutateAsync({
      id: task.id,
      patch: { status: statusLabels(type, 'not_started')[0] ?? 'To do' },
    })
  }
}

/** Puts a box back to what the register says, as no undo step. */
function showRegisterStatus(
  doc: NotePageDocument,
  blockId: string,
  task: TaskView,
): void {
  const flags = flagsFor(doc.session.doc, blockId, task.category === 'done')
  if (!flags) return
  doc.owner.edit('restore task status', (session) => {
    session.untracked(() => session.setChecked(blockId, flags))
  })
}

/** The chip of a linked block opens its task. */
function openChipTask(event: MouseEvent, latest: TaskLatest): void {
  const chip = (event.target as Element | null)?.closest<HTMLElement>(
    'button.note-task-chip[data-task-block]',
  )
  const task = chip?.dataset.taskBlock
    ? latest.byBlock.get(chip.dataset.taskBlock)
    : undefined
  if (!task) return
  event.preventDefault()
  event.stopPropagation()
  if (latest.deps?.openTask) latest.deps.openTask(task)
  else if (latest.type) {
    useNotesWorkspace.getState().open({ kind: 'record', key: recordItemId(latest.type, task.id) })
  }
}

/** The linked block and task a ticked box belongs to, with what the box now says; null when it is none. */
function tickedTask(
  event: Event,
  latest: TaskLatest,
): { blockId: string; task: TaskView; done: boolean } | null {
  const blockEl = (event.target as Element | null)?.closest<HTMLElement>('.ce-block[data-id]')
  const blockId = blockEl?.dataset.id
  const task = blockId ? latest.byBlock.get(blockId) : undefined
  const box = blockEl?.querySelector<HTMLElement>('.page-check')
  if (!blockId || !task || !box) return null
  const done = box.getAttribute('aria-checked') === 'true'
  return (task.category === 'done') === done ? null : { blockId, task, done }
}

/** The chip opens its task; ticking a linked box asks the register, and shows its answer when it refuses. */
function useTaskClicks(
  holderRef: RefObject<HTMLDivElement | null>,
  documentRef: RefObject<NotePageDocument | null>,
  latest: RefObject<TaskLatest>,
  setTaskError: (message: string | undefined) => void,
): void {
  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    const onClick = (event: MouseEvent) => openChipTask(event, latest.current)
    const onPageCheck = (event: Event) => {
      const ticked = tickedTask(event, latest.current)
      if (!ticked) return
      setTaskError(undefined)
      setTaskDone(latest.current, ticked.task, ticked.done).catch((err: unknown) => {
        setTaskError(describeError(err))
        const doc = documentRef.current
        if (doc) showRegisterStatus(doc, ticked.blockId, ticked.task)
      })
    }
    holder.addEventListener('click', onClick)
    holder.addEventListener('page-check', onPageCheck)
    return () => {
      holder.removeEventListener('click', onClick)
      holder.removeEventListener('page-check', onPageCheck)
    }
  }, [documentRef, holderRef, latest, setTaskError])
}

/** Makes the Task for `plan`'s line; returns the created record id, or a refusal when it cannot be made. */
async function createTaskFor(
  latest: TaskLatest,
  documentId: string,
  plan: TaskLinePlan,
): Promise<{ readonly refused: ExecuteResult } | { readonly createdId?: string }> {
  const source = sourceRef(documentId, plan.itemId)
  const title = plan.text || 'Untitled task'
  if (latest.deps?.createTask) {
    const createdId = await latest.deps.createTask({ title, checked: plan.checked, source })
    return typeof createdId === 'string' ? { createdId } : {}
  }
  const type = latest.type
  if (!type) {
    return { refused: { status: 'refused', reason: 'unsupported', message: 'There is no Task class.' } }
  }
  const created = await latest.create.mutateAsync({
    [type.label_identifier_field]: title,
    status: plan.checked ? (statusLabels(type, 'done')[0] ?? 'Done') : 'To do',
    source,
  })
  return { createdId: created.id }
}

/** What the grip menu shows for Convert to task at `target`, and why it is off when it is. */
function describeConvert(
  target: SelectionTarget | null,
  state: { editable: boolean; readOnlyReason?: string | null },
  latest: TaskLatest,
): ActionDescriptor {
  // Described on every selection change: it reads the block the selection is in, never the page's outline.
  const loc = locationOf(target)
  const alreadyTask = loc ? latest.byBlock.has(loc.blockId) : false
  const hasTaskClass = Boolean(latest.deps?.createTask ?? latest.type)
  const why = !state.editable
    ? (state.readOnlyReason ?? 'Read-only')
    : alreadyTask
      ? 'This item is already a Task'
      : !hasTaskClass
        ? 'No Task class is declared'
        : undefined
  return {
    id: 'structure:convert-to-task',
    label: alreadyTask ? 'Linked to task' : 'Convert to task',
    group: 'structure',
    kind: 'command',
    effect: 'transform',
    applicability: 'any',
    icon: 'task',
    enabled: why === undefined,
    ...(why === undefined ? {} : { disabledReason: why }),
  }
}

/**
 * Convert to task: the Task is made first, with the id its block will have, and the page changes only once
 * it exists, so a register that refuses leaves the note exactly as it was. While the request is in flight,
 * an immediate Cmd+Z cancels this pending conversion instead of undoing prior typing, and any concurrent
 * change to the target block aborts the post-await edit cleanly without corrupting the block or redo stack.
 */
function useConvertToTask({
  documentId,
  holderRef,
  documentRef,
  latest,
  setTaskError,
}: {
  documentId: string
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  latest: RefObject<TaskLatest>
  setTaskError: (message: string | undefined) => void
}): ActionContribution {
  const inFlight = useRef<Array<{ cancelled: boolean }>>([])

  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    const onBeforeUndo = (event: Event) => {
      for (let i = inFlight.current.length - 1; i >= 0; i -= 1) {
        const pending = inFlight.current[i]!
        if (!pending.cancelled) {
          pending.cancelled = true
          event.preventDefault()
          return
        }
      }
    }
    holder.addEventListener('page-before-undo', onBeforeUndo)
    return () => holder.removeEventListener('page-before-undo', onBeforeUndo)
  }, [holderRef])

  return useMemo<ActionContribution>(
    () => ({
      describe: (target, { state }) =>
        describeConvert(target, state, latest.current),
      run: async (request: ExecuteRequest): Promise<ExecuteResult> => {
        const doc = documentRef.current
        if (!doc) {
          return { status: 'refused', reason: 'not-ready', message: 'The page is still opening' }
        }
        const loc = targetBlockAndOffset(doc.session.doc, request.target ?? null)
        if (!loc || !doc.session.doc.blocks[loc.blockId]) {
          return { status: 'refused', reason: 'target-missing', message: 'Place the cursor on an item first' }
        }
        const before = blockView(doc.session.doc, loc.blockId)
        if (before.trashed) {
          return { status: 'refused', reason: 'target-missing', message: 'Place the cursor on an item first' }
        }
        const snapshot = { blockId: loc.blockId, kind: before.kind, text: before.text }
        const plan = planTaskLine(before, loc.offset)
        const token = { cancelled: false }
        inFlight.current.push(token)
        setTaskError(undefined)
        let createdId: string | undefined
        try {
          const outcome = await createTaskFor(latest.current, documentId, plan)
          if ('refused' in outcome) return outcome.refused
          createdId = outcome.createdId
        } catch (err) {
          const message = describeError(err)
          setTaskError(message)
          return { status: 'refused', reason: 'unsupported', message }
        } finally {
          const idx = inFlight.current.indexOf(token)
          if (idx >= 0) inFlight.current.splice(idx, 1)
        }

        const cleanupTask = () => {
          if (createdId === undefined) return
          if (latest.current.deps?.deleteTask) {
            void latest.current.deps.deleteTask(createdId).catch(() => undefined)
          } else if (latest.current.type) {
            void latest.current.deleteRecords.mutateAsync([createdId]).catch(() => undefined)
          }
        }
        if (token.cancelled) {
          cleanupTask()
          return {
            status: 'refused',
            reason: 'not-applicable',
            message: 'Task conversion cancelled',
            code: 'cancelled',
          }
        }
        const currentDoc = documentRef.current
        if (currentDoc !== doc || !doc.session.doc.blocks[snapshot.blockId]) {
          cleanupTask()
          return {
            status: 'conflict',
            reason: 'stale-target',
            message: 'The item changed while creating the task',
          }
        }
        const now = blockView(doc.session.doc, snapshot.blockId)
        if (now.trashed || now.kind !== snapshot.kind || now.text !== snapshot.text) {
          cleanupTask()
          return {
            status: 'conflict',
            reason: 'stale-target',
            message: 'The item changed while creating the task',
          }
        }
        const edited = doc.owner.edit('convert to task', (session) => {
          isolateTaskLine(session, doc.capabilities, plan)
        })
        if (edited.status === 'refused') {
          setTaskError(`The task was made, but the note could not change: ${edited.message}`)
        }
        return edited
      },
    }),
    [documentId, documentRef, latest, setTaskError],
  )
}
