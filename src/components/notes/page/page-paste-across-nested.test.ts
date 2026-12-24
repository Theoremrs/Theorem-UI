// A paste over a selection that spans blocks takes out what the person sees as selected and nothing else. A block that
// holds others (a parent) goes when it is selected, but the blocks nested in it that the selection did not reach stay,
// in reading order, at the parent's own depth (the level of the block that held them). One undo gives all back.
// A closed toggle inside the selection is selected whole: its body is out of sight but not out of the selection, so it
// goes with it (the person pointed at the toggle, and what it holds is not an unselected word they could see).
import { describe, expect, test } from 'bun:test'
import { blockView, createPage, outline, PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../lib/pages/registry/blocks-registration.json'
import type { NoteEngineDocument } from '../engine/document'
import { deleteAcross, pasteAcross } from './page-paste-write'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'

const capabilities = pageCapabilities(registrationJson)
type Tree = { id: string; text: string; children?: Tree[] }

function pageOf(trees: Tree[]) {
  const session = new PageSession(createPage('person'))
  const put = (tree: Tree, parent: string | null) => {
    session.createBlock(tree.id, { kind: 'paragraph', text: tree.text }, parent, { at: 'last' })
    for (const child of tree.children ?? []) put(child, tree.id)
  }
  for (const tree of trees) put(tree, null)
  session.closeGroup()
  const doc = {
    capabilities,
    session,
    owner: { edit: (label: string, run: (s: PageSession) => void) => { session.batch(label, run); return { status: 'accepted' } } },
  } as unknown as NoteEngineDocument
  return { session, doc }
}

const rows = (session: PageSession) =>
  outline(session.doc).ordered
    .filter(([id]) => !blockView(session.doc, id).trashed)
    .map(([id, depth]) => ({ id, depth, text: blockView(session.doc, id).text }))
const lines = (session: PageSession) => rows(session).map((row) => `${'  '.repeat(row.depth)}${row.text}`)
const line = (text: string) => ({ kind: 'paragraph', text }) as unknown as BlockSpec

const FAMILY: Tree[] = [
  { id: 'A', text: 'alpha' },
  { id: 'P', text: 'parent', children: [{ id: 'C1', text: 'c1' }, { id: 'C2', text: 'child two' }, { id: 'C3', text: 'c3 unselected' }] },
  { id: 'Z', text: 'zed' },
]

describe('paste over a range or marked blocks with nested blocks', () => {
  test('a range from one block into a nested one: the nested blocks after its end stay (one line pasted)', () => {
    const { session, doc } = pageOf(FAMILY)
    pasteAcross(doc, { kind: 'range', from: { blockId: 'A', offset: 2 }, to: { blockId: 'C2', offset: 3 } }, [line('X')])
    expect(lines(session)).toEqual(['alXld two', 'c3 unselected', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })

  test('two blocks pasted: the last block keeps its tail, and what follows it stays', () => {
    const { session, doc } = pageOf(FAMILY)
    pasteAcross(doc, { kind: 'range', from: { blockId: 'A', offset: 2 }, to: { blockId: 'C2', offset: 3 } }, [line('X'), line('Y')])
    expect(lines(session)).toEqual(['al', 'X', 'Y', 'ld two', 'c3 unselected', 'zed'])
  })

  test('a range that starts in a nested block and ends after it', () => {
    const { session, doc } = pageOf(FAMILY)
    pasteAcross(doc, { kind: 'range', from: { blockId: 'C2', offset: 2 }, to: { blockId: 'Z', offset: 1 } }, [line('X')])
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  chXed'])
  })

  test('marked blocks A and P: the children of P, which nobody marked, stay', () => {
    const { session, doc } = pageOf(FAMILY)
    pasteAcross(doc, { kind: 'blocks', ids: ['A', 'P'] }, [line('X')])
    expect(lines(session)).toEqual(['X', 'c1', 'child two', 'c3 unselected', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })

  test('a backwards range is the same range', () => {
    const { session, doc } = pageOf(FAMILY)
    pasteAcross(doc, { kind: 'range', from: { blockId: 'C2', offset: 3 }, to: { blockId: 'A', offset: 2 } }, [line('X')])
    expect(lines(session)).toEqual(['alXld two', 'c3 unselected', 'zed'])
  })

  test('a closed toggle between the ends goes whole, its hidden body with it', () => {
    const { session, doc } = pageOf([
      { id: 'A', text: 'alpha' },
      { id: 'T', text: 'toggle', children: [{ id: 'T1', text: 'hidden one' }] },
      { id: 'Z', text: 'zed' },
    ])
    pasteAcross(doc, { kind: 'range', from: { blockId: 'A', offset: 2 }, to: { blockId: 'Z', offset: 1 } }, [line('X')])
    expect(lines(session)).toEqual(['alXed'])
  })

  test('multi-block paste when to.blockId is emptied keeps its unselected nested children', () => {
    const { session, doc } = pageOf(FAMILY)
    pasteAcross(
      doc,
      { kind: 'range', from: { blockId: 'A', offset: 2 }, to: { blockId: 'P', offset: 'parent'.length } },
      [line('X'), line('Y')],
    )
    expect(lines(session)).toEqual(['al', 'X', 'Y', 'c1', 'child two', 'c3 unselected', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })

  test('multi-block paste when from.blockId is an emptied ancestor keeps to.blockId tail and siblings', () => {
    const { session, doc } = pageOf(FAMILY)
    pasteAcross(
      doc,
      { kind: 'range', from: { blockId: 'P', offset: 0 }, to: { blockId: 'C2', offset: 3 } },
      [line('X'), line('Y')],
    )
    expect(lines(session)).toEqual(['alpha', 'X', 'Y', 'ld two', 'c3 unselected', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })

  test('multi-block paste starting inside a parent and ending in its child places pasted blocks in reading order', () => {
    const { session, doc } = pageOf(FAMILY)
    pasteAcross(
      doc,
      { kind: 'range', from: { blockId: 'P', offset: 2 }, to: { blockId: 'C2', offset: 3 } },
      [line('X'), line('Y')],
    )
    expect(lines(session)).toEqual(['alpha', 'pa', '  X', '  Y', '  ld two', '  c3 unselected', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })

  test('single-line paste or typing over a cross-block range returns caret offset immediately after inserted text', () => {
    const { session, doc } = pageOf(FAMILY)
    const placed = pasteAcross(
      doc,
      { kind: 'range', from: { blockId: 'A', offset: 2 }, to: { blockId: 'C2', offset: 3 } },
      [line('Q')],
    )
    expect(placed).toEqual({ anchor: 'A', offset: 3 })
    expect(lines(session)).toEqual(['alQld two', 'c3 unselected', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })

  test('deleteAcross on marked blocks removes selected blocks and keeps unselected nested children, undoable in 1 step', () => {
    const { session, doc } = pageOf(FAMILY)
    const placed = deleteAcross(doc, { kind: 'blocks', ids: ['A', 'P'] })
    expect(placed).toEqual({ anchor: 'C1', offset: 0 })
    expect(lines(session)).toEqual(['c1', 'child two', 'c3 unselected', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })

  test('deleteAcross on all blocks empties the page in 1 undo step', () => {
    const { session, doc } = pageOf(FAMILY)
    const placed = deleteAcross(doc, { kind: 'blocks', ids: ['A', 'Z'] })
    expect(placed).toEqual({ anchor: null, offset: 0 })
    expect(lines(session)).toEqual([])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })

  test('deleteAcross on forward and backward ranges across nested blocks joins ends and keeps unselected children', () => {
    const fwd = pageOf(FAMILY)
    expect(
      deleteAcross(fwd.doc, { kind: 'range', from: { blockId: 'A', offset: 2 }, to: { blockId: 'C2', offset: 3 } }),
    ).toEqual({ anchor: 'A', offset: 2 })
    expect(lines(fwd.session)).toEqual(['alld two', 'c3 unselected', 'zed'])
    expect(fwd.session.undo()).toBe(true)
    expect(lines(fwd.session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])

    const bwd = pageOf(FAMILY)
    expect(
      deleteAcross(bwd.doc, { kind: 'range', from: { blockId: 'C2', offset: 3 }, to: { blockId: 'P', offset: 2 } }),
    ).toEqual({ anchor: 'P', offset: 2 })
    expect(lines(bwd.session)).toEqual(['alpha', 'pald two', '  c3 unselected', 'zed'])
    expect(bwd.session.undo()).toBe(true)
    expect(lines(bwd.session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', 'zed'])
  })
})

// A small seeded generator, so a failure can be run again.
function random(seed: number) {
  let state = seed
  return (below: number) => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return Math.floor((state / 4294967296) * below)
  }
}

function randomForest(next: (n: number) => number): Tree[] {
  let count = 0
  const build = (depth: number): Tree => {
    count += 1
    const id = `b${count}`
    const kids = depth < 3 && next(3) === 0 ? 1 + next(3) : 0
    return { id, text: `w${count}x${'abcdef'.slice(0, 1 + next(6))}`, children: Array.from({ length: kids }, () => build(depth + 1)) }
  }
  return Array.from({ length: 2 + next(4) }, () => build(0))
}

describe('every word the selection did not reach is still there, in reading order', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    test(`random page ${seed}`, () => {
      const next = random(seed)
      const { session, doc } = pageOf(randomForest(next))
      const before = rows(session)
      const startedAs = lines(session)
      const pick = () => {
        const at = next(before.length)
        return { at, row: before[at]!, offset: next(before[at]!.text.length + 1) }
      }
      const a = pick()
      const b = pick()
      const marked = next(4) === 0
      const pasted = next(3) === 0 ? [line('§1'), line('§2')] : [line('§1')]
      // A selection inside one block is a plain paste of the editor's own, not an "across" one: skip it.
      if (!marked && a.at === b.at) return
      let prefix: string[]
      let suffix: string[]
      if (marked) {
        const ids = [a.row.id, b.row.id]
        const from = Math.min(a.at, b.at)
        const to = Math.max(a.at, b.at)
        // What the drag marks: the blocks from the first to the last marked, in reading order (a marked block that holds
        // blocks nobody marked leaves those standing).
        prefix = before.slice(0, from).map((row) => row.text)
        suffix = before.slice(to + 1).map((row) => row.text)
        pasteAcross(doc, { kind: 'blocks', ids }, pasted)
      } else {
        const [first, last] = a.at < b.at || (a.at === b.at && a.offset <= b.offset) ? [a, b] : [b, a]
        const same = first.at === last.at
        prefix = [
          ...before.slice(0, first.at).map((row) => row.text),
          first.row.text.slice(0, first.offset),
        ]
        suffix = [
          ...(same ? [] : [last.row.text.slice(last.offset)]),
          ...(same ? [first.row.text.slice(last.offset)] : []),
          ...before.slice(last.at + 1).map((row) => row.text),
        ]
        pasteAcross(doc, { kind: 'range', from: { blockId: a.row.id, offset: a.offset }, to: { blockId: b.row.id, offset: b.offset } }, pasted)
      }
      const pastedText = pasted.map((spec) => spec.text).join('')
      const stream = rows(session).map((row) => row.text).join('')
      expect(stream).toBe(`${prefix.join('')}${pastedText}${suffix.join('')}`)
      expect(session.undo()).toBe(true)
      expect(lines(session)).toEqual(startedAs)
    })
  }
})
