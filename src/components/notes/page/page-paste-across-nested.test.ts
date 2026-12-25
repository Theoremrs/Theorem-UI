// A paste over a selection that spans blocks takes out what the person sees as selected and nothing else. A block that
// holds others (a parent) goes when it is selected, but the blocks nested in it that the selection did not reach stay,
// in reading order, at the parent's own depth (the level of the block that held them). One undo gives all back.
// A closed toggle inside the selection is selected whole: its body is out of sight but not out of the selection, so it
// goes with it (the person pointed at the toggle, and what it holds is not an unselected word they could see).
import { describe, expect, test } from 'bun:test'
import { blockView, createPage, outline, PageSession, pageCapabilities, sectionBlocks, subtreeBlocks } from '@theorem/automerge-editorjs'
import type { PageSliceSpec } from '@theorem/automerge-editorjs'
import { pageOwner } from '../../../lib/pages/editorcn-owner'
import registrationJson from '../../../lib/pages/registry/blocks-registration.json'
import type { NoteEngineDocument } from '../engine/document'
import { deleteAcross, pasteAcross, pasteBlocks, placeUploaded } from './page-paste-write'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'

const capabilities = pageCapabilities(registrationJson)
type Tree = { id: string; kind?: string; text: string; attrs?: Record<string, unknown>; children?: Tree[] }

