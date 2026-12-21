// What a composer needs of the session beyond single edits, against the real block registration: a
// Markdown shortcut's several writes as one undo step (and rolled back whole when one is refused), Enter
// and Backspace as split and join, caret anchors that survive another origin's edits, marks restored with
// the text an undo puts back, and a draft re-imported without an undo step.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { readFileSync } from 'node:fs'
import { PageEditError, pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'
import { blockView, checkedFlags, createBlock, createPage, loadPage, marksOf, outline } from '../src/page.ts'
import { PageSession, type PageChange } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
const registration = JSON.parse(
  readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
) as RegistrationLike
const caps = pageCapabilities(registration)
const open = (actor = 'person') => new PageSession(loadPage(bytes, actor))
const text = (session: PageSession, id: string) => blockView(session.doc, id).text
const marks = (session: PageSession, id: string) =>
  marksOf(session.doc, id).map((m) => [m.name, text(session, id).slice(m.start, m.end), m.value])
const order = (session: PageSession) => outline(session.doc).ordered
const changes = (session: PageSession) => {
  const seen: PageChange[] = []
  session.onChange((change) => seen.push(change))
  return seen
}

const code = (fn: () => unknown): string => {
  try {
    fn()
  } catch (error) {
    if (error instanceof PageEditError) return error.code
    throw error
  }
  throw new Error('expected a refusal')
}

/** The peer `agent` makes `edit`; `session` receives it as remote bytes. */
function fromAgent(session: PageSession, agent: PageSession, edit: (agent: PageSession) => void) {
  const since = agent.heads()
  edit(agent)
  session.importRemote(agent.exportSince(since))
}

describe('batch', () => {
  test("a Markdown heading shortcut is one change event, one undo step and one redo step", () => {
    const session = open()
    const seen = changes(session)
    // The person typed "# " at the start of block a, and the grammar turns it into a level-1 heading.
    session.insertText('a', 0, '# ')
    session.closeGroup()
    seen.length = 0
    session.batch('markdown heading', (tx) => {
      tx.deleteText('a', 0, 2)
      tx.changeKind('a', 'heading', caps, { level: 1 })
      tx.setMark('a', 0, 5, 'italic', true, 'after')
    })
    expect(seen).toEqual([{ origin: 'local', blocks: new Set(['a']), structure: false }])
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'heading', text: 'alpha!', attrs: { level: 1 } })
    // Every change the batch made carries its label.
    const messages = A.getHistory(session.doc)
      .slice(-3)
      .map((state) => state.change.message)
    expect(messages).toEqual(['markdown heading', 'markdown heading', 'markdown heading'])

    expect(session.undo()).toBe(true)
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'paragraph', text: '# alpha!' })
    expect(marks(session, 'a')).toEqual([['link', 'alpha', 'https://example.test/a']])
    expect(session.redo()).toBe(true)
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'heading', text: 'alpha!', attrs: { level: 1 } })
    // The redo is one step too: one undo takes it all back, the next undoes the typing.
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe('# alpha!')
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe('alpha!')
    expect(session.canUndo).toBe(false)
  })

  test('a refused write rolls the whole batch back, rethrows, and leaves the redo stack as it was', () => {
    const session = open()
    session.insertText('b', 0, 'x')
    session.undo()
    expect(session.canRedo).toBe(true)
    const seen = changes(session)
    expect(
      code(() =>
        session.batch('bad shortcut', (tx) => {
          tx.deleteText('a', 0, 2)
          // A heading needs a level: refused after the text was already cut.
          tx.changeKind('a', 'heading', caps)
        }),
      ),
    ).toBe('field_required')
    expect(text(session, 'a')).toBe('alpha!')
    expect(marks(session, 'a')).toEqual([['link', 'alpha', 'https://example.test/a']])
    expect(session.canUndo).toBe(false)
    expect(session.canRedo).toBe(true)
    // Listeners hear one change for the batch and its reversal together.
    expect(seen).toHaveLength(1)
  })

  test("a nested batch's failure reverts only its own writes when the outer batch carries on", () => {
    const session = open()
    session.batch('outer', (tx) => {
      tx.insertText('c', 5, '!')
      try {
        tx.batch('inner', (inner) => {
          inner.insertText('c', 0, 'gone ')
          inner.changeKind('c', 'heading', caps)
        })
      } catch (error) {
        expect((error as PageEditError).code).toBe('field_required')
      }
      tx.insertText('c', 0, '> ')
    })
    expect(text(session, 'c')).toBe('> child!')
    expect(session.undo()).toBe(true)
    expect(text(session, 'c')).toBe('child')
    expect(session.canUndo).toBe(false)
  })

  test('a batch is synchronous and may not take remote bytes, undo, redo or replace the page', () => {
    const session = open()
    const agent = open('agent')
    agent.insertText('a', 0, 'z')
    expect(() => session.batch('async', async () => {})).toThrow('synchronous')
    expect(() => session.batch('remote', (tx) => tx.importRemote(agent.save()))).toThrow('inside a batch')
    expect(() => session.batch('undo', (tx) => tx.undo())).toThrow('inside a batch')
    expect(() => session.batch('reset', (tx) => tx.replaceDocument(createPage('x')))).toThrow('inside a batch')
    expect(text(session, 'a')).toBe('alpha!')
  })

  test('joinPrevious: the grammar step joins the typing still open, and one undo reverts both', () => {
    const session = open()
    // The person types a fence opener; the grammar turns the block into code at once.
    session.insertText('a', 0, '```')
    const seen = changes(session)
    session.batch(
      'code fence',
      (tx) => {
        tx.deleteText('a', 0, 3)
        tx.changeKind('a', 'code', caps)
      },
      { joinPrevious: true },
    )
    expect(seen).toHaveLength(1)
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'code', text: 'alpha!' })
    expect(session.undo()).toBe(true)
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'paragraph', text: 'alpha!' })
    expect(marks(session, 'a')).toEqual([['link', 'alpha', 'https://example.test/a']])
    expect(session.canUndo).toBe(false)
    // Redo puts the typing and the step back together.
    expect(session.redo()).toBe(true)
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'code', text: 'alpha!' })
    // The step closed when the batch ended: later typing is a step of its own.
    session.insertText('a', 6, '?')
    expect(session.undo()).toBe(true)
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'code', text: 'alpha!' })
  })

  test('without joinPrevious the same edits undo as two steps', () => {
    const session = open()
    session.insertText('a', 0, '```')
    session.batch('code fence', (tx) => {
      tx.deleteText('a', 0, 3)
      tx.changeKind('a', 'code', caps)
    })
    expect(session.undo()).toBe(true)
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'paragraph', text: '```alpha!' })
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe('alpha!')
  })

  test('joinPrevious with no step open starts its own; after a closed step it does not reach back', () => {
    const session = open()
    session.insertText('a', 0, '```')
    session.closeGroup()
    session.batch('code fence', (tx) => tx.deleteText('a', 0, 3), { joinPrevious: true })
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe('```alpha!')
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe('alpha!')
  })

  test('a refused joinPrevious batch reverts only its own writes; the typing it joined stays one step', () => {
    const session = open()
    session.insertText('a', 0, '# ')
    expect(
      code(() =>
        session.batch(
          'bad heading',
          (tx) => {
            tx.deleteText('a', 0, 2)
            tx.changeKind('a', 'heading', caps)
          },
          { joinPrevious: true },
        ),
      ),
    ).toBe('field_required')
    expect(text(session, 'a')).toBe('# alpha!')
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe('alpha!')
    expect(session.canUndo).toBe(false)
  })
})

