// SOURCING: bun:test over the pure connection readings (connections.ts): the kind a graph link reads as, and the Files links read as connections.
import { expect, test } from 'bun:test'
import type { ClassRegistry, ObjectClass } from './classes'
import {
  connectionsOf,
  filesConnections,
  graphConnections,
  linkKind,
  linkLabel,
  noteEdges,
  noteLinks,
} from './connections'
import type { GraphLink } from './connections'
import type { ObjectEntry } from './library'
import type { NoteLink } from '@/lib/theorem/notes-index/links'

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

test('a name in a page is not a connection until it is linked', () => {
  const page = entry('note:p', 'Leverage points', 'p')
  const other = entry('note:q', 'Systems thinking', 'q')
  const connections = connectionsOf({
    entries: [page, other],
    registry,
    collections: [],
    markdown: new Map([
      ['p', '# Leverage points\n\nSee Systems thinking for the loop.'],
    ]),
  })
  expect(connections).toEqual([])
})

test('Files links are connections, a property link labelled by its property', () => {
  const refs: Record<string, string> = {
    'A.md': 'note:a',
    'B.md': 'note:b',
    'C.md': 'note:c',
  }
  const got = filesConnections(
    [
      { from: 'A.md', to: 'B.md', kind: 'wikilink' },
      { from: 'A.md', to: 'B.md', kind: 'markdown' },
      { from: 'A.md', to: 'C.md', kind: 'property', property: 'project' },
      { from: 'B.md', to: 'C.md', kind: 'embed' },
      { from: 'B.md', to: null, kind: 'wikilink' },
      { from: 'B.md', to: 'img.png', kind: 'embed' },
      { from: 'B.md', to: 'B.md', kind: 'wikilink' },
    ],
    (path) => refs[path],
  )
  expect(got.map((c) => [c.from, c.to, c.label, c.kind])).toEqual([
    ['note:a', 'note:b', 'Links to', 'explicit'],
    ['note:a', 'note:c', 'project', 'explicit'],
    ['note:b', 'note:c', 'Embeds', 'explicit'],
  ])
})

/** A row as /links and /backlinks report one, between two documents. */
const row = (from: string, to: string | null, over = {}): NoteLink => ({
  from: `${from}.md`,
  fromEntryId: `doc:${from}`,
  target: 'x',
  resolved: to && `${to}.md`,
  resolvedEntryId: to ? `doc:${to}` : undefined,
  kind: 'wikilink',
  line: 1,
  ...over,
})
const edges = (links: NoteLink[], backlinks: NoteLink[]) =>
  noteEdges(links, backlinks).map((e) => [e.from, e.to, e.kind])

test('one note is drawn with each neighbour once, by the first link written', () => {
  expect(
    edges(
      [
        row('a', 'b', { kind: 'embed' }),
        row('a', 'b'),
        row('a', 'c', { kind: 'property', property: 'project' }),
        row('a', null),
      ],
      [row('b', 'a'), row('d', 'a'), row('d', 'a', { kind: 'embed' })],
    ),
  ).toEqual([
    ['a', 'b', 'embed'],
    ['a', 'c', 'property'],
    ['b', 'a', 'wikilink'],
    ['d', 'a', 'wikilink'],
  ])
})

test('an accepted suggestion is drawn once, and not beside a written link', () => {
  // Theorem reports an accepted suggestion from both ends.
  const related = (from: string, to: string) =>
    row(from, to, { kind: 'related' })
  expect(edges([related('a', 'b')], [related('b', 'a')])).toEqual([
    ['a', 'b', 'related'],
  ])
  expect(
    edges([related('a', 'b')], [row('b', 'a'), related('b', 'a')]),
  ).toEqual([['b', 'a', 'wikilink']])
})

test('a conversation, and a file that is no document, draw nothing', () => {
  const conversation = { threadId: 't1', title: 'Plan', at: undefined }
  expect(
    edges(
      [row('a', 'img', { resolvedEntryId: 'fs:12' })],
      [
        row('', null, {
          fromEntryId: undefined,
          kind: 'related',
          conversation,
        }),
      ],
    ),
  ).toEqual([])
})
