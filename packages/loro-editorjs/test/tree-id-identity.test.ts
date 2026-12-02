// SOURCING: the binding's identity contract (spec §6.3, "stable reversible
// mapping") and a schema whose durable identity IS the Loro `TreeID` -- the shape
// theorem-doc-session writes, where `SessionBlockId` is the tree id and no `id`
// attribute is stored (STAGE-2-B2-ADAPTER.md).
//
// The session allocates an id before it creates a node, because a schema that
// stores identity in an attribute needs one to store. A schema that does not
// store one has to be asked afterwards: otherwise a block added in this session is
// known by a made-up id, and the same block after a reopen is known by its tree
// id, so nothing that held the first one can find it again.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import type { TreeID } from 'loro-crdt/base64'
import { LoroEditorSession, PlainLoroSchemaAdapter } from '../src/index.ts'
import type { BlockId } from '../src/index.ts'

/** A schema whose durable identity is the node itself, and which stores no id. */
class TreeIdentityAdapter extends PlainLoroSchemaAdapter {
  override durableIdOfTreeId(_doc: LoroDoc, tree: TreeID): BlockId {
    return tree
  }

  override initializeBlock(
    doc: LoroDoc,
    node: Parameters<PlainLoroSchemaAdapter['initializeBlock']>[1],
    block: { readonly id: BlockId; readonly kind: string },
  ): void {
    this.attrs(doc, node.id).set('kind', block.kind)
  }
}

const open = (
  doc: LoroDoc,
  adapter: PlainLoroSchemaAdapter = new TreeIdentityAdapter(),
) => new LoroEditorSession({ doc, adapter, peer: '1' })

function seeded(peer: number = 1): LoroDoc {
  const doc = new LoroDoc()
  doc.setPeerId(peer)
  return doc
}

const treeIds = (doc: LoroDoc): TreeID[] =>
  doc
    .getTree('blocks')
    .nodes()
    .map((node) => node.id)

describe('a schema whose durable identity is the TreeID', () => {
  test('a block it adds is known by its tree id', () => {
    const doc = seeded()
    const session = open(doc)
    session.addBlock({ parent: null, kind: 'paragraph', text: 'one' })
    expect(session.blockIds()).toEqual(treeIds(doc))
    session.dispose()
  })

  test('the identity survives a reopen', () => {
    const doc = seeded()
    const session = open(doc)
    session.addBlock({ parent: null, kind: 'paragraph', text: 'one' })
    const before = session.blockIds()
    session.dispose()

    const reopened = open(
      LoroDoc.fromSnapshot(doc.export({ mode: 'snapshot' })),
    )
    expect(reopened.blockIds()).toEqual(before)
    expect(reopened.blockText(before[0]!)).toBe('one')
    reopened.dispose()
  })

  test('both halves of a split are known by their tree ids', () => {
    const doc = seeded()
    const session = open(doc)
    session.addBlock({ parent: null, kind: 'paragraph', text: 'abcdef' })
    const first = session.blockIds()[0]!
    session.splitBlock({ block: first, at: { index: 3, space: 'utf16' } })
    expect(session.blockIds()).toEqual(treeIds(doc))
    expect(session.blockText(first)).toBe('abc')
    session.dispose()
  })

  test('a block another peer created carries the same identity here', () => {
    // The same node must not be known by one id where it was authored and
    // another where it was received.
    const doc = seeded()
    const local = open(doc)
    local.addBlock({ parent: null, kind: 'paragraph', text: 'local' })
    local.dispose()

    const base = LoroDoc.fromSnapshot(doc.export({ mode: 'snapshot' }))
    const peerDoc = LoroDoc.fromSnapshot(doc.export({ mode: 'snapshot' }))
    peerDoc.setPeerId(2)
    const peer = open(peerDoc)
    peer.addBlock({ parent: null, kind: 'paragraph', text: 'remote' })
    const remoteUpdate = peerDoc.export({ mode: 'update' })
    const remoteIds = peer.blockIds()
    peer.dispose()

    const receiver = open(base)
    receiver.importRemote(remoteUpdate)
    for (const id of remoteIds) expect(receiver.blockIds()).toContain(id)
    receiver.dispose()
  })

  test('a schema that stores identity still gets the id it stored', () => {
    // The plain adapter keeps its old behavior: the id it is handed is the id it
    // writes, and that is what the session must report.
    const doc = seeded()
    const session = open(doc, new PlainLoroSchemaAdapter())
    session.addBlock({
      parent: null,
      kind: 'paragraph',
      id: 'chosen',
      text: '',
    })
    expect(session.blockIds()).toEqual(['chosen'])
    session.dispose()
  })
})