describe('splitBlock', () => {
  test("Enter inside a marked word: the tail and its link go to a new next sibling, undone as one step", () => {
    const session = open()
    session.splitBlock('a', 3, 'a2', caps)
    expect(text(session, 'a')).toBe('alp')
    expect(blockView(session.doc, 'a2')).toMatchObject({ kind: 'paragraph', text: 'ha!', parent: null })
    expect(marks(session, 'a2')).toEqual([['link', 'ha', 'https://example.test/a']])
    expect(marks(session, 'a')).toEqual([['link', 'alp', 'https://example.test/a']])
    const ids = order(session).map(([id]) => id)
    expect(ids.indexOf('a2')).toBe(ids.indexOf('a') + 1)
    expect(session.undo()).toBe(true)
    // The text and the link over it are back; the new block is parked, never removed.
    expect(text(session, 'a')).toBe('alpha!')
    expect(marks(session, 'a')).toEqual([['link', 'alpha', 'https://example.test/a']])
    expect(blockView(session.doc, 'a2').trashed).toBe(true)
    expect(session.redo()).toBe(true)
    expect(text(session, 'a')).toBe('alp')
    expect(blockView(session.doc, 'a2')).toMatchObject({ text: 'ha!', trashed: false })
  })

  test('a block with children gets the tail as its first child, so reading order holds', () => {
    const session = open()
    const at = text(session, 'b').indexOf('world')
    session.splitBlock('b', at, 'b2', caps, { kind: 'heading', attrs: { level: 3 } })
    expect(blockView(session.doc, 'b2')).toMatchObject({ kind: 'heading', parent: 'b', attrs: { level: 3 } })
    expect(marks(session, 'b2')).toEqual([['bold', 'world', true]])
    const ids = order(session).map(([id]) => id)
    expect(ids.slice(ids.indexOf('b'), ids.indexOf('b') + 3)).toEqual(['b', 'b2', 'c'])
  })

  test('refusals: inside a surrogate pair, past the text, a kind without text, a missing level', () => {
    const session = open()
    const emoji = text(session, 'b').indexOf('👨')
    expect(code(() => session.splitBlock('b', emoji + 1, 'x', caps))).toBe('offset_out_of_range')
    expect(code(() => session.splitBlock('a', 99, 'x', caps))).toBe('offset_out_of_range')
    expect(code(() => session.splitBlock('a', 1, 'x', caps, { kind: 'divider' }))).toBe('block_not_text')
    expect(code(() => session.splitBlock('u', 0, 'x', caps))).toBe('kind_unregistered')
    expect(code(() => session.splitBlock('a', 1, 'x', caps, { kind: 'heading' }))).toBe('field_required')
    expect(session.doc.blocks.x).toBeUndefined()
    expect(session.canUndo).toBe(false)
  })

  test("a checklist split at a line's start takes whole lines and their ticks", () => {
    const session = open()
    session.createBlock('todo', { kind: 'checklist', text: 'one\ntwo\nthree' }, null, { at: 'last' })
    session.setChecked('todo', [true, true, false])
    session.closeGroup()
    session.splitBlock('todo', 'one\n'.length, 'todo2', caps, { kind: 'checklist' })
    expect(text(session, 'todo2')).toBe('two\nthree')
    expect(checkedFlags(blockView(session.doc, 'todo2'))).toEqual([true, false])
    expect(text(session, 'todo')).toBe('one\n')
    expect(checkedFlags(blockView(session.doc, 'todo'))).toEqual([true, false])
  })
})

