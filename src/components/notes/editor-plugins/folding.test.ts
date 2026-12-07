// SOURCING: bun:test over a real EditorView (test-doc.ts) with the folding plugin
import { afterEach, expect, test } from 'bun:test'
import { TextSelection } from '@milkdown/kit/prose/state'
import {
  foldAt,
  foldedIn,
  foldingPlugin,
  foldKey,
  setFolds,
  toggleFold,
} from './folding'
import { docOf, h, p, viewOf } from './test-doc'

afterEach(() => (document.body.innerHTML = ''))

const doc = docOf(h(1, 'A'), p('under a'), h(1, 'B'), p('under b'))

test('folding a heading hides its section and draws a chevron', () => {
  const { view } = viewOf(doc, [foldingPlugin()])
  expect(view.dom.querySelectorAll('[data-note-fold]').length).toBe(2)
  expect(view.dom.querySelector('.note-fold-hidden')).toBeNull()
  view.dispatch(view.state.tr.setMeta(foldKey, toggleFold('h1:a')))
  const hidden = [...view.dom.querySelectorAll('.note-fold-hidden')]
  expect(hidden.map((el) => el.textContent)).toEqual(['under a'])
  expect([...foldedIn(view.state)]).toEqual(['h1:a'])
})

test('clicking a chevron toggles the fold', () => {
  const { view } = viewOf(doc, [foldingPlugin()])
  view.dom
    .querySelector<HTMLElement>('[data-note-fold="h1:b"]')!
    .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  view.someProp('handleClickOn', (f) =>
    f(
      view,
      1,
      view.state.doc,
      0,
      {
        target: view.dom.querySelector('[data-note-fold="h1:b"]'),
      } as unknown as MouseEvent,
      true,
    ),
  )
  expect(foldedIn(view.state).has('h1:b')).toBe(true)
})

test('setFolds restores a remembered set, and foldAt finds the cursor heading', () => {
  const { view } = viewOf(doc, [foldingPlugin()])
  view.dispatch(view.state.tr.setMeta(foldKey, setFolds(['h1:b'])))
  expect([...foldedIn(view.state)]).toEqual(['h1:b'])
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, 5)),
  )
  expect(foldAt(view.state)).toBe('h1:a')
})
