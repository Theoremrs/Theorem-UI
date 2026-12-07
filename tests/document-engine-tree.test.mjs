// SOURCING: scripts/e2e/document-engine-tree.mjs, the comparison the mounted
// TR-B05 row makes between the authority's canonical tree and each peer's own
// presentation. These cases check the comparison itself, so a row that fails is
// a document or a peer rather than the oracle: the walk excludes what the
// canonical engine excludes, a comparison holds ids and positions exactly and
// words as words, and every structural problem a move or a delete could create
// is named.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt'
import {
  drawnNodes,
  nodeShapeOf,
  outlineOf,
  parkedIdsOf,
  shapeOf,
  treeProblems,
} from '../scripts/e2e/document-engine-tree.mjs'

/** A canonical document with the layout the engine writes. */
function seeded(seed) {
  const doc = new LoroDoc()
  doc.setPeerId('1')
  const tree = doc.getTree('blocks')
  const add = (text, parent, kind = 'paragraph') => {
    const node =
      parent === undefined ? tree.createNode() : tree.createNode(parent)
    doc.getMap(`attrs:${node.id}`).set('kind', kind)
    if (text !== '') doc.getText(`text:${node.id}`).insert(0, text)
    return node
  }
  seed(add, doc, tree)
  doc.commit()
  return doc
}

describe('the canonical outline the rows read', () => {
  test('every root and its children, in order, parked subtrees out', () => {
    const doc = seeded((add, d, tree) => {
      const intro = add('Intro')
      const section = add('Section')
      add('First child', section.id)
      add('Second child', section.id)
      // Parked: the block is out of the document, and so is what it held.
      const parked = add('Gone')
      const trash = tree.createNode()
      d.getMap(`attrs:${trash.id}`).set('theorem.trash', true)
      tree.move(parked.id, trash.id)
      expect(intro.id).toBeTruthy()
    })
    expect(outlineOf(doc).map((block) => block.text)).toEqual([
      'Intro',
      'Section',
      'First child',
      'Second child',
    ])
  })
})

describe('the structural shape the rows compare', () => {
  test('every visible node names its parent and its position among siblings', () => {
    const doc = seeded((add) => {
      add('Intro')
      const section = add('Section')
      add('First child', section.id)
      add('Second child', section.id)
    })
    const shape = nodeShapeOf(doc)
    expect(shape.map((node) => node.index)).toEqual([0, 1, 0, 1])
    expect(shape[2].parent).toBe(shape[1].id)
    expect(
      shape.every(
        (node) => node.parent === null || typeof node.parent === 'string',
      ),
    ).toBe(true)
  })

  test('a parked node and its subtree are not in the shape', () => {
    const doc = seeded((add, d, tree) => {
      add('Kept')
      const parked = add('Parked')
      add('Child of parked', parked.id)
      const trash = tree.createNode()
      d.getMap(`attrs:${trash.id}`).set('theorem.trash', true)
      tree.move(parked.id, trash.id)
    })
    expect(nodeShapeOf(doc).map((node) => node.text)).toEqual(['Kept'])
  })

  test('a deleted block is parked by its TreeID, not merely emptied', () => {
    const doc = seeded((add, d, tree) => {
      add('Kept')
      const doomed = add('Doomed')
      const trash = tree.createNode()
      d.getMap(`attrs:${trash.id}`).set('theorem.trash', true)
      tree.move(doomed.id, trash.id)
      // The words may still be there: the claim is that the block left the
      // visible tree.
      expect(doomed.id).toBeTruthy()
    })
    const parked = parkedIdsOf(doc)
    const visible = nodeShapeOf(doc)
    expect(visible.map((node) => node.text)).toEqual(['Kept'])
    expect(parked.size).toBe(2)
    expect(
      [...parked].some((id) => !visible.some((node) => node.id === id)),
    ).toBe(true)
  })

  test('a comparison holds ids and positions exactly and words as words', () => {
    const nodes = [
      { id: 'a', parent: null, index: 0, kind: 'paragraph', text: 'Intro  ' },
      {
        id: 'b',
        parent: 'a',
        index: 0,
        kind: 'paragraph',
        text: 'First\nchild',
      },
    ]
    const same = [
      { id: 'a', parent: null, index: 0, kind: 'paragraph', text: 'Intro' },
      {
        id: 'b',
        parent: 'a',
        index: 0,
        kind: 'paragraph',
        text: 'First child',
      },
    ]
    expect(shapeOf(nodes)).toEqual(shapeOf(same))
    // The same words under another parent are not the same document.
    expect(shapeOf([{ ...same[1], parent: null, index: 1 }])).not.toEqual(
      shapeOf([same[1]]),
    )
    expect(shapeOf([{ ...same[1], text: 'First children' }])).not.toEqual(
      shapeOf([same[1]]),
    )
  })
})