describe('joinBlocks', () => {
  test("Backspace at a child's start: its text joins its parent without the parent's bold growing over it", () => {
    const session = open()
    const before = text(session, 'b')
    const offset = session.joinBlocks('c', 'b', caps)
    expect(offset).toBe(before.length)
    expect(text(session, 'b')).toBe(`${before}child`)
    // "world" ends b and its bold grows forward: the joined text is not bold.
    expect(marks(session, 'b')).toEqual([['bold', 'world', true]])
    expect(blockView(session.doc, 'c').trashed).toBe(true)
    expect(session.undo()).toBe(true)
    expect(text(session, 'b')).toBe(before)
    expect(blockView(session.doc, 'c')).toMatchObject({ trashed: false, parent: 'b', text: 'child' })
  })

  test("the joined block's marks and children come along; undo puts the children back under it", () => {
    const session = open()
    session.joinBlocks('b', 'h', caps)
    expect(text(session, 'h')).toBe('Titlehéllo 👨‍👩‍👧‍👦 world')
    expect(marks(session, 'h')).toEqual([['bold', 'world', true]])
    // c was b's child; it keeps its place in reading order, one level up.
    const shape = order(session)
    expect(shape.slice(0, 2)).toEqual([
      ['h', 0],
      ['c', 0],
    ])
    expect(session.undo()).toBe(true)
    expect(blockView(session.doc, 'c').parent).toBe('b')
    expect(order(session).slice(0, 3)).toEqual([
      ['h', 0],
      ['b', 0],
      ['c', 1],
    ])
  })

  test('code takes the text without marks; a block cannot join into its own subtree or a kind without text', () => {
    const session = open()
    session.createBlock('k', { kind: 'code', text: 'let x' }, null, { at: 'last' })
    session.closeGroup()
    session.joinBlocks('a', 'k', caps)
    expect(text(session, 'k')).toBe('let xalpha!')
    expect(marksOf(session.doc, 'k')).toEqual([])
    expect(code(() => session.joinBlocks('b', 'c', caps))).toBe('join_into_own_subtree')
    expect(code(() => session.joinBlocks('u', 'c', caps))).toBe('kind_unregistered')
    expect(code(() => session.joinBlocks('c', 'a', caps))).toBe('block_trashed')
  })
})

