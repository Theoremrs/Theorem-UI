// SOURCING: bun:test over graph-scene's pure filters and the PNG scene drawn by graph-export onto a recording 2D context (happy-dom has no canvas).
import { expect, test } from 'bun:test'
import { drawScene, resolveColour, sceneBounds } from './graph-export'
import type { GraphScene } from './graph-export'
import { cosmosModel, dropOrphans, tagNodes, tagsByRef } from './graph-scene'

const entries = [
  { ref: 'a', title: 'A' },
  { ref: 'b', title: 'B' },
  { ref: 'c', title: 'C' },
]

test('tags group by name whatever the capitalisation and name only the objects shown', () => {
  const tags = new Map([
    ['a', ['Plan', 'idea']],
    ['b', ['plan']],
    ['gone', ['plan']],
  ])
  const nodes = tagNodes(['a', 'b', 'c'], tags)
  expect(nodes.map((n) => [n.id, n.refs])).toEqual([
    ['tag:plan', ['a', 'b']],
    ['tag:idea', ['a']],
  ])
})

test('tags are read per note from the Files graph, without the hash', () => {
  const byPath = new Map([['N/A.md', { documentId: 'a' }]])
  const out = tagsByRef(
    {
      notes: [
        { path: 'N/A.md', title: 'A', tags: ['#x', 'y'] },
        { path: 'N/Z.md', title: 'Z', tags: ['q'] },
      ],
    },
    byPath,
  )
  expect([...out]).toEqual([['a', ['x', 'y']]])
})

test('orphans drop out unless they are the object the graph is around', () => {
  const edges = [{ from: 'a', to: 'b' }]
  expect(dropOrphans(entries, edges).map((e) => e.ref)).toEqual(['a', 'b'])
  expect(dropOrphans(entries, edges, 'c').map((e) => e.ref)).toEqual([
    'a',
    'b',
    'c',
  ])
})

test('the cosmos model holds each edge once, tags as nodes, and degrees', () => {
  const model = cosmosModel(
    entries,
    [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
    ],
    [{ id: 'tag:x', name: 'x', refs: ['a', 'c'] }],
  )
  expect(model.nodes.map((n) => [n.id, n.kind, n.degree])).toEqual([
    ['a', 'note', 2],
    ['b', 'note', 1],
    ['c', 'note', 1],
    ['tag:x', 'tag', 2],
  ])
  expect(model.links).toEqual([
    [0, 1],
    [0, 3],
    [2, 3],
  ])
})

test('the PNG scene draws every link and every node with its name', () => {
  const scene: GraphScene = {
    nodes: [
      { x: 0, y: 0, label: 'A', color: 'red', radius: 6 },
      { x: 100, y: 50, label: 'B', color: 'blue', radius: 6 },
    ],
    links: [[0, 1]],
    background: 'white',
    ink: 'black',
  }
  const calls: string[] = []
  const ctx = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args: unknown[]) => {
          calls.push(
            `${String(name)}${name === 'fillText' ? `:${args[0]}` : ''}`,
          )
        },
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D
  drawScene(ctx, scene)
  expect(calls.filter((c) => c === 'lineTo').length).toBe(1)
  expect(calls.filter((c) => c === 'arc').length).toBe(2)
  expect(calls.filter((c) => c.startsWith('fillText'))).toEqual([
    'fillText:A',
    'fillText:B',
  ])
  const bounds = sceneBounds(scene)
  expect(bounds.width).toBeGreaterThan(100)
  expect(bounds.height).toBeGreaterThan(50)
})

test('a colour resolves through the page', () => {
  expect(typeof resolveColour(document.body, 'red')).toBe('string')
})
