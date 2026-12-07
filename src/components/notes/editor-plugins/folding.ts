// SOURCING: prosemirror-state plugin state and prosemirror-view decorations (the way ProseMirror draws what the document does not hold: hidden nodes and a chevron widget); fold state is kept by the caller in the pane's view state
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import type { EditorState } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { foldsOf, headingsOf } from './doc-model'

type FoldMeta = { toggle: string } | { set: string[] }

export const foldKey = new PluginKey<ReadonlySet<string>>('note-folds')

export const toggleFold = (key: string): FoldMeta => ({ toggle: key })
export const setFolds = (keys: string[]): FoldMeta => ({ set: keys })

/** The keys of what is folded in `state`. */
export const foldedIn = (state: EditorState) =>
  foldKey.getState(state) ?? new Set<string>()

function chevron(key: string, folded: boolean) {
  const button = document.createElement('button')
  button.type = 'button'
  button.contentEditable = 'false'
  button.dataset.noteFold = key
  button.setAttribute('aria-label', folded ? 'Unfold' : 'Fold')
  button.setAttribute('aria-expanded', String(!folded))
  button.textContent = folded ? '▸' : '▾'
  Object.assign(button.style, {
    position: 'absolute',
    insetInlineStart: '-1.25em',
    width: '1em',
    border: '0',
    background: 'none',
    padding: '0',
    color: 'inherit',
    opacity: folded ? '0.7' : '0',
    cursor: 'pointer',
    lineHeight: 'inherit',
  })
  return button
}

/**
 * Folds headings (hiding the section under them) and list items (hiding their
 * nested lists). The folded keys are plugin state, set by `toggleFold` and
 * `setFolds` transactions; the caller keeps them in the pane's view state.
 */
export const foldingPlugin = () =>
  new Plugin<ReadonlySet<string>>({
    key: foldKey,
    state: {
      init: () => new Set<string>(),
      apply: (tr, folded) => {
        const meta = tr.getMeta(foldKey) as FoldMeta | undefined
        if (!meta) return folded
        if ('set' in meta) return new Set(meta.set)
        const next = new Set(folded)
        if (!next.delete(meta.toggle)) next.add(meta.toggle)
        return next
      },
    },
    props: {
      decorations(state) {
        const folded = foldKey.getState(state) ?? new Set<string>()
        const decorations: Decoration[] = []
        for (const fold of foldsOf(state.doc, folded)) {
          const node = state.doc.nodeAt(fold.pos)
          if (!node) continue
          decorations.push(
            Decoration.node(fold.pos, fold.pos + node.nodeSize, {
              class: fold.folded ? 'note-folded' : 'note-foldable',
              'data-fold': fold.kind,
              style: 'position:relative',
            }),
            // Inside the heading or the item's first block, ahead of its text.
            Decoration.widget(
              fold.pos + (fold.kind === 'item' ? 2 : 1),
              () => chevron(fold.key, fold.folded),
              {
                key: `fold:${fold.key}:${fold.folded}`,
                side: -1,
                ignoreSelection: true,
              },
            ),
          )
          if (!fold.folded) continue
          for (const [from, to] of fold.hidden)
            state.doc.nodesBetween(from, to, (hidden, pos) => {
              if (pos < from) return true
              decorations.push(
                Decoration.node(pos, pos + hidden.nodeSize, {
                  class: 'note-fold-hidden',
                  style: 'display:none',
                }),
              )
              return false
            })
        }
        return DecorationSet.create(state.doc, decorations)
      },
      handleClickOn: (view, _pos, _node, _nodePos, event) => {
        const key = (event.target as HTMLElement | null)?.closest<HTMLElement>(
          '[data-note-fold]',
        )?.dataset.noteFold
        if (!key) return false
        view.dispatch(view.state.tr.setMeta(foldKey, toggleFold(key)))
        return true
      },
    },
  })

/** The fold the cursor is in: its innermost list item with nested items, or the heading it is under. */
export function foldAt(state: EditorState): string | undefined {
  const from = state.selection.from
  const folds = foldsOf(state.doc, foldedIn(state))
  const item = folds
    .filter(
      (fold) =>
        fold.kind === 'item' &&
        fold.pos <= from &&
        from < fold.pos + (state.doc.nodeAt(fold.pos)?.nodeSize ?? 0),
    )
    .at(-1)
  if (item) return item.key
  const heading = headingsOf(state.doc)
    .filter((h) => h.pos <= from)
    .at(-1)
  return folds.find((fold) => fold.key === heading?.key)?.key
}
