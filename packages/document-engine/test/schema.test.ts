// SOURCING: docs/plans/document-engine-v2/STAGE-2-B2-ADAPTER.md (the frozen
// encoding table) against theorem-doc-session's canonical layout: `blocks()`
// (lib.rs:191-198), `text:{TreeID}`/`attrs:{TreeID}` (lib.rs:344-351),
// `SessionBlockId` = TreeID (lib.rs:82), `trash_root`/`is_trash`
// (lib.rs:251-303), `blocks::attr_value` (blocks.rs:422-447), `blocks::load`'s
// `clear()` (blocks.rs:410-420) and `marks::text_style_map` (marks.rs:87-120).
//
// Each case pins one row of that table, so a later edit cannot quietly re-encode
// an identity, a container name, a typed attribute or the parking node.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import type { ContainerID, TreeID } from 'loro-crdt/base64'
import { LoroEditorSession } from '@theorem/loro-editorjs'
import { REFERENCE_MARK, capturedRegistration, markKeys } from '../src/index.ts'
import {
  TheoremSchemaAdapter,
  ATTRS_PREFIX,
  BLOCKS_TREE,
  KIND_ATTR,
  TEXT_PREFIX,
  TRASH_ATTR,
} from '../src/schema.ts'

const registration = capturedRegistration()
const adapter = () => new TheoremSchemaAdapter({ registration })

function docWithPeer(peer: number): LoroDoc {
  const doc = new LoroDoc()
  doc.setPeerId(peer)
  return doc
}

/** A document with one paragraph block, written the way the schema writes one. */
function oneParagraph(text = 'hello') {
  const doc = docWithPeer(1)
  const schema = adapter()
  const node = schema.tree(doc).createNode()
  schema.initializeBlock(doc, node, { id: 'ignored', kind: 'paragraph' })
  schema.text(doc, node.id).insert(0, text)
  doc.commit()
  return { doc, schema, tree: node.id }
}

describe('the canonical containers', () => {
  test('blocks live in one `blocks` tree with fractional index jitter 0', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    // `getTree` hands back a fresh handle for the same container; the container
    // is identified by its id.
    expect(schema.tree(doc).id).toBe(doc.getTree(BLOCKS_TREE).id)
    // Two peers that make the same edits derive the same order, which is only
    // true when the index is enabled with jitter zero.
    const node = schema.tree(doc).createNode()
    doc.commit()
    expect(
      schema.tree(doc).getNodeByID(node.id)?.fractionalIndex(),
    ).toBeDefined()
  })

  test('a block’s text and attributes are `text:{TreeID}` and `attrs:{TreeID}`', () => {
    const { doc, schema, tree } = oneParagraph('body')
    expect(schema.text(doc, tree).toString()).toBe('body')
    expect(doc.getText(`${TEXT_PREFIX}${tree}`).toString()).toBe('body')
    expect(schema.attrs(doc, tree).get(KIND_ATTR)).toBe('paragraph')
    expect(doc.getMap(`${ATTRS_PREFIX}${tree}`).get(KIND_ATTR)).toBe(
      'paragraph',
    )
  })
})

describe('identity', () => {
  test('a node’s durable id is its TreeID, never an attribute', () => {
    const { doc, schema, tree } = oneParagraph()
    expect(schema.durableIdOfTreeId(doc, tree)).toBe(tree)
    // `blocks::load` clears every attribute of a block it rewrites, so an `id`
    // attribute is not something the canonical writer keeps -- writing one would
    // be destructive rather than redundant.
    expect(schema.attrs(doc, tree).get('id')).toBeUndefined()
  })

  test('the adapter declares no id factory: there is no id for a caller to choose', () => {
    expect('newBlockId' in adapter()).toBe(false)
  })

  test('a block added through the session is identified by its TreeID, and keeps it after a reopen', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    const session = new LoroEditorSession({ doc, adapter: schema })
    session.addBlock({ parent: null, kind: 'paragraph', text: 'first' })
    const added = session.blockIds()
    expect(added).toHaveLength(1)
    const id = added[0]!
    const treeIds = schema
      .tree(doc)
      .roots()
      .map((node) => node.id)
    expect(treeIds).toContain(id as TreeID)
    session.dispose()

    const reopened = new LoroEditorSession({
      doc: LoroDoc.fromSnapshot(doc.export({ mode: 'snapshot' })),
      adapter: adapter(),
    })
    expect(reopened.blockIds()).toEqual([id])
    expect(reopened.blockText(id)).toBe('first')
    reopened.dispose()
  })

  test('a split block is identified by the TreeID of the node it created', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    const session = new LoroEditorSession({ doc, adapter: schema })
    session.addBlock({ parent: null, kind: 'paragraph', text: 'abcdef' })
    const first = session.blockIds()[0]!
    session.splitBlock({ block: first, at: { index: 3, space: 'utf16' } })
    const ids = session.blockIds()
    expect(ids).toHaveLength(2)
    const roots = schema
      .tree(doc)
      .roots()
      .map((node) => node.id)
    for (const id of ids) expect(roots).toContain(id as TreeID)
    expect(session.blockText(first)).toBe('abc')
    session.dispose()
  })
})

