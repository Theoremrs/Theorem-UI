// SOURCING: prosemirror-model Schema (the single ProseMirror copy under @milkdown/kit/prose): a small schema with the node names Milkdown's commonmark preset uses, so the navigation plugins are tested against real ProseMirror documents without mounting the editor
import { Schema } from '@milkdown/kit/prose/model'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { EditorState } from '@milkdown/kit/prose/state'
import type { Plugin } from '@milkdown/kit/prose/state'
import { EditorView } from '@milkdown/kit/prose/view'

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    heading: {
      group: 'block',
      content: 'text*',
      attrs: { level: { default: 1 } },
      toDOM: (node) => [`h${node.attrs.level}`, 0],
    },
    bullet_list: {
      group: 'block',
      content: 'list_item+',
      toDOM: () => ['ul', 0],
    },
    list_item: {
      content: 'paragraph (paragraph | bullet_list)*',
      toDOM: () => ['li', 0],
    },
    text: {},
  },
})

const text = (value: string) => (value ? [schema.text(value)] : [])
export const h = (level: number, value: string) =>
  schema.node('heading', { level }, text(value))
export const p = (value: string) => schema.node('paragraph', null, text(value))
export const li = (value: string, ...nested: ProseNode[]) =>
  schema.node('list_item', null, [p(value), ...nested])
export const ul = (...items: ProseNode[]) =>
  schema.node('bullet_list', null, items)
export const docOf = (...blocks: ProseNode[]) =>
  schema.node('doc', null, blocks)

export const stateOf = (doc: ProseNode, plugins: Plugin[] = []) =>
  EditorState.create({ doc, plugins })

/** A mounted view whose dispatches are counted, for "one transaction" claims. */
export function viewOf(doc: ProseNode, plugins: Plugin[] = []) {
  const host = document.createElement('div')
  document.body.append(host)
  const dispatched: number[] = []
  const view = new EditorView(host, {
    state: stateOf(doc, plugins),
    dispatchTransaction(tr) {
      dispatched.push(tr.steps.length)
      view.updateState(view.state.apply(tr))
    },
  })
  return { view, dispatched }
}
