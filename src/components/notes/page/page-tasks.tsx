// SOURCING: Editorcn's `ActionContribution` (`group: 'structure'` for BlockHandle's grip menu),
// records/queries (`useCreateRecord`, `useUpdateRecord`) and notes/tasks/use-tasks (`useTasks`),
// lib/theorem/notes-index/tasks (`sourceRef`, `statusLabels`, `useCompleteTask`), and objects/object-actions
// (`useOpenObject`).
import {
  blockView,
  checkedFlags,
  marksOf,
  outline,
} from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageDocument,
  PageSession,
} from '@theorem/automerge-editorjs'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { RefObject } from 'react'
import type {
  ActionContribution,
  ExecuteRequest,
  ExecuteResult,
  SelectionTarget,
} from 'editorjs-cn/controller'
import type { ObjectType } from '@/components/records/contract'
import { recordItemId } from '@/components/records/model'
import {
  useCreateRecord,
  useUpdateRecord,
} from '@/components/records/queries'
import { useNotesWorkspace } from '../notes-workspace-state'
import { markExpand, newBlockId } from '@/lib/pages/markdown-blocks'
import { describeError } from '@/lib/theorem/client'
import {
  sourceRef,
  statusLabels,
  useCompleteTask,
} from '@/lib/theorem/notes-index/tasks'
import type { TaskView } from '@/lib/theorem/notes-index/tasks'
import { useTasks } from '../tasks/use-tasks'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'

const NO_TYPE = { object_type_id: '', node_label: '' } as ObjectType

function lineIndexAtOffset(text: string, offset: number): number {
  const clamped = Math.max(0, Math.min(offset, text.length))
  return text.slice(0, clamped).split('\n').length - 1
}

function lineRangesOf(
  text: string,
): Array<{ index: number; start: number; end: number; line: string }> {
  const lines = text.split('\n')
  let cursor = 0
  return lines.map((line, index) => {
    const start = cursor
    const end = cursor + line.length
    cursor = end + 1
    return { index, start, end, line }
  })
}

/**
 * Isolates line `lineIndex` of `blockId` into its own 1-item `checklist` block inside `session`
 * (or converts `blockId` directly when it is already a single-line block) so a Task record's
 * `sourceRef(documentId, itemBlockId)` points unambiguously to that single item.
 */
export function isolateTaskChecklistBlock(
  session: PageSession,
  capabilities: PageCapabilities,
  blockId: string,
  caretOffset = 0,
): { blockId: string; text: string; checked: boolean } {
  const view = blockView(session.doc, blockId)
  const ranges = lineRangesOf(view.text)
  const flags =
    view.kind === 'checklist'
      ? checkedFlags(view)
      : ranges.map(() => false)

  if (ranges.length <= 1) {
    const checked = flags[0] === true
    if (view.kind !== 'checklist' && capabilities.kinds.has('checklist')) {
      session.changeKind(blockId, 'checklist', capabilities)
      if (checked) session.setChecked(blockId, [true])
    }
    return { blockId, text: view.text.trim(), checked }
  }

  const lineIndex = Math.min(
    ranges.length - 1,
    Math.max(0, lineIndexAtOffset(view.text, caretOffset)),
  )
  const target = ranges[lineIndex]!
  const checked = flags[lineIndex] === true
  const allMarks = marksOf(session.doc, blockId)

  const marksWithin = (from: number, to: number) =>
    allMarks
      .filter((m) => m.end > from && m.start < to)
      .map((m) => ({
        name: m.name,
        value: m.value,
        start: Math.max(m.start, from) - from,
        end: Math.min(m.end, to) - from,
      }))

  const itemBlockId = newBlockId()
  const itemMarks = marksWithin(target.start, target.end)

  if (lineIndex === 0) {
    // Remove line 0 + its trailing `\n` from `blockId`, and place `itemBlockId` right before `blockId`.
    session.createBlock(
      itemBlockId,
      { kind: 'checklist', text: target.line },
      view.parent,
      { at: 'before', block: blockId },
    )
    for (const m of itemMarks) {
      session.setMark(
        itemBlockId,
        m.start,
        m.end,
        m.name,
        m.value,
        markExpand(capabilities, 'checklist', m.name),
      )
    }
    if (checked) session.setChecked(itemBlockId, [true])
    session.deleteText(blockId, 0, target.end + 1)
    if (view.kind === 'checklist') {
      session.setChecked(blockId, flags.slice(1))
    }
    return { blockId: itemBlockId, text: target.line.trim(), checked }
  }

  const tailRanges = ranges.slice(lineIndex + 1)
  const removeStart = target.start - 1
  const tailStart = tailRanges[0]?.start ?? view.text.length
  const tailText = tailRanges.map((r) => r.line).join('\n')
  const tailMarks =
    tailRanges.length > 0 ? marksWithin(tailStart, view.text.length) : []

  // Truncate `blockId` to lines `0 .. lineIndex - 1`.
  session.deleteText(blockId, removeStart, view.text.length - removeStart)
  if (view.kind === 'checklist') {
    session.setChecked(blockId, flags.slice(0, lineIndex))
  }

  // Create the 1-line `checklist` block right after `blockId`.
  session.createBlock(
    itemBlockId,
    { kind: 'checklist', text: target.line },
    view.parent,
    { at: 'after', block: blockId },
  )
  for (const m of itemMarks) {
    session.setMark(
      itemBlockId,
      m.start,
      m.end,
      m.name,
      m.value,
      markExpand(capabilities, 'checklist', m.name),
    )
  }
  if (checked) session.setChecked(itemBlockId, [true])

  // If there were lines after `lineIndex`, place them in a sibling block of the original kind after `itemBlockId`.
  if (tailRanges.length > 0) {
    const tailBlockId = newBlockId()
    session.createBlock(
      tailBlockId,
      {
        kind: view.kind,
        text: tailText,
        ...(Object.keys(view.attrs).length > 0
          ? {
              attrs: Object.fromEntries(
                Object.entries(view.attrs).filter(([k]) => k !== 'checked'),
              ),
            }
          : {}),
      },
      view.parent,
      { at: 'after', block: itemBlockId },
    )
    for (const m of tailMarks) {
      session.setMark(
        tailBlockId,
        m.start,
        m.end,
        m.name,
        m.value,
        markExpand(capabilities, view.kind, m.name),
      )
    }
    if (view.kind === 'checklist') {
      const tailFlags = flags.slice(lineIndex + 1)
      if (tailFlags.includes(true)) session.setChecked(tailBlockId, tailFlags)
    }
  }

  return { blockId: itemBlockId, text: target.line.trim(), checked }
}

