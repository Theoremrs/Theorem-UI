import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { PublicSite } from './public-site'
import { PublishPane, publicationPlanFingerprint } from './publish-pane'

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
    await waitFor(() => container.textContent.includes('Secret⟨U+202E⟩Page 2'))
    const secondConfirm = button('Publish 1 page')!
    expect(secondConfirm.getAttribute('aria-disabled')).toBe('true')
    await click(secondConfirm)
    expect(calls).toHaveLength(0)

    // Pin publicationPlanFingerprint directly so changing plan contents changes it.
    const fp1 = publicationPlanFingerprint({
      planId: 'p-1',
      added: [{ path: 'A.md', title: 'A' }],
      changed: [],
      removed: [],
    })
    const fp2 = publicationPlanFingerprint({
      planId: 'p-2',
      added: [{ path: 'B.md', title: 'B' }],
      changed: [],
      removed: [],
    })
    expect(fp1).not.toBe(fp2)
  } finally {
    restore()
  }
})

test('PublishPane discards an in-flight review if edited, preserves edits made during Save, and refreshes clean settings before planning', async () => {
  let serverSite = {
    title: 'Notes',
    slug: 'notes',
    home: 'Home.md',
    entries: ['Docs/'],
    navigation: 'folders' as const,
    search: true,
    graph: true,
  }
  let releasePlan: (() => void) | undefined
  let releasePut: (() => void) | undefined
  let planCalls = 0
  let getCalls = 0
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c' }),
    'GET /api/publish/v1/site': () => {
      getCalls += 1
      return serverSite
    },
    'PUT /api/publish/v1/site': async (_p, request) => {
      const saved = (await request.json()) as typeof serverSite
      await new Promise<void>((resolve) => {
        releasePut = resolve
      })
      serverSite = saved
      return saved
    },
    'POST /api/publish/v1/site/plans': async () => {
      planCalls += 1
      if (planCalls === 1) {
        await new Promise<void>((resolve) => {
          releasePlan = resolve
        })
      }
      return {
        plan_id: `plan-${planCalls}`,
        added: [{ path: 'Docs/New.md', title: `Plan ${planCalls}` }],
        changed: [],
        removed: [],
      }
    },
  })
  const setInput = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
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
    const titleInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Site title"]',
    )!
    await waitFor(() => titleInput.value === 'Notes')

    // 1. When nothing was edited locally, review refreshes site settings from the server
    //    before planning so the screen shows what the plan holds.
    serverSite = { ...serverSite, title: 'Updated in another tab' }
    const reviewClick = click(button('Publish')!)
    await waitFor(() => releasePlan !== undefined)
    expect(getCalls).toBe(2)
    expect(titleInput.value).toBe('Updated in another tab')
    // Fields stay enabled while preparing the review.
    expect(titleInput.disabled).toBe(false)

    // 2. Editing while planPublication() is in flight throws that review away and
    //    tells the person to press Publish again.
    await setInput(titleInput, 'Edited mid-review')
    await act(async () => {
      releasePlan!()
    })
    await reviewClick
    expect(
      Boolean(container.querySelector('[aria-label="Publication plan"]')),
    ).toBe(false)
    expect(button('Publish 1 page')).toBeUndefined()
    expect(container.textContent).toContain(
      'Settings changed while preparing this review. Press Publish again to review the latest settings.',
    )

    // 3. Editing while Save (putSite) is in flight must not overwrite the newer edit
    //    or mark it as saved.
    const saveClick = click(button('Save')!)
    await waitFor(() => releasePut !== undefined)
    await setInput(titleInput, 'Newer unsaved title')
    await act(async () => {
      releasePut!()
    })
    await saveClick
    expect(titleInput.value).toBe('Newer unsaved title')
    expect((button('Save') as HTMLButtonElement).disabled).toBe(false)
  } finally {
    restore()
  }
})