function pageOf(trees: Tree[], slice?: PageSliceSpec) {
  const session = new PageSession(createPage('person'))
  const put = (tree: Tree, parent: string | null) => {
    session.createBlock(
      tree.id,
      { kind: tree.kind ?? 'paragraph', text: tree.text, ...(tree.attrs ? { attrs: tree.attrs } : {}) },
      parent,
      { at: 'last' },
    )
    for (const child of tree.children ?? []) put(child, tree.id)
  }
  for (const tree of trees) put(tree, null)
  session.closeGroup()
  const owner =
    slice === undefined
      ? { edit: (label: string, run: (s: PageSession) => void) => { session.batch(label, run); return { status: 'accepted' } } }
      : pageOwner({ session, capabilities, slice })
  const doc = { capabilities, session, owner } as unknown as NoteEngineDocument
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

  test('pasteBlocks replacing a single parent block (Cmd+A inside parent) keeps unselected nested children and grandchildren', () => {
    const { session, doc } = pageOf([
      { id: 'A', text: 'alpha' },
      {
        id: 'P',
        text: 'parent text',
        children: [
          { id: 'C1', text: 'c1' },
          { id: 'C2', text: 'c2' },
          { id: 'C3', text: 'c3', children: [{ id: 'G', text: 'grand' }] },
        ],
      },
      { id: 'Z', text: 'zed' },
    ])
    const placed = pasteBlocks(doc, [line('One'), line('Two')], 'P', {
      blockId: 'P',
      start: 0,
      end: 'parent text'.length,
    })
    expect('error' in placed).toBe(false)
    expect(lines(session)).toEqual(['alpha', 'One', 'Two', 'c1', 'c2', 'c3', '  grand', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', 'parent text', '  c1', '  c2', '  c3', '    grand', 'zed'])
  })

  test('pasteBlocks into an already-empty parent block keeps its nested children in reading order', () => {
    const { session, doc } = pageOf([
      { id: 'A', text: 'alpha' },
      { id: 'P', text: '', children: [{ id: 'C1', text: 'c1' }, { id: 'C2', text: 'c2' }] },
      { id: 'Z', text: 'zed' },
    ])
    const placed = pasteBlocks(doc, [line('One'), line('Two')], 'P')
    expect('error' in placed).toBe(false)
    expect(lines(session)).toEqual(['alpha', 'One', 'Two', 'c1', 'c2', 'zed'])
    expect(session.undo()).toBe(true)
    expect(lines(session)).toEqual(['alpha', '', '  c1', '  c2', 'zed'])
  })

  test('block slice: pasteAcross and deleteAcross including protected slice root do not crash or leak children outside slice', () => {
    const d1 = pageOf(
      [
        { id: 'P', text: 'parent', children: [{ id: 'C1', text: 'c1' }, { id: 'C2', text: 'c2' }] },
        { id: 'Z', text: 'outside' },
      ],
      { kind: 'block', blockId: 'P' },
    )
    const p1 = pasteAcross(d1.doc, { kind: 'blocks', ids: ['P', 'C1'] }, [line('X')])
    expect('error' in p1).toBe(false)
    expect(blockView(d1.session.doc, 'P').trashed).toBe(false)
    expect(blockView(d1.session.doc, 'P').text).toBe('')
    expect(subtreeBlocks(d1.session.doc, 'P')).toContain('C2')
    expect(blockView(d1.session.doc, 'Z').trashed).toBe(false)

    const d2 = pageOf(
      [
        { id: 'P', text: 'parent', children: [{ id: 'C1', text: 'c1' }, { id: 'C2', text: 'c2' }] },
        { id: 'Z', text: 'outside' },
      ],
      { kind: 'block', blockId: 'P' },
    )
    const p2 = deleteAcross(d2.doc, { kind: 'blocks', ids: ['P', 'C1'] })
    expect('error' in p2).toBe(false)
    expect(blockView(d2.session.doc, 'P').trashed).toBe(false)
    expect(blockView(d2.session.doc, 'P').text).toBe('')
    expect(subtreeBlocks(d2.session.doc, 'P')).toContain('C2')
    expect(blockView(d2.session.doc, 'Z').trashed).toBe(false)
  })

  test('placeUploaded replacing an empty parent preserves its nested children and undoes in one step', () => {
    const withMedia = pageCapabilities(registrationJson, new Set(['paragraph', 'image', 'attachment', 'code']))
    const embedOnly = { ...withMedia, kinds: new Map([...withMedia.kinds].filter(([kind]) => kind !== 'attachment')) }
    for (const [file, caps] of [
      [new File(['hi'], 'photo.png', { type: 'image/png' }), withMedia],
      [new File(['hi'], 'report.pdf', { type: 'application/pdf' }), embedOnly],
    ] as const) {
      const { session } = pageOf([
        { id: 'A', text: 'alpha' },
        { id: 'P', text: '', children: [{ id: 'C1', text: 'c1', children: [{ id: 'G', text: 'grand' }] }, { id: 'C2', text: 'c2' }] },
        { id: 'Z', text: 'omega' },
      ])
      const doc = { capabilities: caps, session, owner: pageOwner({ session, capabilities: caps }) } as unknown as NoteEngineDocument
      const placed = placeUploaded(doc, file, 'up-1', 'P')
      expect('error' in placed).toBe(false)
      expect(blockView(session.doc, 'P').trashed).toBe(true)
      const ids = rows(session).map((row) => row.id)
      expect(ids).toContain('C1')
      expect(ids).toContain('G')
      expect(ids).toContain('C2')
      expect(ids.indexOf('C1')).toBeGreaterThan(ids.indexOf((placed as { anchor: string }).anchor))
      expect(session.undo()).toBe(true)
      expect(lines(session)).toEqual(['alpha', '', '  c1', '    grand', '  c2', 'omega'])
      expect(blockView(session.doc, 'P').trashed).toBe(false)
    }
  })

  test('section slice: pasteAcross and deleteAcross protect root heading and keep returned anchor inside the slice', () => {
    const d1 = pageOf(
      [
        { id: 'BEFORE', text: 'before' },
        { id: 'H', kind: 'heading', text: 'Section', attrs: { level: 2 } },
        { id: 'P1', text: 'one' },
        { id: 'P2', text: 'two' },
        { id: 'H2', kind: 'heading', text: 'Next', attrs: { level: 2 } },
      ],
      { kind: 'section', headingBlockId: 'H' },
    )
    const p1 = pasteAcross(d1.doc, { kind: 'blocks', ids: ['H', 'P1'] }, [line('X')])
    expect('error' in p1).toBe(false)
    expect(blockView(d1.session.doc, 'H').trashed).toBe(false)
    const sec = sectionBlocks(d1.session.doc, 'H')
    expect(sec).toContain('H')
    expect(sec).toContain('P2')
    expect(sec).not.toContain('H2')
    expect(blockView(d1.session.doc, 'BEFORE').trashed).toBe(false)

    const d2 = pageOf(
      [
        { id: 'H', kind: 'heading', text: 'Section', attrs: { level: 2 } },
        { id: 'P1', text: 'one' },
        { id: 'P2', text: 'two' },
        { id: 'H2', kind: 'heading', text: 'Next', attrs: { level: 2 } },
      ],
      { kind: 'section', headingBlockId: 'H' },
    )
    const p2 = deleteAcross(d2.doc, { kind: 'blocks', ids: ['P1', 'P2'] })
    expect('error' in p2).toBe(false)
    if (!('error' in p2)) expect(p2.anchor).toBe('H')
    expect(blockView(d2.session.doc, 'H2').trashed).toBe(false)
  })

  test('section slice: deleteAcross and pasteAcross touching root heading preserve heading text and keep body edits inside slice', () => {
    const mk = () =>
      pageOf(
        [
          { id: 'BEFORE', text: 'before' },
          { id: 'H', kind: 'heading', text: 'Alpha Section', attrs: { level: 2 } },
          { id: 'P1', text: 'one' },
          { id: 'P2', text: 'two' },
          { id: 'H2', kind: 'heading', text: 'Beta Section', attrs: { level: 2 } },
        ],
        { kind: 'section', headingBlockId: 'H' },
      )

    // 1. deleteAcross blocks ['H', 'P1']: H preserves 'Alpha Section', P1 trashed, anchor lands on P2 (editable body)
    const d1 = mk()
    const r1 = deleteAcross(d1.doc, { kind: 'blocks', ids: ['H', 'P1'] })
    expect('error' in r1).toBe(false)
    if (!('error' in r1)) expect(r1).toEqual({ anchor: 'P2', offset: 0 })
    expect(blockView(d1.session.doc, 'H')).toMatchObject({ kind: 'heading', text: 'Alpha Section', trashed: false })
    expect(blockView(d1.session.doc, 'P1').trashed).toBe(true)
    expect(blockView(d1.session.doc, 'P2').trashed).toBe(false)
    expect(d1.session.undo()).toBe(true)
    expect(blockView(d1.session.doc, 'P1').trashed).toBe(false)

    // 2. deleteAcross range H:2 -> P1:2: H preserves 'Alpha Section', P1 keeps 'e' (no join into locked heading)
    const d2 = mk()
    const r2 = deleteAcross(d2.doc, { kind: 'range', from: { blockId: 'H', offset: 2 }, to: { blockId: 'P1', offset: 2 } })
    expect('error' in r2).toBe(false)
    if (!('error' in r2)) expect(r2).toEqual({ anchor: 'P1', offset: 0 })
    expect(blockView(d2.session.doc, 'H')).toMatchObject({ kind: 'heading', text: 'Alpha Section', trashed: false })
    expect(blockView(d2.session.doc, 'P1').text).toBe('e')

    // 3. deleteAcross range H:0 -> P1:3 (emptying P1): H preserves 'Alpha Section', P1 trashed, anchor lands on P2
    const d3 = mk()
    const r3 = deleteAcross(d3.doc, { kind: 'range', from: { blockId: 'H', offset: 0 }, to: { blockId: 'P1', offset: 3 } })
    expect('error' in r3).toBe(false)
    if (!('error' in r3)) expect(r3).toEqual({ anchor: 'P2', offset: 0 })
    expect(blockView(d3.session.doc, 'H').text).toBe('Alpha Section')
    expect(blockView(d3.session.doc, 'P1').trashed).toBe(true)

    // 4. pasteAcross blocks ['H', 'P1'] with [X]: H preserves 'Alpha Section', P1 replaced by X
    const d4 = mk()
    const r4 = pasteAcross(d4.doc, { kind: 'blocks', ids: ['H', 'P1'] }, [line('X')])
    expect('error' in r4).toBe(false)
    expect(blockView(d4.session.doc, 'H').text).toBe('Alpha Section')
    expect(blockView(d4.session.doc, 'P1').trashed).toBe(true)
    expect(sectionBlocks(d4.session.doc, 'H').map((id) => blockView(d4.session.doc, id).text)).toEqual([
      'Alpha Section',
      'X',
      'two',
    ])

    // 5. pasteAcross range H:2 -> P1:2 with loneLine [X]: does NOT join into H, keeps 'Alpha Section', inserts X before P1 tail 'e'
    const d5 = mk()
    const r5 = pasteAcross(
      d5.doc,
      { kind: 'range', from: { blockId: 'H', offset: 2 }, to: { blockId: 'P1', offset: 2 } },
      [line('X')],
    )
    expect('error' in r5).toBe(false)
    expect(blockView(d5.session.doc, 'H').text).toBe('Alpha Section')
    expect(sectionBlocks(d5.session.doc, 'H').map((id) => blockView(d5.session.doc, id).text)).toEqual([
      'Alpha Section',
      'X',
      'e',
      'two',
    ])

    // 6. pasteAcross range H:0 -> P1:3 (emptying P1) with [X, Y]
    const d6 = mk()
    const r6 = pasteAcross(
      d6.doc,
      { kind: 'range', from: { blockId: 'H', offset: 0 }, to: { blockId: 'P1', offset: 3 } },
      [line('X'), line('Y')],
    )
    expect('error' in r6).toBe(false)
    expect(blockView(d6.session.doc, 'H').text).toBe('Alpha Section')
    expect(blockView(d6.session.doc, 'P1').trashed).toBe(true)
    expect(sectionBlocks(d6.session.doc, 'H').map((id) => blockView(d6.session.doc, id).text)).toEqual([
      'Alpha Section',
      'X',
      'Y',
      'two',
    ])
  })

  test('4-level deep tree: pasteAcross/deleteAcross preserve unselected descendants in order and report exact anchor', () => {
    const deep: Tree[] = [
      { id: 'A', text: 'alpha' },
      {
        id: 'GP',
        text: 'grandparent',
        children: [
          {
            id: 'P1',
            text: 'parent1',
            children: [
              { id: 'C1', text: 'child1', children: [{ id: 'G1', text: 'grand1' }, { id: 'G2', text: 'grand2' }] },
              { id: 'C2', text: 'child2' },
            ],
          },
          { id: 'P2', text: 'parent2' },
        ],
      },
      { id: 'Z', text: 'zed' },
    ]
    const d1 = pageOf(deep)
    const p1 = pasteAcross(d1.doc, { kind: 'blocks', ids: ['GP', 'C1'] }, [line('X1'), line('X2')])
    expect('error' in p1).toBe(false)
    if (!('error' in p1)) {
      const liveRows = rows(d1.session)
      expect(liveRows.map((r) => r.text)).toEqual(['alpha', 'X1', 'X2', 'grand1', 'grand2', 'child2', 'parent2', 'zed'])
      // Returned anchor must be the last created block (`X2`), not `X1`.
      expect(p1.anchor).toBe(liveRows[2]!.id)
    }
    expect(d1.session.undo()).toBe(true)
    expect(rows(d1.session).map((r) => r.id)).toEqual(['A', 'GP', 'P1', 'C1', 'G1', 'G2', 'C2', 'P2', 'Z'])

    const d2 = pageOf(deep)
    const p2 = pasteAcross(
      d2.doc,
      { kind: 'range', from: { blockId: 'GP', offset: 2 }, to: { blockId: 'G1', offset: 6 } },
      [line('X1'), line('X2')],
    )
    expect('error' in p2).toBe(false)
    if (!('error' in p2)) {
      const liveRows = rows(d2.session)
      expect(liveRows.map((r) => r.text)).toEqual(['alpha', 'gr', 'X1', 'X2', 'grand2', 'child2', 'parent2', 'zed'])
      expect(p2.anchor).toBe(liveRows[3]!.id)
    }

    const d3 = pageOf(deep)
    expect('error' in pasteAcross(d3.doc, { kind: 'blocks', ids: ['A', 'GP'] }, [])).toBe(false)
    expect(rows(d3.session).map((r) => r.id)).toEqual(['P1', 'C1', 'G1', 'G2', 'C2', 'P2', 'Z'])

    // Deleting the last blocks on the page returns the preceding surviving block as anchor (`firstAt >= remaining.length`).
    const d4 = pageOf(deep)
    const p4 = deleteAcross(d4.doc, { kind: 'blocks', ids: ['P2', 'Z'] })
    expect('error' in p4).toBe(false)
    if (!('error' in p4)) expect(p4.anchor).toBe('C2')
    expect(rows(d4.session).map((r) => r.id)).toEqual(['A', 'GP', 'P1', 'C1', 'G1', 'G2', 'C2'])
  })

  test('non-text endpoints (image, divider, table) work cleanly with pasteAcross and deleteAcross', () => {
    const mixed: Tree[] = [
      { id: 'A', text: 'alpha' },
      { id: 'IMG', kind: 'image', text: '', attrs: { upload_id: 'up1' } },
      { id: 'DIV', kind: 'divider', text: '' },
      { id: 'TBL', kind: 'table', text: '', attrs: { rows: [['a', 'b']], with_headings: false } },
      { id: 'B', text: 'beta' },
    ]
    const d1 = pageOf(mixed)
    const p1 = pasteAcross(d1.doc, { kind: 'range', from: { blockId: 'A', offset: 2 }, to: { blockId: 'IMG', offset: 0 } }, [line('X')])
    expect('error' in p1).toBe(false)
    expect(rows(d1.session).map((r) => `${blockView(d1.session.doc, r.id).kind}:${r.text}`)).toEqual([
      'paragraph:al',
      'paragraph:X',
      'image:',
      'divider:',
      'table:',
      'paragraph:beta',
    ])

    const d2 = pageOf(mixed)
    const p2 = deleteAcross(d2.doc, { kind: 'range', from: { blockId: 'A', offset: 0 }, to: { blockId: 'IMG', offset: 0 } })
    expect('error' in p2).toBe(false)
    expect(rows(d2.session).map((r) => r.id)).toEqual(['IMG', 'DIV', 'TBL', 'B'])

    const d3 = pageOf(mixed)
    const p3 = deleteAcross(d3.doc, { kind: 'range', from: { blockId: 'IMG', offset: 0 }, to: { blockId: 'TBL', offset: 0 } })
    expect('error' in p3).toBe(false)
    if (!('error' in p3)) expect(p3.anchor).toBe('IMG')
    expect(rows(d3.session).map((r) => r.id)).toEqual(['A', 'IMG', 'TBL', 'B'])

    const d4 = pageOf(mixed)
    const p4 = deleteAcross(d4.doc, { kind: 'range', from: { blockId: 'A', offset: 2 }, to: { blockId: 'B', offset: 2 } })
    expect('error' in p4).toBe(false)
    if (!('error' in p4)) expect(p4).toEqual({ anchor: 'A', offset: 2 })
    expect(rows(d4.session).map((r) => `${r.id}:${r.text}`)).toEqual(['A:alta'])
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