describe('undo of a deletion', () => {
  test('puts back the marks over the deleted text, unless another origin changed the kind since', () => {
    const session = open()
    const world = text(session, 'b').indexOf('world')
    session.deleteText('b', world, 5)
    expect(session.undo()).toBe(true)
    expect(marks(session, 'b')).toEqual([['bold', 'world', true]])

    // Code declares no marks, and admission refuses a batch that writes one: the undo writes the text alone.
    const agent = open('agent')
    session.importRemote(agent.save())
    session.deleteText('b', world, 5)
    fromAgent(session, agent, (peer) => peer.changeKind('b', 'code', caps))
    expect(session.undo()).toBe(true)
    expect(text(session, 'b')).toContain('world')
    const undoOps = A.decodeChange(A.getLastLocalChange(session.doc) as Uint8Array).ops
    expect(undoOps.some((op) => op.action === 'markBegin')).toBe(false)
    expect(undoOps.length).toBeGreaterThan(0)
  })

  test('typing, deleting it, undoing the deletion and then the typing leaves no trace of either', () => {
    const session = open()
    session.insertText('c', 5, ' typed')
    session.closeGroup()
    session.deleteText('c', 5, 6)
    expect(session.undo()).toBe(true)
    expect(text(session, 'c')).toBe('child typed')
    // The characters the undo put back stand for the typed ones.
    expect(session.undo()).toBe(true)
    expect(text(session, 'c')).toBe('child')
    expect(session.redo()).toBe(true)
    expect(session.redo()).toBe(true)
    expect(text(session, 'c')).toBe('child')
    expect(session.undo()).toBe(true)
    expect(session.undo()).toBe(true)
    expect(text(session, 'c')).toBe('child')
  })

  test('a bold made after typing is redone over the retyped text', () => {
    const session = open()
    session.insertText('c', 5, ' new')
    session.closeGroup()
    session.setMark('c', 6, 9, 'bold', true, 'after')
    session.undo()
    session.undo()
    expect(text(session, 'c')).toBe('child')
    session.redo()
    session.redo()
    expect(text(session, 'c')).toBe('child new')
    expect(marks(session, 'c')).toEqual([['bold', 'new', true]])
  })
})