test('PublishPane links what was actually published when edited mid-publish, keeps draft unsaved, and clears link on later edit', async () => {
  let releasePublish: (() => void) | undefined
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c' }),
    'GET /api/publish/v1/site': () => ({
      title: 'Docs',
      slug: 'docs',
      home: 'Home.md',
      entries: ['Docs/'],
      navigation: 'folders',
      search: true,
      graph: true,
    }),
    'POST /api/publish/v1/site/plans': () => ({
      plan_id: 'plan-1',
      added: [{ path: 'Docs/New.md', title: 'New' }],
      changed: [],
      removed: [],
    }),
    'POST /api/publish/v1/site/publications': async () => {
      await new Promise<void>((resolve) => {
        releasePublish = resolve
      })
      return {}
    },
  })
  const setInput = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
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
    const titleInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Site title"]',
    )!
    const slugInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Site slug"]',
    )!
    await waitFor(() => slugInput.value === 'docs')

    await click(button('Publish')!)
    await waitFor(
      () => button('Publish 1 page')?.getAttribute('aria-disabled') !== 'true',
    )
    const publishClick = click(button('Publish 1 page')!)
    await waitFor(() => releasePublish !== undefined)

    // Edit while publishPlan is in flight: edit stays in the form and stays unsaved.
    await setInput(slugInput, 'unsaved-draft')
    await setInput(titleInput, 'Unsaved Draft')

    await act(async () => {
      releasePublish!()
    })
    await publishClick

    // Published link names what was actually published (docs / Docs), not the draft.
    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBe('/site/docs')
    expect(link?.textContent).toBe('Docs')
    expect(slugInput.value).toBe('unsaved-draft')
    expect(titleInput.value).toBe('Unsaved Draft')
    expect((button('Save') as HTMLButtonElement).disabled).toBe(false)

    // Editing afterwards clears the published link.
    await setInput(titleInput, 'Unsaved Draft 2')
    expect(container.querySelector('a')).toBeNull()
  } finally {
    restore()
  }
})

