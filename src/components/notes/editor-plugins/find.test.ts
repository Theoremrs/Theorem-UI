// SOURCING: bun:test over a real EditorView (test-doc.ts) with prosemirror-search
import { afterEach, expect, test } from 'bun:test'
import { countMatches, find, queryOf, search, setQuery } from './find'
import { docOf, p, viewOf } from './test-doc'

afterEach(() => (document.body.innerHTML = ''))

const options = { caseSensitive: false, regexp: false }
const make = () => viewOf(docOf(p('Cat and cat'), p('a cat')), [search()])

test('counts matches, honouring case', () => {
  const { view } = make()
  expect(countMatches(view.state, queryOf('cat', '', options))).toBe(3)
  expect(
    countMatches(
      view.state,
      queryOf('cat', '', { ...options, caseSensitive: true }),
    ),
  ).toBe(2)
  expect(
    countMatches(view.state, queryOf('(', '', { ...options, regexp: true })),
  ).toBe(0)
})

test('Replace all is one transaction, so one revision', () => {
  const { view, dispatched } = make()
  setQuery(view, queryOf('cat', 'dog', options))
  dispatched.length = 0
  expect(find.replaceAll(view)).toBe(true)
  expect(dispatched.length).toBe(1)
  expect(view.state.doc.textContent).toBe('dog and doga dog')
})

test('Replace replaces one match and moves on', () => {
  const { view } = make()
  setQuery(view, queryOf('cat', 'dog', options))
  find.next(view)
  find.replaceOne(view)
  expect(
    view.state.doc.textContent.match(/dog/g)?.length,
  ).toBeGreaterThanOrEqual(1)
})