describe('cursor anchors', () => {
  test("a caret stays after its character through another origin's edits", () => {
    const session = open()
    const agent = open('agent')
    const anchor = session.captureCursor('a', 3) // alp|ha!
    // Text inserted at the caret goes after it; text before it moves it.
    fromAgent(session, agent, (peer) => peer.insertText('a', 3, 'XX'))
    expect(session.resolveCursor(anchor)).toEqual({ block: 'a', index: 3 })
    fromAgent(session, agent, (peer) => peer.insertText('a', 0, '>> '))
    expect(session.resolveCursor(anchor)).toEqual({ block: 'a', index: 6 })
    // The character left of the caret is deleted: the caret stays where it stood.
    fromAgent(session, agent, (peer) => peer.deleteText('a', 4, 2)) // ">> a|lp..." loses "lp"
    expect(text(session, 'a')).toBe('>> aXXha!')
    expect(session.resolveCursor(anchor)).toEqual({ block: 'a', index: 4 })
  })

  test("through the person's own undo, at the start, after an emoji, and nowhere once trashed", () => {
    const session = open()
    const anchor = session.captureCursor('c', 5)
    session.insertText('c', 0, 'my ')
    expect(session.resolveCursor(anchor)?.index).toBe(8)
    session.undo()
    expect(session.resolveCursor(anchor)?.index).toBe(5)
    const start = session.captureCursor('c', 0)
    session.insertText('c', 0, 'x')
    expect(session.resolveCursor(start)?.index).toBe(0)
    const afterEmoji = text(session, 'b').indexOf(' world')
    const emojiAnchor = session.captureCursor('b', afterEmoji)
    session.insertText('b', 0, '¡')
    expect(session.resolveCursor(emojiAnchor)?.index).toBe(afterEmoji + 1)
    // An anchor is plain JSON.
    expect(JSON.parse(JSON.stringify(emojiAnchor))).toEqual(emojiAnchor)
    session.trashBlock('c')
    expect(session.resolveCursor(anchor)).toBeNull()
    expect(session.resolveCursor({ block: 'missing', cursor: null })).toBeNull()
  })
})

describe('replaceDocument', () => {
  test('re-imports a draft without an undo step, reporting every block of both pages', () => {
    const session = open()
    session.insertText('a', 0, 'typed ')
    const seen = changes(session)
    const draft = A.change(createPage('person'), (d) =>
      createBlock(d, 'p1', { kind: 'paragraph', text: 'an edited message' }, null, { at: 'first' }),
    )
    session.replaceDocument(draft)
    expect(session.canUndo).toBe(false)
    expect(session.canRedo).toBe(false)
    expect(order(session)).toEqual([['p1', 0]])
    expect(seen).toHaveLength(1)
    expect(seen[0]?.origin).toBe('reset')
    expect(seen[0]?.structure).toBe(true)
    expect([...(seen[0]?.blocks ?? [])].sort()).toEqual(['a', 'b', 'c', 'h', 'p1', 'u'])
    // Editing goes on from the new page.
    session.insertText('p1', 0, 'Re: ')
    expect(session.undo()).toBe(true)
    expect(text(session, 'p1')).toBe('an edited message')
  })
})

describe('attribute values', () => {
  test('integers are stored as integers at any depth, written whole or one attribute at a time', () => {
    const session = open()
    const value = { level: 3, nested: { n: 2, deeper: [1, { k: 4 }] } }
    session.createBlock('x', { kind: 'paragraph', attrs: value }, null, { at: 'last' })
    expect(blockView(session.doc, 'x').attrs).toEqual(value)
    session.batch('attrs', (tx) => tx.changeKind('x', 'heading', caps, { level: 2 }))
    expect(blockView(session.doc, 'x').attrs.level).toBe(2)
    // As the Rust page reads them: Automerge integers, not maps holding a value.
    const stored = session.doc.blocks.x?.attrs as Record<string, unknown>
    expect(typeof stored.level).toBe('number')
    expect(typeof (stored.nested as Record<string, unknown>).n).toBe('number')
  })
})

