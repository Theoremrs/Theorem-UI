// SOURCING: bun:test over a real EditorView (editor-plugins/test-doc.ts)
import { afterEach, expect, test } from 'bun:test'
import { TextSelection } from '@milkdown/kit/prose/state'
import { findAnchor } from '../editor-plugins/doc-model'
import { docOf, h, p, viewOf } from '../editor-plugins/test-doc'
import { blockReferenceAt, noteUrl, referenceAt } from './references'

afterEach(() => (document.body.innerHTML = ''))

const make = () =>
  viewOf(docOf(h(1, 'Plan'), p('intro'), h(2, 'Next steps'), p('go')))
const inside = (view: ReturnType<typeof make>['view'], text: string) => {
  let at = 0
  view.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) at = pos + 1
  })
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, at)),
  )
}

test('a note URL carries the anchor, so the route can scroll to it', () => {
  expect(noteUrl('abc', 'Next%20steps')).toEndWith('/notes/abc#Next%20steps')
  expect(noteUrl('abc')).toEndWith('/notes/abc')
})

test('Copy reference points at the heading the cursor is under, and the anchor finds it again', () => {
  const { view } = make()
  inside(view, 'go')
  const url = referenceAt('abc', view)
  expect(url).toEndWith('/notes/abc#Next%20steps')
  const fragment = url.split('#')[1]!
  expect(
    view.state.doc.nodeAt(findAnchor(view.state.doc, fragment)!)?.textContent,
  ).toBe('Next steps')
  expect(referenceAt('abc')).toEndWith('/notes/abc')
})

test('Copy block link gives the block an id, once, and the anchor finds the block', () => {
  const { view } = make()
  inside(view, 'intro')
  const first = blockReferenceAt('abc', view)
  const id = first.split('#^')[1]!
  expect(view.state.doc.textContent).toContain(` ^${id}`)
  expect(blockReferenceAt('abc', view)).toBe(first)
  expect(
    view.state.doc.nodeAt(findAnchor(view.state.doc, `^${id}`)!)?.textContent,
  ).toBe(`intro ^${id}`)
})
