// SOURCING: theorem-doc-session's `blocks::save` (blocks.rs:143-190) for the
// known-kind data, and blocks.rs:145 for what it does with a kind the registry
// does not declare -- return an empty `data` map. That is the behaviour this
// package must not copy: the block's text and payload are still in the document.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import type { TreeID } from 'loro-crdt/base64'
import { LoroEditorSession } from '@theorem/loro-editorjs'
import {
  capturedRegistration,
  projectBlock,
  projectDocument,
} from '../src/index.ts'
import { TheoremSchemaAdapter } from '../src/schema.ts'

const registration = capturedRegistration()
const adapter = () => new TheoremSchemaAdapter({ registration })

/** A document with one block of `kind`, written through the adapter. */
function block(
  kind: string,
  text: string,
  attrs: Record<string, unknown> = {},
): { doc: LoroDoc; schema: TheoremSchemaAdapter; tree: TreeID } {
  const doc = new LoroDoc()
  doc.setPeerId(1)
  const schema = adapter()
  const node = schema.tree(doc).createNode()
  schema.initializeBlock(doc, node, { id: 'ignored', kind, attrs })
  if (text.length > 0) schema.text(doc, node.id).insert(0, text)
  doc.commit()
  return { doc, schema, tree: node.id }
}

describe('a kind the registry declares', () => {
  test('a paragraph carries its prose in `text`', () => {
    const { doc, schema, tree } = block('paragraph', 'hello')
    expect(projectBlock(schema, doc, tree)).toEqual({
      id: tree,
      type: 'paragraph',
      data: { text: 'hello' },
      readOnly: false,
    })
  })

  test('a heading carries its prose and its level, typed', () => {
    const { doc, schema, tree } = block('heading', 'Title', { level: 2 })
    expect(projectBlock(schema, doc, tree).data).toEqual({
      text: 'Title',
      level: 2,
    })
  })

  test('a checklist carries each line with the flag stored beside it', () => {
    const { doc, schema, tree } = block('checklist', 'one\ntwo', {
      checked: '[true,false]',
    })
    expect(projectBlock(schema, doc, tree).data).toEqual({
      items: [
        { text: 'one', checked: true },
        { text: 'two', checked: false },
      ],
    })
  })

  test('a table carries its grid, decoded from the JSON text it is stored as', () => {
    const { doc, schema, tree } = block('table', '', {
      rows: JSON.stringify([['a', 'b']]),
      with_headings: 'true',
    })
    expect(projectBlock(schema, doc, tree).data).toEqual({
      rows: [['a', 'b']],
      with_headings: true,
    })
  })
})

describe('a kind the registry does not declare', () => {
  /** A block written by something that knows a kind this build does not. */
  function unknownKind() {
    const doc = new LoroDoc()
    doc.setPeerId(1)
    const schema = adapter()
    const tree = schema.tree(doc)
    const node = tree.createNode()
    doc.getMap(`attrs:${node.id}`).set('kind', 'spreadsheet')
    doc.getMap(`attrs:${node.id}`).set('sheet', 'Q4')
    doc.getMap(`attrs:${node.id}`).set('cells', JSON.stringify([[1, 2]]))
    doc.getText(`text:${node.id}`).insert(0, 'a grid somebody else wrote')
    doc.commit()
    return { doc, schema, tree: node.id }
  }

  test('is projected opaquely and read-only, with its text kept', () => {
    const { doc, schema, tree } = unknownKind()
    const projected = projectBlock(schema, doc, tree)
    expect(projected).toEqual({
      id: tree,
      type: 'spreadsheet',
      data: {
        text: 'a grid somebody else wrote',
        sheet: 'Q4',
        cells: JSON.stringify([[1, 2]]),
      },
      readOnly: true,
    })
  })

  test('keeps the canonical payload intact: nothing is rewritten', () => {
    const { doc, schema, tree } = unknownKind()
    const before = doc.getMap(`attrs:${tree}`).toJSON()
    const after = projectBlock(schema, doc, tree).data
    // Every attribute the block carried is still there, under its own name and
    // in its stored form.
    for (const [key, value] of Object.entries(before)) {
      if (key === 'kind') continue
      expect(after[key]).toEqual(value)
    }
    expect(doc.getMap(`attrs:${tree}`).toJSON()).toEqual(before)
  })

  test('is not dropped from the document projection', () => {
    const { doc, schema, tree } = unknownKind()
    const projected = projectDocument(schema, doc)
    expect(projected.map((entry) => entry.id)).toEqual([tree])
    expect(projected[0]?.readOnly).toBe(true)
  })

  test('a kind with no prose still carries its payload', () => {
    const doc = new LoroDoc()
    doc.setPeerId(1)
    const schema = adapter()
    const node = schema.tree(doc).createNode()
    doc.getMap(`attrs:${node.id}`).set('kind', 'mystery')
    doc.getMap(`attrs:${node.id}`).set('payload', 'kept')
    doc.commit()
    expect(projectBlock(schema, doc, node.id)).toEqual({
      id: node.id,
      type: 'mystery',
      data: { text: '', payload: 'kept' },
      readOnly: true,
    })
  })
})

describe('the document projection', () => {
  test('agrees with the session’s visible blocks, parked ones excluded', () => {
    const doc = new LoroDoc()
    doc.setPeerId(1)
    const schema = adapter()
    const session = new LoroEditorSession({ doc, adapter: schema })
    session.addBlock({ parent: null, kind: 'paragraph', text: 'one' })
    session.addBlock({ parent: null, kind: 'paragraph', text: 'two' })
    session.addBlock({ parent: null, kind: 'paragraph', text: 'three' })
    const ids = session.blockIds()
    expect(projectDocument(schema, doc).map((entry) => entry.id)).toEqual(ids)

    // Parking one takes it (and the parking node) out of both reads.
    session.trashBlock({ block: ids[1]! })
    const after = session.blockIds()
    expect(after).toHaveLength(2)
    expect(projectDocument(schema, doc).map((entry) => entry.id)).toEqual(after)
    session.dispose()
  })
})
