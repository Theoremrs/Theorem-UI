// SOURCING: bun:test over the tag pane's own tree and related-tag functions and its search client, with installFakeTheorem answering the Files routes. NP-TAG-02
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { fetchTagged, fetchTags, relatedTags, tagTree } from './tags'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

test('NP-TAG-02: tags nest by slash with counts, a parent that no note carries still exists', () => {
  const tree = tagTree([
    { tag: '#research/ml', count: 3 },
    { tag: 'research/stats', count: 1 },
    { tag: 'kiln', count: 2 },
  ])
  const research = tree.find((n) => n.tag === 'research')!
  expect(research.own).toBe(0)
  expect(research.total).toBe(4)
  expect(research.children.map((c) => c.tag)).toEqual([
    'research/ml',
    'research/stats',
  ])
  expect(tree.map((n) => n.tag)).toEqual(['research', 'kiln'])
})

test('NP-TAG-02: related tags are the ones that share notes with the tag or what nests under it', () => {
  const related = relatedTags(
    [
      { path: 'a.md', tags: ['research/ml', 'kiln', 'glaze'] },
      { path: 'b.md', tags: ['research', 'kiln'] },
      { path: 'c.md', tags: ['other'] },
    ],
    '#research',
  )
  expect(related).toEqual([
    { tag: 'kiln', count: 2 },
    { tag: 'glaze', count: 1 },
  ])
})

test('NP-TAG-02: the pane reads counts and a tag page reads its notes with the tagged blocks', async () => {
  const queries: string[] = []
  const restore = installFakeTheorem({
    'GET /api/files/v1/tags': () => ({ tags: [{ tag: '#kiln', count: '2' }] }),
    'GET /api/files/v1/search': (_p, request) => {
      queries.push(new URL(request.url).searchParams.get('query') ?? '')
      return {
        hits: [
          {
            path: 'Firing.md',
            title: 'Firing',
            entry_id: 'doc:1',
            blocks: [
              {
                block_id: 'b1',
                line: 4,
                heading: 'Notes',
                text: 'cone 6 #kiln',
              },
            ],
          },
        ],
      }
    },
  })
  try {
    expect(await fetchTags()).toEqual([{ tag: 'kiln', count: 2 }])
    const [note] = await fetchTagged('#kiln')
    expect(queries).toEqual(['tag:#kiln'])
    expect(note).toMatchObject({
      title: 'Firing',
      entryId: 'doc:1',
      blocks: [{ blockId: 'b1', heading: 'Notes' }],
    })
  } finally {
    restore()
  }
})