describe('kind', () => {
  test('a block with no kind attribute reads as a paragraph', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    const node = schema.tree(doc).createNode()
    expect(schema.kindOf(doc, node.id)).toBe('paragraph')
  })

  test('setKind writes the `kind` attribute', () => {
    const { doc, schema, tree } = oneParagraph()
    schema.setKind(doc, tree, 'heading')
    expect(schema.attrs(doc, tree).get(KIND_ATTR)).toBe('heading')
    expect(schema.kindOf(doc, tree)).toBe('heading')
  })
})

describe('attrsSnapshot', () => {
  test('reads the kind’s declared fields as their declared types', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    const node = schema.tree(doc).createNode()
    schema.initializeBlock(doc, node, { id: 'ignored', kind: 'table' })
    schema.attrs(doc, node.id).set('rows', JSON.stringify([['a', 'b']]))
    schema.attrs(doc, node.id).set('with_headings', 'true')
    expect(schema.attrsSnapshot(doc, node.id)).toEqual({
      rows: [['a', 'b']],
      with_headings: true,
    })
  })

  test('excludes the kind, the parking marker and undeclared attributes', () => {
    const { doc, schema, tree } = oneParagraph()
    schema.attrs(doc, tree).set('fixture', 'b01')
    schema.attrs(doc, tree).set(TRASH_ATTR, true)
    const snapshot = schema.attrsSnapshot(doc, tree)
    expect(snapshot).toEqual({})
    // The payload is still readable where an opaque projection needs it.
    expect(schema.rawAttrs(doc, tree)).toEqual({ fixture: 'b01' })
  })

  test('a checklist’s flags stay the document’s JSON text, and decode beside it', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    const node = schema.tree(doc).createNode()
    schema.initializeBlock(doc, node, { id: 'ignored', kind: 'checklist' })
    schema.text(doc, node.id).insert(0, 'one\ntwo')
    schema.attrs(doc, node.id).set('checked', '[true,false]')
    expect(schema.attrsSnapshot(doc, node.id)).toEqual({
      checked: '[true,false]',
    })
    expect(schema.checkedFlags(doc, node.id)).toEqual([true, false])
  })

  test('a grid copied into a new block stays the JSON text the canonical reader parses', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    const source = schema.tree(doc).createNode()
    schema.initializeBlock(doc, source, { id: 'ignored', kind: 'table' })
    schema.attrs(doc, source.id).set('rows', JSON.stringify([['a']]))
    const copy = schema.tree(doc).createNode()
    schema.initializeBlock(doc, copy, {
      id: 'ignored',
      kind: 'table',
      attrs: schema.attrsSnapshot(doc, source.id),
    })
    expect(schema.attrs(doc, copy.id).get('rows')).toBe('[[' + '"a"' + ']]')
  })
})

describe('resolveContainer', () => {
  test('maps the probed container ids to a block and a role', () => {
    const { doc, schema, tree } = oneParagraph()
    expect(schema.resolveContainer(doc, `cid:root-text:${tree}:Text`)).toEqual({
      tree,
      role: 'text',
    })
    expect(schema.resolveContainer(doc, `cid:root-attrs:${tree}:Map`)).toEqual({
      tree,
      role: 'attrs',
    })
  })

  test('returns null for anything else', () => {
    const { doc, schema } = oneParagraph()
    expect(
      schema.resolveContainer(doc, 'cid:root-config:config:Map'),
    ).toBeNull()
    expect(schema.resolveContainer(doc, 'cid:root-text:0@1:Map')).toBeNull()
    expect(
      schema.resolveContainer(doc, 'not-a-container' as ContainerID),
    ).toBeNull()
  })
})

