import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { PublicSite } from './public-site'
import { PublishPane } from './publish-pane'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(cleanup)

const click = (element: Element) => act(() => (element as HTMLElement).click())
const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find(
    (b) =>
      b.textContent.startsWith(label) || b.getAttribute('aria-label') === label,
  )

test('a public page runs no scripts, still renders, and opens links in the top window', async () => {
  const restore = installFakeTheorem({
    'GET /api/publish/v1/public/sites/:slug/:path': () =>
      sitePage(
        'Home',
        '<p id="p">Hello</p><script>window.ran = true</script><img src="x" onerror="window.ran = true">',
        [],
      ),
  })
  try {
    const { container } = await render(
      <PublicSite slug="notes" path="Home" onOpen={() => {}} />,
    )
    const frame = await waitFor(() =>
      container.querySelector<HTMLIFrameElement>('article iframe'),
    )
    const doc = await waitFor(
      () => frame.contentDocument?.querySelector('#p') && frame.contentDocument,
    )
    expect(doc.querySelector('#p')!.textContent).toBe('Hello')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
    expect(frame.getAttribute('sandbox')).toContain('allow-same-origin')
    expect(doc.querySelector('base')!.getAttribute('target')).toBe('_top')
    expect((frame.contentWindow as unknown as { ran?: boolean }).ran).toBe(
      undefined,
    )
  } finally {
    restore()
  }
})

test('Publish shows added, changed and removed pages first, and publishes exactly that plan', async () => {
  const calls: string[] = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c' }),
    'GET /api/publish/v1/site': () => ({
      title: 'Notes',
      slug: 'notes',
      home: 'Home.md',
      entries: ['Docs/'],
      navigation: 'folders',
      search: true,
      graph: true,
    }),
    'POST /api/publish/v1/site/plans': () => {
      calls.push('plan')
      return {
        plan_id: 'plan-1',
        added: [{ path: 'Docs/New.md', title: 'New' }],
        changed: [{ path: 'Docs/Old.md', title: 'Old' }],
        removed: ['Docs/Gone.md'],
      }
    },
    'POST /api/publish/v1/site/publications': async (_p, request) => {
      calls.push(`publish ${JSON.stringify(await request.json())}`)
      return {}
    },
  })
  try {
    const { container } = await render(
      <PublishPane
        tree={async () => [
          { path: 'Docs', kind: 'directory' },
          { path: 'Docs/New.md', kind: 'file' },
          { path: 'Home.md', kind: 'file' },
        ]}
      />,
    )
    await waitFor(
      () =>
        (
          container.querySelector(
            'input[aria-label="Site slug"]',
          ) as HTMLInputElement
        ).value === 'notes',
    )
    await click(button('Publish')!)
    const plan = await waitFor(() =>
      container.querySelector('[aria-label="Publication plan"]'),
    )
    expect(plan.textContent).toContain('Added (1)')
    expect(plan.textContent).toContain('New')
    expect(plan.textContent).toContain('Changed (1)')
    expect(plan.textContent).toContain('Removed (1)')
    // Nothing is published until the plan settles and is confirmed.
    expect(calls).toEqual(['plan'])
    const confirmBtn = button('Publish 3 pages')!
    expect(confirmBtn.getAttribute('aria-disabled')).toBe('true')
    await click(confirmBtn)
    expect(calls).toEqual(['plan'])
    await waitFor(
      () => button('Publish 3 pages')?.getAttribute('aria-disabled') !== 'true',
    )
    await click(button('Publish 3 pages')!)
    await waitFor(() => calls.length === 2)
    expect(calls[1]).toBe('publish {"plan_id":"plan-1"}')
  } finally {
    restore()
  }
})