export interface TaskDeps {
  readonly tasks?: readonly TaskView[]
  readonly createTask?: (input: {
    title: string
    checked: boolean
    source: string
  }) => Promise<void>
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
): (blockIds: readonly string[], toDocumentId: string) => Promise<void> {
  const { type, tasks: liveTasks } = useTasks()
  const { mutateAsync } = useUpdateRecord(type ?? NO_TYPE)
  const tasks = deps?.tasks ?? liveTasks
  const relink =
    deps?.relinkTask ??
    ((task: TaskView, source: string) =>
      mutateAsync({ id: task.id, patch: { source } }).then(() => undefined))
  return async (blockIds, toDocumentId) => {
    const moved = new Set(blockIds)
    const owned = tasks.filter(
      (task) =>
        task.source?.documentId === documentId && moved.has(task.source.blockId),
    )
    await Promise.all(
      owned.map((task) =>
        relink(task, sourceRef(toDocumentId, task.source!.blockId)),
      ),
    )
  }
}

function targetBlockAndOffset(
  doc: PageDocument,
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
  const first = outline(doc).ordered[0]?.[0]
  return first ? { blockId: first, offset: 0 } : null
}

export function usePageTasks({
  documentId,
  editable,
  holderRef,
  documentRef,
  revision,
  deps,
}: {
  documentId: string
  editable: boolean
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  revision: string | undefined
  deps?: TaskDeps
}) {
  const { type, tasks: liveTasks } = useTasks()
  const create = useCreateRecord(type ?? NO_TYPE)
  const complete = useCompleteTask(type ?? NO_TYPE)
  const update = useUpdateRecord(type ?? NO_TYPE)
  const [taskError, setTaskError] = useState<string>()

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

  const latest = useRef({
    byBlock,
    type,
    create,
    complete,
    update,
    deps,
    editable,
  })
  useLayoutEffect(() => {
    latest.current = {
      byBlock,
      type,
      create,
      complete,
      update,
      deps,
      editable,
    }
  })

  // Keep page checklist flag synchronized when a linked Task record's status changes in the register.
  useEffect(() => {
    const doc = documentRef.current
    if (!doc || !editable || byBlock.size === 0) return
    const mismatches: Array<[string, boolean]> = []
    for (const [blockId, task] of byBlock) {
      if (!doc.session.doc.blocks[blockId]) continue
      const view = blockView(doc.session.doc, blockId)
      if (view.trashed || view.kind !== 'checklist') continue
      const wantDone = task.category === 'done'
      const nowDone = checkedFlags(view)[0] === true
      if (wantDone !== nowDone) mismatches.push([blockId, wantDone])
    }
    if (mismatches.length === 0) return
    doc.owner.edit('sync task status', (session) => {
      for (const [blockId, wantDone] of mismatches) {
        session.setChecked(blockId, [wantDone])
      }
    })
  }, [byBlock, documentRef, editable])

  // Draw task status pills beside linked blocks and listen for `.page-check` toggles.
  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return

    for (const stale of Array.from(
      holder.querySelectorAll<HTMLElement>('button.note-task-chip'),
    )) {
      const bid = stale.dataset.taskBlock
      if (!bid || !byBlock.has(bid)) stale.remove()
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
        chip.className = 'note-task-chip'
        chip.dataset.taskBlock = blockId
        contentEl.append(chip)
      }
      chip.dataset.taskId = task.id
      chip.dataset.taskCategory = task.category
      chip.textContent = task.status
      chip.setAttribute('aria-label', `Open task: ${task.title} (${task.status})`)
    }
  }, [byBlock, holderRef, revision])

  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return

    const onClick = (event: MouseEvent) => {
      const chip = (event.target as Element | null)?.closest<HTMLElement>(
        'button.note-task-chip[data-task-block]',
      )
      if (chip?.dataset.taskBlock) {
        const task = latest.current.byBlock.get(chip.dataset.taskBlock)
        if (!task) return
        event.preventDefault()
        event.stopPropagation()
        if (latest.current.deps?.openTask) {
          latest.current.deps.openTask(task)
        } else if (latest.current.type) {
          useNotesWorkspace.getState().open({
            kind: 'record',
            key: recordItemId(latest.current.type, task.id),
          })
        }
      }
    }

    const onPageCheck = (event: Event) => {
      const blockEl = (event.target as Element | null)?.closest<HTMLElement>(
        '.ce-block[data-id]',
      )
      const blockId = blockEl?.dataset.id
      if (!blockId) return
      const task = latest.current.byBlock.get(blockId)
      if (!task) return
      const box = blockEl.querySelector<HTMLElement>('.page-check')
      const nextDone =
        box?.getAttribute('aria-checked') === 'true'
          ? true
          : task.category !== 'done'
      if ((task.category === 'done') === nextDone) return
      setTaskError(undefined)
      if (latest.current.deps?.toggleTask) {
        void latest.current.deps
          .toggleTask(task, nextDone)
          .catch((err) => setTaskError(describeError(err)))
        return
      }
      const { type: t, complete: done, update: edit } = latest.current
      if (!t) return
      if (nextDone) {
        done.mutate(
          { id: task.id },
          { onError: (err) => setTaskError(describeError(err)) },
        )
      } else {
        edit.mutate(
          {
            id: task.id,
            patch: { status: statusLabels(t, 'not_started')[0] ?? 'To do' },
          },
          { onError: (err) => setTaskError(describeError(err)) },
        )
      }
    }

    holder.addEventListener('click', onClick)
    holder.addEventListener('page-check', onPageCheck)
    return () => {
      holder.removeEventListener('click', onClick)
      holder.removeEventListener('page-check', onPageCheck)
    }
  }, [holderRef])

  const contribution = useMemo<ActionContribution>(
    () => ({
      describe: (target, { state }) => {
        const doc = documentRef.current
        const loc = doc
          ? targetBlockAndOffset(doc.session.doc, target)
          : null
        const alreadyTask = loc ? latest.current.byBlock.has(loc.blockId) : false
        const hasTaskClass = Boolean(
          latest.current.deps?.createTask || latest.current.type,
        )
        const enabled = state.editable && !alreadyTask && hasTaskClass
        return {
          id: 'structure:convert-to-task',
          label: alreadyTask ? 'Linked to task' : 'Convert to task',
          group: 'structure',
          kind: 'command',
          effect: 'transform',
          applicability: 'any',
          icon: 'task',
          enabled,
          ...(!state.editable
            ? { disabledReason: state.readOnlyReason ?? 'Read-only' }
            : alreadyTask
              ? { disabledReason: 'This item is already a Task' }
              : !hasTaskClass
                ? { disabledReason: 'No Task class is declared' }
                : {}),
        }
      },
      run: async (request: ExecuteRequest): Promise<ExecuteResult> => {
        const doc = documentRef.current
        if (!doc) {
          return {
            status: 'refused',
            reason: 'not-ready',
            message: 'The page is still opening',
          }
        }
        const loc = targetBlockAndOffset(
          doc.session.doc,
          request.target ?? null,
        )
        if (!loc) {
          return {
            status: 'refused',
            reason: 'target-missing',
            message: 'Place the cursor on an item first',
          }
        }
        let isolated:
          | { blockId: string; text: string; checked: boolean }
          | undefined
        const edited = doc.owner.edit('convert to task', (session) => {
          isolated = isolateTaskChecklistBlock(
            session,
            doc.capabilities,
            loc.blockId,
            loc.offset,
          )
        })
        if (edited.status !== 'accepted' || !isolated) return edited

        const ref = sourceRef(documentId, isolated.blockId)
        const title = isolated.text || 'Untitled task'
        setTaskError(undefined)
        try {
          if (latest.current.deps?.createTask) {
            await latest.current.deps.createTask({
              title,
              checked: isolated.checked,
              source: ref,
            })
          } else {
            const t = latest.current.type
            if (!t) {
              return {
                status: 'refused',
                reason: 'unsupported',
                message: 'There is no Task class.',
              }
            }
            await latest.current.create.mutateAsync({
              [t.label_identifier_field]: title,
              status: isolated.checked
                ? (statusLabels(t, 'done')[0] ?? 'Done')
                : 'To do',
              source: ref,
            })
          }
        } catch (err) {
          const message = describeError(err)
          setTaskError(message)
          return {
            status: 'refused',
            reason: 'unsupported',
            message,
          }
        }
        return edited
      },
    }),
    [documentId, documentRef],
  )

  return {
    contribution,
    errorElement: taskError ? (
      <p role="alert" className="text-xs text-error-ink">
        {taskError}
      </p>
    ) : null,
  }
}
