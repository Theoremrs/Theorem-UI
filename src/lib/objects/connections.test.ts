// SOURCING: bun:test over the pure connection readings (connections.ts): the kind a graph link reads as, and the mentions found in a page's text.
import { expect, test } from 'bun:test'
import type { ClassRegistry, ObjectClass } from './classes'
import {
  connectionsOf,
  graphConnections,
  linkKind,
  linkLabel,
  noteLinks,
} from './connections'
import type { GraphLink } from './connections'
import type { ObjectEntry } from './library'

const link = (over: Partial<GraphLink>): GraphLink => ({
  id: 'l',
  from: 'a',
  to: 'b',
  type: 'RELATES_TO',
  direction: 'out',
  provenance: [],
  ...over,
})

test('a link Theorem writes when it derives one object from another is where it came from', () => {
  expect(linkKind(link({ type: 'DERIVED_AS_MEMORY_DOCUMENT' }))).toBe(
    'provenance',
  )
  expect(linkKind(link({ type: 'HAS_REVISION' }))).toBe('provenance')
  expect(linkKind(link({ provenance: [{ run: 'r' }] }))).toBe('provenance')
  expect(linkKind(link({ type: 'RELATES_TO' }))).toBe('explicit')
  // A revision link of another name is no derivation.
  expect(linkKind(link({ type: 'HAS_REVISIONS_OF' }))).toBe('explicit')
  expect(linkKind(link({ type: 'DERIVED_AS_X', confidence: 0.5 }))).toBe(
    'inferred',
  )
})

test('the graph between objects leaves revisions to History and says a link once', () => {
  const links = [
    link({ id: '1', from: 'n:page', to: 'n:page:rev:1', type: 'HAS_REVISION' }),
    link({
      id: '2',
      from: 'n:page',
      to: 'n:mem',
      type: 'DERIVED_AS_MEMORY_DOCUMENT',
    }),
    link({
      id: '3',
      from: 'n:page',
      to: 'n:mem',
      type: 'DERIVED_AS_MEMORY_DOCUMENT',
    }),
    link({
      id: '4',
      from: 'n:spec',
      to: 'n:page',
      type: 'describedIn',
      confidence: 0.4,
    }),
    link({ id: '5', from: 'n:spec', to: 'n:page', type: 'describedIn' }),
  ]
  const refs: Record<string, string> = { 'n:page': 'note:p', 'n:mem': 'note:m' }
  const got = graphConnections(
    links,
    (id) => refs[id] ?? id,
    (from, type) =>
      from === 'n:spec' && type === 'describedIn' ? 'Described in' : undefined,
  )
  expect(got.map((c) => [c.from, c.label, c.to, c.kind])).toEqual([
    ['note:p', 'Derived as memory document', 'note:m', 'provenance'],
    ['n:spec', 'Described in', 'note:p', 'explicit'],
  ])
})

test('a link type no field declares reads in words', () => {
  expect(linkLabel('DERIVED_AS_MEMORY_DOCUMENT')).toBe(
    'Derived as memory document',
  )
  expect(linkLabel('relatedTo')).toBe('Related to')
  expect(linkLabel('related')).toBe('Related')
  expect(linkLabel('')).toBe('')
})

test("a page's links name documents by their ids, encoded or not", () => {
  const id = `note:${'a1'.repeat(32)}`
  expect(
    noteLinks(
      `See [the tally](/notes/${encodeURIComponent(id)}), https://theorem.rs/notes/${id}: and /notes/abc.`,
    ),
  ).toEqual([id, id])
  // A broken escape is no link.
  expect(noteLinks('/notes/note%3Zabcdef')).toEqual([])
})

const cls = { id: 'class:page', type: { fields: [] } } as unknown as ObjectClass
const entry = (
  ref: string,
  title: string,
  documentId?: string,
): ObjectEntry => ({
  ref,
  cls,
  title,
  documentId,
  origin: 'authored',
})
const registry = {} as ClassRegistry

test('a page does not mention the object that shares its title, and does mention the others it names', () => {
  const page = entry('note:p', 'Leverage points', 'p')
  const memory = entry('memory:p', 'Leverage points')
  const other = entry('note:q', 'Systems thinking', 'q')
  const connections = connectionsOf({
    entries: [page, memory, other],
    registry,
    collections: [],
    markdown: new Map([
      ['p', '# Leverage points\n\nSee Systems thinking for the loop.'],
    ]),
  })
  expect(connections.map((c) => [c.from, c.to, c.label, c.kind])).toEqual([
    ['note:p', 'note:q', 'Mentions', 'inferred'],
  ])
})