test('PublishPane blocks Save/Publish before first load, merges pre-load typing, retries failed load, and prevents stale reload from clobbering a newer Save', async () => {
  let failLoad = true
  let releaseLoad: (() => void) | undefined
  let getCount = 0
  let putCount = 0
  let planCount = 0
  let serverSite = {
    title: 'Server Title',
    slug: 'server-slug',
    home: 'Home.md',
    entries: ['Docs/'],
    navigation: 'folders' as const,
    search: true,
    graph: true,
  }
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c' }),
    'GET /api/publish/v1/site': async () => {
      getCount += 1
      if (getCount === 1 && failLoad) {
        return new Response('temporary outage', { status: 503 })
      }
      if (getCount === 2 || getCount === 3) {
        await new Promise<void>((resolve) => {
          releaseLoad = resolve
        })
      }
      return serverSite
    },
    'PUT /api/publish/v1/site': async (_p, request) => {
      putCount += 1
      const saved = (await request.json()) as typeof serverSite
      serverSite = saved
      return saved
    },
    'POST /api/publish/v1/site/plans': () => {
      planCount += 1
      return { plan_id: 'p1', added: [], changed: [], removed: [] }
    },
  })
  const setInput = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const treeV1 = async () => [
    { path: 'Docs', kind: 'directory' as const },
    { path: 'Home.md', kind: 'file' as const },
  ]
  const treeV2 = async () => [
    { path: 'Docs', kind: 'directory' as const },
    { path: 'Home.md', kind: 'file' as const },
    { path: 'Extra.md', kind: 'file' as const },
  ]
  function TreeHarness() {
    const [treeFn, setTreeFn] = useState(() => treeV1)
    return (
      <>
        <button type="button" onClick={() => setTreeFn(() => treeV2)}>
          Swap tree
        </button>
        <PublishPane tree={treeFn} />
      </>
    )
  }
  try {
    const { container } = await render(<TreeHarness />)
    const titleInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Site title"]',
    )!
    const slugInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Site slug"]',
    )!

    // Failed initial load shows error + Try again, and keeps Save and Publish disabled.
    await waitFor(() => button('Try again'))
    expect((button('Save') as HTMLButtonElement).disabled).toBe(true)
    expect((button('Publish') as HTMLButtonElement).disabled).toBe(true)

    // User types a title before the retry load completes.
    await setInput(titleInput, 'Typed Early')
    expect((button('Save') as HTMLButtonElement).disabled).toBe(true)
    expect((button('Publish') as HTMLButtonElement).disabled).toBe(true)
    expect(putCount).toBe(0)
    expect(planCount).toBe(0)

    // Retry load starts and resolves: typed title is merged over server's untouched fields.
    failLoad = false
    await click(button('Try again')!)
    await waitFor(() => releaseLoad !== undefined)
    expect((button('Save') as HTMLButtonElement).disabled).toBe(true)
    const finishRetry = releaseLoad!
    releaseLoad = undefined
    await act(async () => {
      finishRetry()
    })
    await waitFor(() => slugInput.value === 'server-slug')
    expect(titleInput.value).toBe('Typed Early')
    expect((button('Save') as HTMLButtonElement).disabled).toBe(false)
    expect((button('Publish') as HTMLButtonElement).disabled).toBe(false)

    // Reload caused by a changed tree prop starts with stale server snapshot while user saves newer title.
    const staleSnapshot = { ...serverSite }
    await click(button('Swap tree')!)
    await waitFor(() => releaseLoad !== undefined)
    const finishReload = releaseLoad!
    releaseLoad = undefined

    // User saves 'Typed Early' before the slow reload resolves.
    await click(button('Save')!)
    await waitFor(() => putCount === 1)
    expect((button('Save') as HTMLButtonElement).disabled).toBe(true)

    // Now the older reload finishes with the earlier server snapshot; it must NOT
    // replace `saved` (re-enabling dirty/false clean state) or overwrite `site`.
    serverSite = staleSnapshot
    await act(async () => {
      finishReload()
    })
    await waitFor(() => container.textContent.includes('Extra.md'))
    expect(titleInput.value).toBe('Typed Early')
    expect((button('Save') as HTMLButtonElement).disabled).toBe(true)
    // Editing back to the older snapshot must still show dirty (Save enabled),
    // proving `saved` stayed at 'Typed Early'.
    await setInput(titleInput, 'Server Title')
    expect((button('Save') as HTMLButtonElement).disabled).toBe(false)
  } finally {
    restore()
  }
})

