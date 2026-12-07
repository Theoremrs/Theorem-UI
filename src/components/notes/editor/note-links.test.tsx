// SOURCING: bun:test over happy-dom with the repo's render helpers (test/blocks/render), a QueryClientProvider as the app has, and a fake LinkApi supplied through NoteLinksContext, so no module is mocked process-wide.
import { afterEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, click, render, waitFor } from '../../../../test/blocks/render'
import { NoteLinksContext } from './link-api'
import type { LinkApi } from './link-api'
import { NoteLink } from './note-views'

afterEach(cleanup)

const SOURCE = 'doc-source'

function fakeApi(
  resolutions: Record<
    string,
    {
      path?: string
      entryId?: string
      candidates?: Array<{ path: string; entryId: string; title: string }>
    }
  >,
) {
  const calls = {
    resolve: [] as Array<[string, string | undefined]>,
    opened: [] as string[],
    created: [] as Array<[string, string | undefined]>,
  }
  const made = new Set<string>()
  const api = {
    resolve: async (target: string, from?: string) => {
      calls.resolve.push([target, from])
      if (made.has(target))
        return { path: `${target}.md`, entryId: 'doc:new', candidates: [] }
      const found = resolutions[target]
      return { candidates: [], ...found }
    },
    vaultPathOf: async (id: string) =>
      id === SOURCE ? 'Notes/Source.md' : undefined,
    documentIdOf: async (r: { path?: string; entryId?: string }) =>
      r.path?.replace(/\.md$/, '').replace(/\W/g, '-') ?? undefined,
    createNote: async (target: string, from?: string) => {
      calls.created.push([target, from])
      made.add(target)
      return 'new'
    },
    open: (id: string) => calls.opened.push(id),
  } as unknown as LinkApi
  return { api, calls }
}

async function link(api: LinkApi, value: string, alias: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
  const mounted = await render(
    <QueryClientProvider client={client}>
      <NoteLinksContext value={{ documentId: SOURCE, api }}>
        <NoteLink value={value} alias={alias} />
      </NoteLinksContext>
    </QueryClientProvider>,
  )
  const anchor = await waitFor(() =>
    mounted.container.querySelector<HTMLAnchorElement>(
      'a.note-link[data-resolved]',
    ),
  )
  return { ...mounted, anchor }
}

test('a link resolves from its note and carries the contract markup', async () => {
  const { api, calls } = fakeApi({
    'Project Alpha': {
      path: 'Projects/Project Alpha.md',
      entryId: 'doc:alpha',
    },
  })
  const { anchor } = await link(api, 'Project Alpha#Setup')
  expect(calls.resolve[0]).toEqual(['Project Alpha', 'Notes/Source.md'])
  expect(anchor.dataset.noteLink).toBe('Project Alpha#Setup')
  expect(anchor.dataset.entryId).toBe('doc:alpha')
  await waitFor(() => anchor.dataset.resolved === 'true')
  expect(anchor.getAttribute('href')).toBe(
    '/notes/Projects-Project-Alpha#Setup',
  )
})

test('following a link opens the note [[Work/Plan]] names', async () => {
  const { api, calls } = fakeApi({
    'Work/Plan': { path: 'Work/Plan.md', entryId: 'doc:work-plan' },
  })
  const { anchor } = await link(api, 'Work/Plan')
  await waitFor(() => anchor.getAttribute('href'))
  await click(anchor)
  await waitFor(() => calls.opened.length)
  expect(calls.opened).toEqual(['Work-Plan'])
})

test('an ambiguous link offers its candidates and opens the one picked', async () => {
  const { api, calls } = fakeApi({
    Plan: {
      candidates: [
        { path: 'Work/Plan.md', entryId: 'doc:a', title: 'Plan' },
        { path: 'Home/Plan.md', entryId: 'doc:b', title: 'Plan' },
      ],
    },
  })
  const { anchor } = await link(api, 'Plan')
  await waitFor(() => anchor.dataset.resolved === 'ambiguous')
  await click(anchor)
  const options = await waitFor(() => {
    const found = document.querySelectorAll(
      '[data-slot="note-link-candidates"] [role="option"]',
    )
    return found.length ? [...found] : undefined
  })
  expect(options.map((o) => o.textContent)).toEqual([
    'PlanWork/Plan.md',
    'PlanHome/Plan.md',
  ])
  await click(options[1]!)
  await waitFor(() => calls.opened.length)
  expect(calls.opened).toEqual(['Home-Plan'])
})

test('an unresolved link is dimmed, and clicking makes its note and resolves it', async () => {
  const { api, calls } = fakeApi({})
  const { anchor } = await link(api, 'Ideas')
  await waitFor(() => anchor.dataset.resolved === 'false')
  expect(anchor.hasAttribute('data-unresolved')).toBe(true)
  await click(anchor)
  await waitFor(() => anchor.dataset.resolved === 'true')
  expect(calls.created).toEqual([['Ideas', 'Notes/Source.md']])
  expect(calls.opened).toEqual(['new'])
  expect(anchor.hasAttribute('data-unresolved')).toBe(false)
})