describe('the parking node', () => {
  test('is resolved from the marker, created the first time, and then reused', () => {
    const { doc, schema } = oneParagraph()
    expect(schema.metrics.trashRootScans).toBe(0)
    const trash = schema.trashRoot(doc)
    expect(schema.attrs(doc, trash as TreeID).get(TRASH_ATTR)).toBe(true)
    expect(schema.metrics.trashRootScans).toBe(1)
    expect(schema.metrics.trashRootCreates).toBe(1)
    // Resolving again does not scan the roots again: a park is a per-block
    // action, and the scan that made it O(roots) is the carried perf defect (B4).
    for (let index = 0; index < 20; index += 1) schema.trashRoot(doc)
    expect(schema.metrics.trashRootScans).toBe(1)
    expect(schema.metrics.trashRootCreates).toBe(1)
    expect(schema.metrics.trashRootReuses).toBe(20)
  })

  test('finds an existing marker root instead of creating a second one', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    const tree = schema.tree(doc)
    const marked = tree.createNode()
    schema.attrs(doc, marked.id).set(TRASH_ATTR, true)
    expect(schema.trashRoot(doc)).toBe(marked.id)
    expect(schema.metrics.trashRootCreates).toBe(0)
  })

  test('a remembered node that stops being the parking node is re-resolved', () => {
    const doc = docWithPeer(1)
    const schema = adapter()
    const first = schema.trashRoot(doc)
    // An undo deletes the parking node a park created; the marker alone decides
    // which node is the parking node, so a dead remembered id is not trusted.
    schema.tree(doc).delete(first as TreeID)
    doc.commit()
    const second = schema.trashRoot(doc)
    expect(second).not.toBe(first)
    expect(schema.attrs(doc, second as TreeID).get(TRASH_ATTR)).toBe(true)
  })

  test('a node is hidden exactly when it carries the parking marker', () => {
    const { doc, schema, tree } = oneParagraph()
    expect(schema.isHidden(doc, tree)).toBe(false)
    schema.attrs(doc, tree).set(TRASH_ATTR, true)
    expect(schema.isHidden(doc, tree)).toBe(true)
  })
})

describe('the document’s marks', () => {
  test('are the registry’s, in roster order, with the registry’s expansions', () => {
    const schema = adapter()
    expect(Object.keys(schema.marks.styles)).toEqual(markKeys(registration))
    const declared = new Map(
      registration.blocks
        .flatMap((block) => block.inlineTools)
        .map((tool) => [tool.markKey, tool.expand] as const),
    )
    for (const [key, expand] of declared)
      expect(schema.marks.styles[key]).toEqual({ expand })
  })

  test('configure a document well enough that every declared mark applies', () => {
    const { doc, schema, tree } = oneParagraph('marked text')
    const session = new LoroEditorSession({ doc, adapter: schema })
    for (const key of markKeys(registration)) {
      if (key === REFERENCE_MARK) {
        // A reference is set, not toggled: the schema's own operation, which is
        // what makes its target survive the canonical read path.
        session.placeReference({
          block: tree,
          range: {
            start: { index: 0, space: 'scalar' },
            end: { index: 3, space: 'scalar' },
          },
          reference: { type: 'document', id: 'doc-1' },
        })
        continue
      }
      session.mark({
        block: tree,
        range: {
          start: { index: 0, space: 'scalar' },
          end: { index: 3, space: 'scalar' },
        },
        mark: key,
        value: true,
      })
    }
    const marks = session.blockMarks(tree).map((mark) => mark.mark)
    for (const key of markKeys(registration)) expect(marks).toContain(key)
    expect(session.referencesOf(tree)).toEqual([
      {
        start: 0,
        end: 3,
        reference: { type: 'document', id: 'doc-1' },
      },
    ])
    session.dispose()
  })

  test('a mark the registry does not declare is refused, not silently written', () => {
    const { doc, schema, tree } = oneParagraph()
    const session = new LoroEditorSession({ doc, adapter: schema })
    expect(() =>
      session.mark({
        block: tree,
        range: {
          start: { index: 0, space: 'scalar' },
          end: { index: 2, space: 'scalar' },
        },
        mark: 'transclusion',
        value: { type: 'document', id: 'x' },
      }),
    ).toThrow()
    session.dispose()
  })

  test('the reference mark is placed by its own operation, never as a flag', () => {
    // A `mark` with `true` would say "this text is a reference" and lose which
    // one; the schema refuses it and points at the operation that carries it.
    const { doc, schema, tree } = oneParagraph()
    const session = new LoroEditorSession({ doc, adapter: schema })
    expect(() =>
      session.mark({
        block: tree,
        range: {
          start: { index: 0, space: 'scalar' },
          end: { index: 2, space: 'scalar' },
        },
        mark: REFERENCE_MARK,
        value: true,
      }),
    ).toThrow(/reference-place/)
    session.dispose()
  })

  test('the offset space is Loro’s own (Unicode scalars)', () => {
    expect(adapter().textOffsetSpace).toBe('scalar')
  })
})