test('PublishPane closes an open or in-flight plan on reload, drops saved fields from pendingEdits while keeping concurrent edits, and scopes Try again and error clearing to load errors', async () => {
  let serverSite = {
    title: 'V0 Title',
    slug: 'v0-slug',
    home: 'Home.md',
    entries: ['Docs/'],
    navigation: 'folders' as const,
    search: true,
    graph: true,
  }
  let releasePut: (() => void) | undefined
  let releasePlan: (() => void) | undefined
  let failGet = false
  let failPut = false
  let putCalls = 0
  let planCalls = 0
  const savedPayloads: Array<typeof serverSite> = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'c' }),
    'GET /api/publish/v1/site': () => {
      if (failGet) return new Response('load failed', { status: 503 })
      return serverSite
    },
    'PUT /api/publish/v1/site': async (_p, request) => {
      putCalls += 1
      if (failPut)
        return Response.json(
          { error: 'slug taken', message: 'slug taken' },
          { status: 409 },
        )
      const body = (await request.json()) as typeof serverSite
      savedPayloads.push(body)
      if (putCalls === 1) {
        await new Promise<void>((resolve) => {
          releasePut = resolve
        })
      }
      // Server normalizes slug by trimming/lowercasing.
      const normalized = { ...body, slug: body.slug.toLowerCase() }
      serverSite = normalized
      return normalized
    },
    'POST /api/publish/v1/site/plans': async () => {
      planCalls += 1
      if (planCalls === 2) {
        await new Promise<void>((resolve) => {
          releasePlan = resolve
        })
      }
      return {
        plan_id: `plan-${planCalls}`,
        added: [{ path: 'Docs/New.md', title: `Plan ${planCalls}` }],
        changed: [],
        removed: [],
      }
    },
  })
  const setInput = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const treeFor = (n: number) => async () => [
    { path: 'Docs', kind: 'directory' as const },
    { path: `Docs/File${n}.md`, kind: 'file' as const },
    { path: 'Home.md', kind: 'file' as const },
  ]
  function ReloadHarness() {
    const [n, setN] = useState(1)
    const [treeFn, setTreeFn] = useState(() => treeFor(1))
    return (
      <>
        <button
          type="button"
          onClick={() => {
            const next = n + 1
            setN(next)
            setTreeFn(() => treeFor(next))
          }}
        >
          Reload tree
        </button>
        <PublishPane tree={treeFn} />
      </>
    )
  }
  try {
    const { container } = await render(<ReloadHarness />)
    const titleInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Site title"]',
    )!
    const slugInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Site slug"]',
    )!
    await waitFor(() => slugInput.value === 'v0-slug')

    // 1. REQ-2a: Reload while a plan is open closes the plan and shows the notice.
    await click(button('Publish')!)
    await waitFor(() => Boolean(button('Publish 1 page')))
    await click(button('Reload tree')!)
    await waitFor(() => container.textContent.includes('File2.md'))
    expect(
      Boolean(container.querySelector('[aria-label="Publication plan"]')),
    ).toBe(false)
    expect(button('Publish 1 page')).toBeUndefined()
    expect(container.textContent).toContain(
      'Settings changed while preparing this review. Press Publish again to review the latest settings.',
    )

    // 2. REQ-2b: Reload completing while review() is in flight prevents the stale
    //    plan from opening.
    const reviewClick = click(button('Publish')!)
    await waitFor(() => releasePlan !== undefined)
    await click(button('Reload tree')!)
    await waitFor(() => container.textContent.includes('File3.md'))
    await act(async () => {
      releasePlan!()
    })
    await reviewClick
    expect(
      Boolean(container.querySelector('[aria-label="Publication plan"]')),
    ).toBe(false)
    expect(container.textContent).toContain(
      'Settings changed while preparing this review. Press Publish again to review the latest settings.',
    )

    // 3. REQ-3: Edit slug to 'V1-SLUG', start Save, concurrently edit title to 'V2'.
    //    After Save completes, slug reflects server normalization ('v1-slug') and
    //    is dropped from pendingEdits while title stays 'V2'. On a later reload
    //    where server slug changed to 'remote-slug', reload brings 'remote-slug'
    //    while keeping unsaved title 'V2'.
    await setInput(slugInput, 'V1-SLUG')
    const saveClick = click(button('Save')!)
    await waitFor(() => releasePut !== undefined)
    await setInput(titleInput, 'V2')
    await act(async () => {
      releasePut!()
    })
    await saveClick
    expect(slugInput.value).toBe('v1-slug')
    expect(titleInput.value).toBe('V2')

    serverSite = { ...serverSite, slug: 'remote-slug' }
    await click(button('Reload tree')!)
    await waitFor(() => container.textContent.includes('File4.md'))
    expect(slugInput.value).toBe('remote-slug')
    expect(titleInput.value).toBe('V2')

    // 4. Optional 1 & 2: A failed reload shows Try again; a subsequent Save error
    //    clears loadFailed so Try again is NOT shown for the Save error, and a
    //    later successful reload does NOT clear that Save error.
    failGet = true
    await click(button('Reload tree')!)
    await waitFor(() => Boolean(button('Try again')))
    failGet = false
    failPut = true
    await click(button('Save')!)
    await waitFor(() => container.textContent.includes('slug taken'))
    expect(button('Try again')).toBeUndefined()

    await click(button('Reload tree')!)
    await waitFor(() => container.textContent.includes('File6.md'))
    expect(container.textContent).toContain('slug taken')
    expect(savedPayloads.length).toBe(1)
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
