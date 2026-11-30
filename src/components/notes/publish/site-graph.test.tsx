import { expect, test } from 'bun:test'
import { siteGraph } from './site-graph'
import { navigationPages, sitePathOf } from '@/lib/theorem/notes-index/publish'
import type { PublicPage } from '@/lib/theorem/notes-index/publish'

const page = (title: string, links: PublicPage['links']): PublicPage => ({
  title,
  html: '',
  markdown: '',
  links,
  navigation: [],
})

test('the site graph joins published pages by their published links only', () => {
  const graph = siteGraph(
    'notes',
    new Map([
      [
        'A',
        page('A', [
          { href: '/site/notes/B', published: true },
          { href: 'Z', published: false },
        ]),
      ],
      ['B', page('B', [{ href: 'A.md', published: true }])],
      ['C', page('C', [])],
    ]),
  )
  expect(graph.nodes.map((n) => n.path)).toEqual(['A', 'B', 'C'])
  expect(graph.links).toEqual([
    { from: 'A', to: 'B' },
    { from: 'B', to: 'A' },
  ])
})

test('paths and navigation read the way the server may write them', () => {
  expect(sitePathOf('/site/notes/Docs/Plan.md#x', 'notes')).toBe('Docs/Plan')
  expect(
    navigationPages([
      {
        title: 'Docs',
        path: 'Docs',
        children: [{ title: 'Plan', path: 'Docs/Plan' }],
      },
      { title: 'Home', path: 'Home' },
    ]).map((p) => p.path),
  ).toEqual(['Docs/Plan', 'Home'])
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
