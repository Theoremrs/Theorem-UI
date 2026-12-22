// An App as a page (`conversation_apps.rs`: one depth-0 code block, form in `language`, state in `appState`),
// and state collections that survive two peers making the same one.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  APP_STATE_KEY,
  appSource,
  createAppPage,
  readCollection,
  reviseAppSource,
  writeCollection,
} from '../src/app.ts'
import type { AppPageRoot } from '../src/app.ts'
import { createBlock, editText, loadPage } from '../src/page.ts'

const state = (doc: A.Doc<AppPageRoot>) => doc.appState as Record<string, unknown>

describe('an App page', () => {
  test('is founded with the four root registers, then holds its one code block and an empty state map', () => {
    const app = createAppPage('writer', 'src', '<p>Hi</p>', 'html-app')
    const [founding, layout] = A.getHistory(app)
    expect(Object.keys(founding!.snapshot).sort()).toEqual(['blocks', 'format', 'legacyAliases', 'schemaVersion'])
    expect(layout).toBeDefined()
    expect(appSource(app)).toEqual({ blockId: 'src', source: '<p>Hi</p>', form: 'html-app' })
    expect(state(app as A.Doc<AppPageRoot>)).toEqual({})
    // It reads back the same from its saved bytes.
    expect(appSource(loadPage(A.save(app), 'reader'))?.source).toBe('<p>Hi</p>')
  })

  test('another layout is no App: two blocks, a nested block, or a block that is not code', () => {
    const two = A.change(createAppPage('w', 'src', 'x', 'observable'), (draft) =>
      createBlock(draft, 'p', { kind: 'paragraph', text: 'note' }, null, { at: 'last' }),
    )
    expect(appSource(two)).toBeNull()
    const nested = A.change(createAppPage('w', 'src', 'x', 'observable'), (draft) =>
      createBlock(draft, 'child', { kind: 'paragraph', text: 'inside' }, 'src', { at: 'last' }),
    )
    expect(appSource(nested)).toBeNull()
    expect(appSource(createAppPage('w', 'src', 'x', '')))?.toMatchObject({ form: 'html-app' })
  })

  test('a revised source is one splice: a peer editing elsewhere in it keeps its edit', () => {
    const base = createAppPage('writer', 'src', '<p>Hello world</p>', 'html-app')
    const peer = A.change(A.clone(base, { actor: 'aa01' }), (draft) => editText(draft, 'src', 3, 0, 'Oh, '))
    const ours = reviseAppSource(base, '<p>Hello there world</p>')
    expect(appSource(A.merge(ours, peer))?.source).toBe('<p>Oh, Hello there world</p>')
    expect(reviseAppSource(ours, '<p>Hello there world</p>')).toBe(ours)
  })

  test('a source whose emoji differs only in its second half is written whole, not through half a pair', () => {
    const base = createAppPage('writer', 'src', '<p>Ship it 🚀 now</p>', 'html-app')
    expect(appSource(reviseAppSource(base, '<p>Ship it 👍 now</p>'))?.source).toBe('<p>Ship it 👍 now</p>')
    const smiles = createAppPage('writer', 'src', 'a😀b', 'html-app')
    expect(appSource(reviseAppSource(smiles, 'a😁b'))?.source).toBe('a😁b')
  })
})

describe('state collections', () => {
  test('hold any JSON, strings as scalars rather than text', () => {
    const app = A.change(createAppPage('w', 'src', 'x', 'html-app'), (draft) =>
      writeCollection(state(draft as A.Doc<AppPageRoot>), undefined, 'todos', 'a', {
        title: 'Milk',
        done: false,
        n: 3,
        tags: ['x', { y: 'z' }],
      }),
    ) as A.Doc<AppPageRoot>
    const todo = (state(app).todos as Record<string, Record<string, unknown>>).a!
    expect(todo.title).toBeInstanceOf(A.ImmutableString)
    expect(readCollection(state(app), 'todos')).toEqual({ a: { title: 'Milk', done: false, n: 3, tags: ['x', { y: 'z' }] } })
    expect(APP_STATE_KEY).toBe('appState')
  })

  test('two peers making one collection keep both keys, and the next write ends the conflict', () => {
    const base = createAppPage('w', 'src', 'x', 'html-app') as A.Doc<AppPageRoot>
    const write = (doc: A.Doc<AppPageRoot>, key: string, value: unknown) =>
      A.change(doc, (draft) => writeCollection(state(draft), state(doc), 'todos', key, value))
    const left = write(A.clone(base, { actor: 'aa01' }), 'a', 'from left')
    const right = write(A.clone(base, { actor: 'bb02' }), 'b', 'from right')
    let merged = A.merge(left, right)
    expect(A.getConflicts(state(merged), 'todos')).toBeDefined()
    expect(readCollection(state(merged), 'todos')).toEqual({ a: 'from left', b: 'from right' })
    // Removing a key held only by the copy Automerge does not show keeps it removed.
    const hidden = Object.keys(readCollection(state(merged), 'todos')).find(
      (key) => !(key in (state(merged).todos as object)),
    )!
    merged = write(merged, hidden, undefined)
    expect(A.getConflicts(state(merged), 'todos')).toBeUndefined()
    expect(Object.keys(readCollection(state(merged), 'todos'))).toEqual([hidden === 'a' ? 'b' : 'a'])
  })
})
