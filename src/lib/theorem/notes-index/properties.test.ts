// SOURCING: bun:test over the real property client, the note cache and Automerge merge (note-canonical), with installFakeTheorem answering the Files routes. NP-PROP-01, NP-PROP-02, NP-PROP-03
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  applyPropertyRename,
  controlText,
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
      return body.dryRun
        ? {
            planId: 'plan-1',
            changes: [{ path: 'a.md', before: 'due: x', after: 'deadline: x' }],
          }
        : { planId: 'plan-1', applied: 4, undoPlanId: 'undo-1' }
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
      { from: 'due', to: 'deadline', dryRun: true },
      { from: 'due', to: 'deadline', dryRun: false, planId: 'plan-1' },
      { from: 'deadline', to: 'due', dryRun: false, planId: 'undo-1' },
    ])
  } finally {
    restore()
  }
})
