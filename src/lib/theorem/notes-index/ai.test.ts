// SOURCING: bun:test with the fake Theorem client (stories/fake-theorem) answering the document, revision and backlink routes, and window.fetch spied for the GraphQL record changes. NP-AI-01 (provenance to edits with their before text), NP-AI-03 (the field setting and who filled a value), NP-AI-04 (conversation rows of /backlinks).
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { fetchBacklinks } from './links'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FieldSpec } from '@/components/records/contract'
import {
  agentFillsOf,
  fetchAgentEdits,
  fetchFilledBy,
  isAgentActor,
  withAgentFills,
} from './ai'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
let restore = () => {}
afterEach(() => restore())

const block = (blockId: string, text: string) => ({
  blockId,
  blockKind: 'paragraph',
  text,
})
const author = (kind: 'person' | 'agent') => ({ kind, id: kind })

test('NP-AI-01: the agent spans become edits, each with the text the agent replaced', async () => {
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c', tenantId: 't' }),
    'GET /api/documents/v2/documents/:id/revisions': () => ({
      revisions: [
        { revision: 1, at: '2026-11-29T09:00:00Z', author: author('person') },
        { revision: 2, at: '2026-11-29T10:00:00Z', author: author('agent') },
      ],
    }),
    'GET /api/documents/v2/documents/:id/revisions/:n': () => ({
      revision: 1,
      blocks: [block('a', 'Alpha.'), block('b', 'A long second paragraph.')],
    }),
    'GET /api/documents/v2/documents/:id': () => ({
      summary: { documentId: 'doc:1', revision: { position: 2 } },
      blocks: [
        block('a', 'Alpha.'),
        block('b', 'Tight second.'),
        block('c', 'Added.'),
      ],
      provenance: [
        { blockId: 'a', start: 0, end: 6, actorId: 'user:travis' },
        { blockId: 'b', start: 0, end: 13, actorId: 'agent:theorem' },
        { blockId: 'c', start: 0, end: 6, actorId: 'agent:theorem' },
      ],
    }),
  })
  const read = await fetchAgentEdits('doc:1')
  expect(read.edits).toEqual([
    {
      blockId: 'b',
      actorId: 'agent:theorem',
      after: 'Tight second.',
      before: 'A long second paragraph.',
    },
    { blockId: 'c', actorId: 'agent:theorem', after: 'Added.', before: null },
  ])
})

test('NP-AI-01: a note no agent wrote a revision of is known from its revision list alone', async () => {
  const reads: string[] = []
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c', tenantId: 't' }),
    'GET /api/documents/v2/documents/:id/revisions': () => {
      reads.push('revisions')
      return {
        revisions: [
          { revision: 1, at: '2026-11-29T09:00:00Z', author: author('person') },
        ],
      }
    },
    'GET /api/documents/v2/documents/:id/revisions/:n': () => {
      reads.push('revision')
      return { revision: 1, blocks: [] }
    },
    'GET /api/documents/v2/documents/:id': () => {
      reads.push('document')
      return { summary: { documentId: 'doc:1' }, blocks: [], provenance: [] }
    },
  })
  expect((await fetchAgentEdits('doc:1')).edits).toEqual([])
  expect(reads).toEqual(['revisions'])
})

test('NP-AI-01: only agent actors count', () => {
  expect(isAgentActor('agent:theorem')).toBe(true)
  expect(isAgentActor('user:travis')).toBe(false)
  expect(isAgentActor('x', 'agent')).toBe(true)
})

test('NP-AI-03: a field carries agent_fills with instructions, and clearing it removes the key', () => {
  const field: FieldSpec = {
    key: 'summary',
    label: 'Summary',
    field_type: { kind: 'long_text' },
    required: false,
    system: false,
  }
  expect(agentFillsOf(field)).toBeUndefined()
  const on = withAgentFills(field, { instructions: 'Two sentences.' })
  expect(on.agent_fills).toEqual({ instructions: 'Two sentences.' })
  expect(on.key).toBe('summary')
  expect(agentFillsOf(on)).toEqual({ instructions: 'Two sentences.' })
  expect('agent_fills' in withAgentFills(on, undefined)).toBe(false)
})

test('NP-AI-03: a value shows who filled it, from the record changes', async () => {
  const fetched = spyOn(window, 'fetch')
  fetched.mockImplementation(
    (async () =>
      new Response(
        JSON.stringify({
          data: {
            recordChanges: {
              changes: [
                {
                  id: 'c2',
                  recordId: 'r1',
                  objectTypeId: 't',
                  kind: 'updated',
                  changed: { summary: { from: null, to: 'S' } },
                  actor: 'agent:theorem',
                  atMs: 2,
                },
                {
                  id: 'c1',
                  recordId: 'r1',
                  objectTypeId: 't',
                  kind: 'created',
                  changed: { title: { from: null, to: 'T' } },
                  actor: 'user:travis',
                  atMs: 1,
                },
              ],
            },
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch,
  )
  try {
    expect(await fetchFilledBy('r1', 'summary')).toEqual({
      actor: 'agent:theorem',
      agent: true,
      atMs: 2,
    })
    expect((await fetchFilledBy('r1', 'title'))?.agent).toBe(false)
    expect(await fetchFilledBy('r1', 'missing')).toBeUndefined()
  } finally {
    fetched.mockRestore()
  }
})

test('NP-AI-04: backlinks rows of kind conversation become threads, once each', async () => {
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c', tenantId: 't' }),
    'GET /api/files/v1/backlinks': () => ({
      links: [
        { from: 'Notes/Log.md', target: 'A', kind: 'wikilink', line: 1 },
        {
          kind: 'conversation',
          thread_id: 't1',
          title: 'Plan the launch',
          at: '2026-11-29T10:00:00Z',
        },
        {
          kind: 'conversation',
          thread_id: 't1',
          title: 'Plan the launch',
          at: '2026-11-29T10:00:00Z',
        },
        {
          kind: 'conversation',
          thread_id: 't2',
          title: 'Tighten the intro',
          at: '2026-11-29T11:00:00Z',
        },
      ],
    }),
  })
  const links = await fetchBacklinks('Notes/A.md')
  expect(
    links
      .flatMap((l) => (l.conversation ? [l.conversation] : []))
      .map((c) => [c.threadId, c.title]),
  ).toEqual([
    ['t1', 'Plan the launch'],
    ['t2', 'Tighten the intro'],
  ])
  expect(links.filter((l) => !l.conversation).map((l) => l.from)).toEqual([
    'Notes/Log.md',
  ])
})
