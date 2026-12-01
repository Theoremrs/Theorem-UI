// SOURCING: a ProseMirror Plugin through Milkdown's $prose with a widget Decoration for the drop line and capture listeners on the editor for the drag itself; gapAt (note-tools) picks the same gap the note's tools put a block in, so the line shows where the block lands. A drop from the shelf carries only a block id (BLOCK_DRAG_TYPE); one handler takes it, and the editor's other drops (files, text, a block moved by its handle) are left to their owners.
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { gapAt } from '../note-tools'
import { BLOCK_DRAG_TYPE } from './registry'

const key = new PluginKey<number | null>('theorem-block-drop')

const carries = (event: DragEvent) =>
  !!event.dataTransfer?.types.includes(BLOCK_DRAG_TYPE)

const line = () => {
  const element = document.createElement('div')
  element.className = 'theorem-drop-line'
  element.setAttribute('aria-hidden', 'true')
  return element
}

const show = (view: EditorView, gap: number | null) => {
  if (key.getState(view.state) !== gap)
    view.dispatch(view.state.tr.setMeta(key, gap))
}

/**
 * Takes a block dropped from the shelf: shows a line in the gap it will
 * land in while it is over the note, and on the drop hands its id and the
 * point to `onDrop`, which inserts it through the editor's own commands.
 */
export const blockDrop = (
  onDrop: (id: string, coords: { left: number; top: number }) => void,
) =>
  $prose(
    () =>
      new Plugin<number | null>({
        key,
        state: {
          init: () => null,
          apply: (tr, gap) => {
            const next = tr.getMeta(key) as number | null | undefined
            if (next !== undefined) return next
            return gap === null ? null : tr.mapping.map(gap)
          },
        },
        // Its own capture listeners on the editor, not ProseMirror props:
        // dockview's render overlay cancels every dragover in its capture
        // phase, and ProseMirror stops at the first plugin handler once an
        // event is cancelled; and Milkdown's cursor plugin
        // (prosemirror-drop-indicator) takes every drop in its handleDrop,
        // ahead of any plugin added after Crepe's. Only a drag carrying a
        // shelf block is taken here; every other drag reaches its owner.
        view: (view) => {
          const over = (event: DragEvent) => {
            if (!carries(event) || !view.editable) return
            event.preventDefault()
            // The editor's own drop caret would point at a spot inside a
            // line; this block lands between blocks, where the line is.
            event.stopImmediatePropagation()
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
            show(
              view,
              gapAt(view, { left: event.clientX, top: event.clientY }) ?? null,
            )
          }
          const leave = (event: DragEvent) => {
            if (!carries(event)) return
            const to = event.relatedTarget
            if (!(to instanceof Node) || !view.dom.contains(to))
              show(view, null)
          }
          const drop = (event: DragEvent) => {
            if (!carries(event) || !view.editable) return
            event.preventDefault()
            event.stopImmediatePropagation()
            const id = event.dataTransfer?.getData(BLOCK_DRAG_TYPE)
            show(view, null)
            if (id) onDrop(id, { left: event.clientX, top: event.clientY })
          }
          const end = () => show(view, null)
          view.dom.addEventListener('dragover', over, true)
          view.dom.addEventListener('drop', drop, true)
          view.dom.addEventListener('dragleave', leave)
          document.addEventListener('dragend', end)
          return {
            destroy: () => {
              view.dom.removeEventListener('dragover', over, true)
              view.dom.removeEventListener('drop', drop, true)
              view.dom.removeEventListener('dragleave', leave)
              document.removeEventListener('dragend', end)
            },
          }
        },
        props: {
          decorations: (state) => {
            const gap = key.getState(state)
            return gap == null
              ? null
              : DecorationSet.create(state.doc, [
                  Decoration.widget(gap, line, { side: -1, key: 'drop' }),
                ])
          },
        },
      }),
  )