describe('what would make a tree wrong', () => {
  const clean = () => [
    { id: 'a', parent: null, index: 0, text: 'a' },
    { id: 'b', parent: 'a', index: 0, text: 'b' },
    { id: 'c', parent: null, index: 1, text: 'c' },
  ]

  test('a tree is a tree', () => {
    expect(treeProblems(clean())).toEqual([])
  })

  test('a block appears once', () => {
    const problems = treeProblems([...clean(), { ...clean()[2] }])
    expect(problems).toContain('2 nodes share the id c')
    // A second copy also takes a position the tree does not have room for, and
    // both symptoms are named: the row fails on either.
    expect(problems).toContain('c shares position 1 under -')
  })

  test('a block is under a parent the tree has', () => {
    expect(
      treeProblems([
        { id: 'a', parent: null, index: 0, text: 'a' },
        { id: 'b', parent: 'gone', index: 0, text: 'b' },
      ]),
    ).toEqual(['b is under gone, which is not in the tree'])
  })

  test('a block is not under itself, and no one is in a cycle', () => {
    expect(
      treeProblems([
        { id: 'a', parent: 'b', index: 0, text: 'a' },
        { id: 'b', parent: 'a', index: 0, text: 'b' },
      ]),
    ).toEqual(['a is in a cycle through a', 'b is in a cycle through b'])
    expect(
      treeProblems([{ id: 'a', parent: 'a', index: 0, text: 'a' }]),
    ).toEqual(['a is its own parent'])
  })

  test('one sibling per position, numbered without a gap', () => {
    expect(
      treeProblems([
        { id: 'a', parent: null, index: 0, text: 'a' },
        { id: 'b', parent: null, index: 0, text: 'b' },
      ]).sort(),
    ).toEqual(['b shares position 0 under -', 'position 1 under - is empty'])
    expect(
      treeProblems([
        { id: 'a', parent: null, index: 0, text: 'a' },
        { id: 'b', parent: null, index: 2, text: 'b' },
      ]).sort(),
    ).toEqual(['position 1 under - is empty'])
  })
})

describe('a peer’s own presentation, as a node list', () => {
  /** The elements a browser hands `evaluateAll`, as they are shaped. */
  const element = (id, region, text, kind = 'paragraph') => ({
    getAttribute: (name) => {
      if (name === 'data-block-id') return id
      if (name === 'data-kind') return kind
      return null
    },
    closest: (selector) =>
      selector === '[data-block-children]' ? region : null,
    textContent: text,
  })
  const region = (parent) => ({
    getAttribute: (name) => (name === 'data-block-children' ? parent : null),
  })

  test('a nested block names the region that draws it, and its position there', () => {
    const nodes = drawnNodes([
      element('a', null, 'Intro'),
      element('b', null, 'Section'),
      element('c', region('b'), 'First child'),
      element('d', region('b'), 'Second child'),
    ])
    expect(nodes.map((node) => node.parent)).toEqual([null, null, 'b', 'b'])
    expect(nodes.map((node) => node.index)).toEqual([0, 1, 0, 1])
    expect(treeProblems(nodes)).toEqual([])
  })

  test('a block drawn twice, or in two places, is a problem the comparison names', () => {
    const nodes = drawnNodes([
      element('a', null, 'Intro'),
      element('a', null, 'Intro'),
    ])
    expect(treeProblems(nodes)).toEqual(['2 nodes share the id a'])
  })
})
