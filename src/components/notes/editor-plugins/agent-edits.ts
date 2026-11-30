// SOURCING: prosemirror-state plugin state and prosemirror-view decorations (the way ProseMirror draws what the document does not hold: a mark on each block the agent changed, with Undo and Review buttons), as folding.ts does for its chevrons. The marks come from the provenance spans (lib/theorem/notes-index/ai); Undo is the person's own edit of that block, so it saves like any other.
import { parserCtx } from '@milkdown/kit/core'
import { Fragment } from '@milkdown/kit/prose/model'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import type { Transaction } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import type { EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import type { AgentBlockEdit } from '@/lib/theorem/notes-index/ai'

export type AgentEditsState = {
  /** The block ids of the document's top-level blocks, in order. */
  order: readonly string[]
  edits: ReadonlyMap<string, AgentBlockEdit>
}

type Meta =
  | { set: { order: readonly string[]; edits: readonly AgentBlockEdit[] } }
  | { dismiss: string }

export const agentEditsKey = new PluginKey<AgentEditsState>('agent-edits')

/** The meta that gives the plugin the blocks the agent changed. */
export const setAgentEdits = (
  order: readonly string[],
  edits: readonly AgentBlockEdit[],
): Meta => ({ set: { order, edits } })

export type AgentEditsOptions = {
  /** Markdown to the nodes it makes, for putting a block's old text back. */
  parse: (markdown: string) => Fragment | readonly ProseNode[]
  /** Review was chosen on a block. */
  onReview: (edit: AgentBlockEdit) => void
}

/** The block id of the top-level node at `index`: its own attribute, else the order the server gave. */
function blockIdAt(
  doc: ProseNode,
  node: ProseNode,
  index: number,
  state: AgentEditsState,
) {
  const own = node.attrs.blockId ?? node.attrs.id
  if (typeof own === 'string' && own) return own
  return doc.childCount === state.order.length ? state.order[index] : undefined
}

/** Where the top-level block `blockId` sits, or undefined when it is gone. */
function findBlock(doc: ProseNode, state: AgentEditsState, blockId: string) {
  let found: { from: number; to: number } | undefined
  doc.forEach((node, offset, index) => {
    if (blockIdAt(doc, node, index, state) === blockId)
      found = { from: offset, to: offset + node.nodeSize }
  })
  return found
}

/**
 * The transaction that puts a block's text back to what it was before the
 * agent's edit (removing a block the agent added), and clears its mark. It is
 * an ordinary edit by the person, so it saves as one.
 */
export function undoAgentEdit(
  view: Pick<EditorView, 'state'>,
  blockId: string,
  parse: AgentEditsOptions['parse'],
): Transaction | undefined {
  const state = agentEditsKey.getState(view.state)
  const edit = state?.edits.get(blockId)
  if (!state || !edit) return undefined
  const at = findBlock(view.state.doc, state, blockId)
  if (!at) return undefined
  const tr = view.state.tr
  if (edit.before === null) tr.delete(at.from, at.to)
  else {
    const parsed = parse(edit.before)
    tr.replaceWith(
      at.from,
      at.to,
      parsed instanceof Fragment ? parsed : Fragment.from([...parsed]),
    )
  }
  return tr.setMeta(agentEditsKey, { dismiss: blockId } satisfies Meta)
}

function toolbar(view: EditorView, edit: AgentBlockEdit, o: AgentEditsOptions) {
  const bar = document.createElement('span')
  bar.contentEditable = 'false'
  bar.dataset.agentEditBar = edit.blockId
  Object.assign(bar.style, {
    position: 'absolute',
    insetInlineEnd: '0',
    display: 'inline-flex',
    gap: '0.5em',
    fontSize: '0.75em',
    lineHeight: 'inherit',
  })
  const button = (label: string, aria: string, run: () => void) => {
    const el = document.createElement('button')
    el.type = 'button'
    el.textContent = label
    el.setAttribute('aria-label', aria)
    Object.assign(el.style, {
      border: '0',
      background: 'none',
      padding: '0',
      color: 'var(--notes-agent, inherit)',
      cursor: 'pointer',
    })
    // The editor's own mousedown would move the selection into the block first.
    el.addEventListener('mousedown', (event) => event.preventDefault())
    el.addEventListener('click', run)
    return el
  }
  bar.append(
    button('Review', 'Review the agent edit', () => o.onReview(edit)),
    button('Undo', 'Undo the agent edit', () => {
      const tr = undoAgentEdit(view, edit.blockId, o.parse)
      if (tr) view.dispatch(tr)
    }),
  )
  return bar
}

/**
 * Marks each top-level block the agent changed, with Undo (that block alone
 * goes back) and Review (`onReview`, which shows the change). The blocks are
 * plugin state, given by `setAgentEdits` transactions as the provenance reads
 * arrive; a block the person changes keeps its mark until they undo it or the
 * next read no longer lists it.
 */
export const agentEditsPlugin = (options: AgentEditsOptions) =>
  new Plugin<AgentEditsState>({
    key: agentEditsKey,
    state: {
      init: () => ({ order: [], edits: new Map() }),
      apply(tr, value) {
        const meta = tr.getMeta(agentEditsKey) as Meta | undefined
        if (!meta) return value
        if ('set' in meta)
          return {
            order: meta.set.order,
            edits: new Map(meta.set.edits.map((e) => [e.blockId, e])),
          }
        const edits = new Map(value.edits)
        edits.delete(meta.dismiss)
        return { ...value, edits }
      },
    },
    props: {
      decorations(state) {
        const value = agentEditsKey.getState(state)
        if (!value?.edits.size) return null
        const decorations: Decoration[] = []
        state.doc.forEach((node, offset, index) => {
          const id = blockIdAt(state.doc, node, index, value)
          const edit = id ? value.edits.get(id) : undefined
          if (!edit) return
          decorations.push(
            Decoration.node(offset, offset + node.nodeSize, {
              class: 'agent-edit',
              'data-agent-edit': edit.blockId,
              'data-agent-actor': edit.actorId,
              style: 'position: relative',
            }),
            Decoration.widget(
              offset + 1,
              (view) => toolbar(view, edit, options),
              { side: -1, key: `agent-edit:${edit.blockId}` },
            ),
          )
        })
        return DecorationSet.create(state.doc, decorations)
      },
    },
  })

/** The Milkdown plugin: the editor loads it with one line, parsing with its own parser. */
export const agentEdits = (onReview: AgentEditsOptions['onReview']) =>
  $prose((ctx) => {
    const parser = ctx.get(parserCtx)
    return agentEditsPlugin({ parse: (md) => parser(md).content, onReview })
  })

/** Hands the plugin the blocks the agent changed (from `useAgentEdits`). */
export const pushAgentEdits = (
  view: EditorView,
  order: readonly string[],
  edits: readonly AgentBlockEdit[],
) =>
  view.dispatch(
    view.state.tr.setMeta(agentEditsKey, setAgentEdits(order, edits)),
  )
