// SOURCING: @milkdown/kit's prosemirror copy (Plugin, PluginKey, Decoration, keymap through handleKeyDown) as the navigation plugins use it (editor-plugins/index); the editor mounts it with `$prose(() => taskLivePlugin(host))`. Hand-rolled: no ProseMirror or Milkdown package models "a to-do bound to a record", so the widget is plain DOM beside the item. NP-TASK-02
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import type { EditorState } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import type { EditorView } from '@milkdown/kit/prose/view'
import type { TaskView } from '@/lib/theorem/notes-index/tasks'

/** What the plugin needs from the app: the tasks of this note, and what a click does. */
export type TaskLiveHost = {
  /** The task a block (`^id` at the end of a to-do) was converted into. */
  taskFor: (blockId: string) => TaskView | undefined
  /** Calls back when the tasks change, so the widgets are drawn again. */
  subscribe: (listener: () => void) => () => void
  toggle: (task: TaskView) => void
  open: (task: TaskView) => void
  /** Makes a Task from a to-do whose block now ends in `^blockId`. */
  convert: (todo: { text: string; blockId: string }) => void
}

export const taskLiveKey = new PluginKey<number>('task-live')

/** The host each live editor was given, so a command can act on an editor by its view. */
const hosts = new WeakMap<EditorView, TaskLiveHost>()

/** Converts the to-do at the cursor of `view`, as Mod-Alt-Enter does; false when there is none or the editor is not task-aware. */
export function convertTodoIn(view: EditorView) {
  const host = hosts.get(view)
  return !!host && convertTodoCommand(host)(view.state, view.dispatch)
}

/** A block id at the end of a line: `call Rosa ^k3x9`. */
export const BLOCK_ID = /\s\^([a-z0-9]{4,12})\s*$/i

/** Six base-36 characters, as the contract's block ids are. */
export const mintBlockId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) =>
    (n % 36).toString(36),
  ).join('')

const PRIORITY = ['', 'Low', 'Medium', 'High']

function el(tag: string, className: string, text?: string) {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}

const CHIP =
  'rounded-full bg-hover px-1.5 py-px text-[11px] leading-4 text-ink-muted'

/** The live view of one task, drawn after its to-do. */
function widget(task: TaskView, host: TaskLiveHost) {
  const root = el(
    'span',
    'ms-2 inline-flex flex-wrap items-center gap-1 align-middle',
  )
  root.contentEditable = 'false'
  root.dataset.taskLive = task.id
  const done = task.category === 'done'
  const status = el('button', CHIP, task.status)
  status.setAttribute('type', 'button')
  status.setAttribute('aria-label', done ? 'Reopen task' : 'Complete task')
  status.dataset.taskStatus = task.category
  status.addEventListener('mousedown', (e) => e.preventDefault())
  status.addEventListener('click', () => host.toggle(task))
  root.append(status)
  if (task.priority > 0)
    root.append(el('span', CHIP, PRIORITY[task.priority] ?? ''))
  if (task.date) root.append(el('span', CHIP, task.date))
  if (task.deadline) root.append(el('span', CHIP, `Due ${task.deadline}`))
  if (task.recurrence) root.append(el('span', CHIP, 'Repeats'))
  const open = el('button', CHIP, 'Open')
  open.setAttribute('type', 'button')
  open.setAttribute('aria-label', 'Open task')
  open.addEventListener('mousedown', (e) => e.preventDefault())
  open.addEventListener('click', () => host.open(task))
  root.append(open)
  return root
}

/** The to-do (a list item with a checkbox) the position is in, and its text. */
export function todoAt(state: EditorState, pos = state.selection.from) {
  const $pos = state.doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth)
    if (node.type.name === 'list_item' && node.attrs.checked != null) {
      const paragraph = node.firstChild
      if (!paragraph) return undefined
      const start = $pos.start(depth)
      return {
        text: paragraph.textContent,
        /** The end of the item's first line, where an id and the widget go. */
        end: start + paragraph.nodeSize - 1,
      }
    }
  }
  return undefined
}

/**
 * Makes the to-do at the cursor a Task: it takes a block id if it has none
 * (written as ` ^id` at the end of the line, which the Files index reads as
 * a block id) and the host creates the record that points back at it.
 */
export function convertTodoCommand(host: TaskLiveHost) {
  return (state: EditorState, dispatch?: EditorView['dispatch']) => {
    const todo = todoAt(state)
    if (!todo) return false
    const known = BLOCK_ID.exec(todo.text)?.[1]
    if (known && host.taskFor(known)) return true
    const blockId = known ?? mintBlockId()
    const text = todo.text.replace(BLOCK_ID, '').trim()
    if (!text) return false
    if (dispatch) {
      if (!known)
        dispatch(state.tr.insertText(` ^${blockId}`, todo.end).scrollIntoView())
      host.convert({ text, blockId })
    }
    return true
  }
}

function decorate(state: EditorState, host: TaskLiveHost) {
  const found: Decoration[] = []
  state.doc.descendants((node, pos) => {
    if (node.type.name !== 'list_item' || node.attrs.checked == null) return
    const paragraph = node.firstChild
    const id = paragraph && BLOCK_ID.exec(paragraph.textContent)?.[1]
    const task = id ? host.taskFor(id) : undefined
    if (!paragraph || !task) return
    found.push(
      Decoration.node(pos, pos + node.nodeSize, {
        'data-task-id': task.id,
        ...(task.category === 'done' || task.category === 'cancelled'
          ? { style: 'opacity: 0.6' }
          : {}),
      }),
      Decoration.widget(
        pos + 1 + paragraph.nodeSize - 1,
        () => widget(task, host),
        {
          side: 1,
          key: `task:${task.id}:${task.status}:${task.date}:${task.deadline}:${task.priority}:${task.recurrence}`,
        },
      ),
    )
  })
  return DecorationSet.create(state.doc, found)
}

/**
 * Keeps a note's to-dos live: each one converted to a Task shows the task's
 * status, priority, date and deadline after it, drawn from the record, so a
 * change anywhere shows here. Mod-Alt-Enter converts the to-do at the cursor.
 */
export function taskLivePlugin(host: TaskLiveHost) {
  return new Plugin<number>({
    key: taskLiveKey,
    state: {
      init: () => 0,
      apply: (tr, value) => (tr.getMeta(taskLiveKey) ? value + 1 : value),
    },
    props: {
      decorations: (state) => decorate(state, host),
      handleKeyDown(view, event) {
        if (!(event.metaKey || event.ctrlKey) || !event.altKey) return false
        if (event.code !== 'Enter') return false
        const done = convertTodoCommand(host)(view.state, view.dispatch)
        if (done) event.preventDefault()
        return done
      },
    },
    view: (view) => {
      hosts.set(view, host)
      const stop = host.subscribe(() =>
        view.dispatch(view.state.tr.setMeta(taskLiveKey, true)),
      )
      return {
        destroy: () => {
          hosts.delete(view)
          stop()
        },
      }
    },
  })
}
