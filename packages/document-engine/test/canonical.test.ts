// SOURCING: theorem-doc-session's `blocks_in_order` (lib.rs:460-494) and
// `is_content_block` (lib.rs:483-492). The outline is what the DE2 upgrade
// compares across versions (TR-L02) and across runtimes (TR-L03), so its walk has
// to be the canonical walk and nothing else.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import { canonicalOutline, capturedRegistration } from '../src/index.ts'
import { TheoremSchemaAdapter, TRASH_ATTR } from '../src/schema.ts'

const adapter = () =>
  new TheoremSchemaAdapter({ registration: capturedRegistration() })

function document(): { doc: LoroDoc; schema: TheoremSchemaAdapter } {
  const doc = new LoroDoc()
  doc.setPeerId(1)
  return { doc, schema: adapter() }
}

describe('the canonical outline', () => {
  test('reads every content block in document order, children included', () => {
    const { doc, schema } = document()
    const tree = schema.tree(doc)
    const first = tree.createNode()
    schema.initializeBlock(doc, first, { id: 'ignored', kind: 'paragraph' })
    schema.text(doc, first.id).insert(0, 'parent')
    const child = first.createNode()
    schema.initializeBlock(doc, child, { id: 'ignored', kind: 'paragraph' })
    schema.text(doc, child.id).insert(0, 'child')
    const last = tree.createNode()
    schema.initializeBlock(doc, last, { id: 'ignored', kind: 'divider' })
    doc.commit()

    expect(
      canonicalOutline(doc).map((block) => [block.id, block.text]),
    ).toEqual([
      [first.id, 'parent'],
      [child.id, 'child'],
      [last.id, ''],
    ])
  })

  test('skips a parked block and everything under it', () => {
    const { doc, schema } = document()
    const tree = schema.tree(doc)
    const kept = tree.createNode()
    schema.initializeBlock(doc, kept, { id: 'ignored', kind: 'paragraph' })
    schema.text(doc, kept.id).insert(0, 'kept')
    const parked = tree.createNode()
    schema.initializeBlock(doc, parked, { id: 'ignored', kind: 'paragraph' })
    schema.text(doc, parked.id).insert(0, 'parked')
    const parkedChild = parked.createNode()
    schema.initializeBlock(doc, parkedChild, {
      id: 'ignored',
      kind: 'paragraph',
    })
    schema.text(doc, parkedChild.id).insert(0, 'under parked')
    schema.attrs(doc, parked.id).set(TRASH_ATTR, true)
    doc.commit()

    expect(canonicalOutline(doc).map((block) => block.text)).toEqual(['kept'])
  })

  test('counts a block when it has text or one of the attrs a kind is kept in', () => {
    const { doc, schema } = document()
    const tree = schema.tree(doc)
    const empty = tree.createNode()
    const typed = tree.createNode()
    schema.attrs(doc, typed.id).set('kind', 'divider')
    const spoken = tree.createNode()
    schema.text(doc, spoken.id).insert(0, 'words')
    doc.commit()
    expect(canonicalOutline(doc).map((block) => block.id)).toEqual([
      typed.id,
      spoken.id,
    ])
    expect(empty.id).not.toBe(typed.id)
  })

  test('reports a block’s attributes whole, undeclared ones included', () => {
    const { doc, schema } = document()
    const node = schema.tree(doc).createNode()
    schema.initializeBlock(doc, node, { id: 'ignored', kind: 'paragraph' })
    schema.attrs(doc, node.id).set('fixture', 'b01')
    doc.commit()
    expect(canonicalOutline(doc)[0]?.attrs).toEqual({
      kind: 'paragraph',
      fixture: 'b01',
    })
  })

  test('joins adjacent runs that carry the same marks', () => {
    const { doc, schema } = document()
    const node = schema.tree(doc).createNode()
    schema.initializeBlock(doc, node, { id: 'ignored', kind: 'paragraph' })
    const text = schema.text(doc, node.id)
    text.insert(0, 'abcd')
    text.mark({ start: 0, end: 2 }, 'bold', true)
    text.mark({ start: 2, end: 4 }, 'bold', true)
    doc.commit()
    const outline = canonicalOutline(doc)
    expect(outline[0]?.text).toBe('abcd')
    expect(outline[0]?.delta).toEqual([
      { insert: 'abcd', attributes: { bold: true } },
    ])
  })
})
