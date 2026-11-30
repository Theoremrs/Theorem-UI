// SOURCING: bun:test mounting the Tags pane with React into happy-dom, over the real tag client and the SDK's files graph, with installFakeTheorem answering the routes. NP-TAG-02
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { TagsPane } from './tags-pane'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(cleanup)

const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy()
  return act(async () => (el as HTMLElement).click())
}

test('NP-TAG-02: the pane nests tags with counts, and a tag opens a page with its notes, tagged blocks, related tags and a body to write', async () => {
  const restore = installFakeTheorem({
    'GET /api/files/v1/tags': () => ({
      tags: [
        { tag: '#research/ml', count: 3 },
        { tag: '#kiln', count: 2 },
      ],
    }),
    'GET /api/files/v1/search': () => ({
      hits: [
        {
          path: 'Firing.md',
          title: 'Firing',
          entry_id: 'doc:1',
          blocks: [
            { block_id: 'b1', line: 4, heading: 'Notes', text: 'cone 6' },
          ],
        },
      ],
    }),
    'GET /api/files/v1/graph': () => ({
      notes: [
        { path: 'Firing.md', tags: ['kiln', 'glaze'] },
        { path: 'Other.md', tags: ['kiln', 'glaze'] },
      ],
    }),
  })
  try {
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <TagsPane />
      </QueryClientProvider>,
    )
    const research = await waitFor(() =>
      document.querySelector('[data-tag="research"]'),
    )
    expect(research.textContent).toContain('3')
    expect(document.querySelector('[data-tag="research/ml"]')).toBeTruthy()
    await click(document.querySelector('[aria-label="Collapse research"]'))
    expect(document.querySelector('[data-tag="research/ml"]')).toBeNull()

    await click(document.querySelector('[data-tag="kiln"]'))
    const article = await waitFor(() =>
      document.querySelector('[data-tag-page]'),
    )
    await waitFor(() => article.textContent.includes('Firing'))
    expect(article.textContent).toContain('Notes / ')
    expect(article.textContent).toContain('cone 6')
    await waitFor(() => article.querySelector('[data-related-tag="glaze"]'))
    expect(
      article.querySelector('textarea[aria-label="Write about #kiln"]'),
    ).toBeTruthy()
  } finally {
    restore()
  }
})

test('NP-TAG-03: a tag renames with a dry-run plan first, applies, and undoes; delete and colour are on the page', async () => {
  const sent: Record<string, unknown>[] = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/files/v1/tags': () => ({ tags: [{ tag: '#ml', count: 20 }] }),
    'GET /api/files/v1/search': () => ({ hits: [] }),
    'GET /api/files/v1/graph': () => ({ notes: [] }),
    'POST /api/files/v1/tags/rewrites': async (_p, request) => {
      const body = (await request.json()) as Record<string, unknown>
      sent.push(body)
      return body.dry_run
        ? {
            plan_id: 'plan-1',
            changes: Array.from({ length: 20 }, (_, i) => ({
              path: `n${i}.md`,
              before: '#ml',
              after: '#machine-learning',
            })),
          }
        : { plan_id: 'plan-1', applied: 20, undo_plan_id: 'undo-1' }
    },
  })
  const type = (input: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const named = (text: string) =>
    [...document.querySelectorAll('button')].find((b) =>
      b.textContent.trim().startsWith(text),
    )
  try {
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <TagsPane />
      </QueryClientProvider>,
    )
    await click(await waitFor(() => document.querySelector('[data-tag="ml"]')))
    await click(await waitFor(() => named('Rename')))
    await type(
      await waitFor(() =>
        document.querySelector<HTMLInputElement>(
          'input[aria-label="New tag name"]',
        ),
      ),
      '#machine-learning',
    )
    await click(named('Preview'))
    await waitFor(() => document.body.textContent.includes('20 notes change'))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      op: 'rename',
      from: '#ml',
      to: '#machine-learning',
      dry_run: true,
    })
    await click(named('Rename in 20 notes'))
    await waitFor(() => named('Undo'))
    expect(sent[1]).toMatchObject({ dry_run: false, plan_id: 'plan-1' })
    await click(named('Undo'))
    await waitFor(() => sent.length === 3)
    expect(sent[2]).toMatchObject({ plan_id: 'undo-1', undo: true })

    // Back on the page of #ml: Delete previews the same way, and a colour can be set.
    await click(await waitFor(() => named('Delete')))
    await click(await waitFor(() => named('Preview')))
    await waitFor(() => sent.length === 4)
    expect(sent[3]).toMatchObject({ op: 'delete', from: '#ml', dry_run: true })
    expect(
      document.querySelector('input[aria-label="Tag colour"]'),
    ).toBeTruthy()
  } finally {
    restore()
  }
})
