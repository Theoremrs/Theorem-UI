import { expect, test } from 'bun:test'
import { sitePathOf } from '@/lib/theorem/notes-index/publish'

test('a published path reads the way the server may write it', () => {
  expect(sitePathOf('/site/notes/Docs/Plan.md#x', 'notes')).toBe('Docs/Plan')
})

test('the public routes sit at the root, outside the signed-in layout', async () => {
  const { routeTree } = await import('@/routeTree.gen')
  const top = (
    routeTree.children as unknown as Array<{
      options: { id?: string; path?: string }
    }>
  ).map((r) => r.options.path ?? r.options.id)
  expect(top).toContain('/s/$shareId/$entryId')
  expect(top).toContain('/site/$slug/$')
})
