// SOURCING: bun:test over the real property client, the note cache and Loro merge (note-canonical), with installFakeTheorem answering the Files routes. NP-PROP-01, NP-PROP-02, NP-PROP-03
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { encodeNote, mergeNote, reviseNote } from '../note-canonical'
import { noteKey } from '../notes'
import type { Note } from '../notes'
import {
  applyPropertyRename,
  controlText,
  editProperty,
  fetchCatalog,
  inferType,
  planPropertyRename,
  undoPropertyRename,
  valueOfControl,
} from './properties'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const note = (markdown: string): Note => ({
  documentId: 'doc-1',
  title: 'Glaze',
  markdown,
  savedMarkdown: markdown,
  revision: { position: 1 } as Note['revision'],
  canonical: encodeNote(markdown),
  documentKind: 'note',
  editable: true,
  origin: { kind: 'user_authored' } as Note['origin'],
  retired: false,
})

test('NP-PROP-01: each stored value reads as its typed control and goes back as the YAML it came from', () => {
  expect(inferType('due', '2026-12-01')).toBe('date')
  expect(inferType('at', '2026-12-01T09:30:00')).toBe('datetime')
  expect(inferType('done', true)).toBe('checkbox')
  expect(inferType('pages', 12)).toBe('number')
  expect(inferType('tags', ['a'])).toBe('tags')
  expect(inferType('see', '[[Kiln]]')).toBe('link')
  expect(inferType('mood', 'calm')).toBe('text')
  expect(valueOfControl('number', '12')).toBe(12)
  expect(valueOfControl('number', 'x')).toBeUndefined()
  expect(valueOfControl('tags', '#a, b')).toEqual(['a', 'b'])
  expect(valueOfControl('link', 'Kiln')).toBe('[[Kiln]]')
  expect(valueOfControl('text', '  ')).toBeUndefined()
  expect(controlText('datetime', '2026-12-01T09:30:00')).toBe(
    '2026-12-01T09:30',
  )
  expect(controlText('link', '[[Kiln]]')).toBe('Kiln')
  expect(controlText('list', ['a', 'b'])).toBe('a, b')
})

test('NP-PROP-02: a property edit rewrites only the head of the cached note, and merges with a body edit made elsewhere', () => {
  const start = '---\ntitle: Glaze\ndue: 2026-12-01\n---\n\nalpha\n\nomega\n'
  const client = new QueryClient()
  client.setQueryData(noteKey('doc-1'), note(start))
  expect(editProperty(client, 'doc-1', 'due', '2026-12-09')).toBe(true)
  const edited = client.getQueryData<Note>(noteKey('doc-1'))!
  expect(edited.markdown).toContain('due: 2026-12-09')
  expect(edited.markdown.endsWith('\n\nalpha\n\nomega\n')).toBe(true)

  // The save path: another device changed the body on the same base revision.
  const base = encodeNote(start)
  const remote = reviseNote(base, start.replace('alpha', 'alpha remote'))
  const merged = mergeNote(base, edited.markdown, remote)
  expect(merged?.markdown).toContain('due: 2026-12-09')
  expect(merged?.markdown).toContain('alpha remote')
})

test('NP-PROP-02: a note that cannot be edited refuses the property edit', () => {
  const client = new QueryClient()
  client.setQueryData(noteKey('doc-1'), {
    ...note('---\na: 1\n---\n'),
    editable: false,
  })
  expect(editProperty(client, 'doc-1', 'a', 2)).toBe(false)
})

test('NP-PROP-03: the catalog lists counts, and a rename previews, applies and undoes by plan id', async () => {
  const sent: unknown[] = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/files/v1/properties/catalog': () => ({
      properties: [
        { name: 'due', type: 'date', count: '4' },
        { name: 'mood', type: 'unknown-type', count: 2 },
      ],
    }),
    'POST /api/files/v1/properties/renames': async (_p, request) => {
      const body = (await request.json()) as Record<string, unknown>
      sent.push(body)
      return body.dry_run
        ? {
            plan_id: 'plan-1',
            changes: [{ path: 'a.md', before: 'due: x', after: 'deadline: x' }],
          }
        : { plan_id: 'plan-1', applied: 4, undo_plan_id: 'undo-1' }
    },
  })
  try {
    expect(await fetchCatalog()).toEqual([
      { name: 'due', type: 'date', count: 4 },
      { name: 'mood', type: 'text', count: 2 },
    ])
    const plan = await planPropertyRename('due', 'deadline')
    expect(plan.planId).toBe('plan-1')
    expect(plan.changes).toHaveLength(1)
    const receipt = await applyPropertyRename('due', 'deadline', plan.planId)
    expect(receipt).toEqual({ applied: 4, undoPlanId: 'undo-1' })
    await undoPropertyRename('due', 'deadline', receipt.undoPlanId)
    expect(sent).toMatchObject([
      { from: 'due', to: 'deadline', dry_run: true },
      { from: 'due', to: 'deadline', dry_run: false, plan_id: 'plan-1' },
      { from: 'deadline', to: 'due', dry_run: false, plan_id: 'undo-1' },
    ])
  } finally {
    restore()
  }
})