test('PublishPane spells out and wraps page titles and paths, and restarts the wait when the plan changes', async () => {
  let planCount = 0
  const calls: string[] = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c' }),
    'GET /api/publish/v1/site': () => ({
      title: 'Notes',
      slug: 'notes',
      home: 'Home.md',
      entries: ['Docs/'],
      navigation: 'folders',
      search: true,
      graph: true,
    }),
    'POST /api/publish/v1/site/plans': () => {
      planCount += 1
      return {
        plan_id: `plan-${planCount}`,
        added: [
          {
            path: `Docs/Note${planCount}.md`,
            title: `Secret\u202EPage ${planCount}`,
          },
        ],
        changed: [],
        removed: [],
      }
    },
    'POST /api/publish/v1/site/publications': async (_p, request) => {
      calls.push(`publish ${JSON.stringify(await request.json())}`)
      return {}
    },
  })
  try {
    const { container } = await render(
      <PublishPane
        tree={async () => [
          { path: 'Docs', kind: 'directory' },
          { path: 'Docs/Tricky\u200B.md', kind: 'file' },
          { path: 'Home.md', kind: 'file' },
        ]}
      />,
    )
    await waitFor(() => container.textContent.includes('Tricky⟨U+200B⟩.md'))
    const treeSpan = [
      ...container.querySelectorAll(
        'ul[aria-label="Published folders and notes"] span',
      ),
    ].find((s) => s.textContent.includes('Tricky⟨U+200B⟩.md'))!
    expect(treeSpan.className).not.toContain('truncate')
    expect(treeSpan.className).toContain('break-words')

    await click(button('Publish')!)
    const plan = await waitFor(() =>
      container.querySelector('[aria-label="Publication plan"]'),
    )
    const item = plan.querySelector('li')!
    expect(item.textContent).toBe('Secret⟨U+202E⟩Page 1')
    expect(item.className).not.toContain('truncate')
    expect(item.className).toContain('break-words')

    // Settle first plan, then cancel and build a new plan: wait restarts.
    await waitFor(
      () => button('Publish 1 page')?.getAttribute('aria-disabled') !== 'true',
    )
    await click(button('Cancel')!)
    await waitFor(() => button('Publish'))
    await click(button('Publish')!)
    await waitFor(
      () =>
        plan.textContent ||
        container.textContent.includes('Secret⟨U+202E⟩Page 2'),
    )
    const secondConfirm = button('Publish 1 page')!
    expect(secondConfirm.getAttribute('aria-disabled')).toBe('true')
    await click(secondConfirm)
    expect(calls).toHaveLength(0)
  } finally {
    restore()
  }
})

const pages: Record<string, unknown> = {
  '': { path: 'Home' },
  Home: {},
  Guide: {},
}
const site = { title: 'My site', search: true, graph: true }
const navigation = [
  { title: 'Home', path: 'Home' },
  { title: 'Guide', path: 'Guide' },
]
const sitePage = (title: string, html: string, links: unknown[]) => ({
  title,
  html,
  markdown: html.replace(/<[^>]+>/g, ''),
  links,
  navigation,
  site,
})

test('a published site follows a link between pages, reads an unpublished link as text, searches and draws its graph through Theorem', async () => {
  void pages
  const opened: string[] = []
  const searched: string[] = []
  const restore = installFakeTheorem({
    'GET /api/publish/v1/public/site-search/:slug': (p, request) => {
      const q = new URL(request.url).searchParams.get('q') ?? ''
      searched.push(`${String(p.slug)}:${q}`)
      return {
        results:
          q === 'zebra'
            ? [
                {
                  path: 'Guide',
                  title: 'Guide',
                  snippet: 'zebra care',
                  score: 1,
                },
              ]
            : [],
      }
    },
    'GET /api/publish/v1/public/site-graph/:slug': () => ({
      nodes: [
        { path: 'Home', title: 'Home' },
        { path: 'Guide', title: 'Guide' },
      ],
      links: [{ from: 'Home', to: 'Guide' }],
    }),
    'GET /api/publish/v1/public/sites/:slug/:path': (p) =>
      p.path === 'Guide'
        ? sitePage('Guide', '<p>Walkthrough of zebra care</p>', [])
        : sitePage(
            'Home',
            '<p><a href="Guide">Guide</a> and <a href="Secret">Secret</a></p>',
            [
              { href: 'Guide', published: true },
              { href: 'Secret', published: false },
            ],
          ),
  })
  try {
    const { container } = await render(
      <PublicSite slug="notes" path="Home" onOpen={(a) => opened.push(a)} />,
    )
    const article = await waitFor(() => container.querySelector('article'))
    const frame = article.querySelector('iframe')!
    const body = await waitFor(
      () => frame.contentDocument?.querySelector('a') && frame.contentDocument,
    )
    const links = [...body.querySelectorAll('a')]
    expect(links.map((a) => a.textContent)).toEqual(['Guide'])
    expect(body.body.textContent).toContain('Secret')
    await click(links[0]!)
    expect(opened).toEqual(['/site/notes/Guide'])

    const search = container.querySelector<HTMLInputElement>(
      'input[aria-label="Search"]',
    )!
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      set.call(search, 'zebra')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const results = await waitFor(() => {
      const list = container.querySelector('[aria-label="Results"]')
      return list && list.children.length ? list : undefined
    })
    expect(results.textContent).toContain('Guide')
    expect(searched).toContain('notes:zebra')

    await click(button('Graph')!)
    await waitFor(() => container.querySelector('[aria-label="Graph"]'))
  } finally {
    restore()
  }
})
