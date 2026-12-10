import { afterEach, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import type { ThreadMessageLike } from '@assistant-ui/react'
import type { Theorem } from '@/lib/theorem/client'
import { extractMetadata } from '@/server/link-preview'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from './theorem-parts'
import { cleanup, render, waitFor } from '../../../test/blocks/render'

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false } },
})

function Harness({
  messages,
  client = queryClient,
}: {
  messages: ThreadMessageLike[]
  client?: QueryClient
}) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
    adapters: {
      threadList: {
        threadId: 'story-citations',
        threads: [
          {
            status: 'regular',
            id: 'story-citations',
            remoteId: 'thread_citations',
          },
        ],
      },
    },
  })
  return (
    <QueryClientProvider client={client}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TheoremPartRenderers />
        <Thread autoFocus={false} />
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}

afterEach(cleanup)

/** Links in the conversation; the composer's editor keeps a link preview of its own. */
const links = (container: HTMLElement) =>
  container.querySelectorAll('[data-role] a')

/** Open the quiet collection-level Sources inspector and locate the matching source entry. */
async function openEvidence(card: Element): Promise<HTMLElement> {
  const sourceKey = card.getAttribute('data-source-key')
  const selector = sourceKey
    ? `[data-slot="source-entry"][data-source-key="${CSS.escape(sourceKey)}"]`
    : '[data-slot="source-entry"]'
  const existing = document.querySelector<HTMLElement>(selector)
  if (existing) return existing
  const root =
    card.closest('[data-slot="citation-sources"]') ??
    card.ownerDocument.querySelector('[data-slot="citation-sources"]') ??
    card
  const trigger = root.querySelector<HTMLButtonElement>(
    '[data-slot="evidence-trigger"]',
  )!
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  return waitFor(() => document.querySelector<HTMLElement>(selector))
}

function storedCitation(
  url?: string,
  sourceKind: string | undefined = 'document',
  excerpt = 'A retrieved comparison excerpt.',
) {
  return {
    schema: 'theorem.chat.message.v1',
    messageId: 'search-answer',
    tenantId: 'tenant',
    threadId: 'thread',
    originBranchId: 'branch',
    role: 'assistant',
    createdAtMs: 1,
    parts: [
      {
        partId: 'answer',
        type: 'text',
        payload: { text: 'Here is what I found.' },
      },
      {
        partId: 'source-1',
        type: 'citation',
        payload: {
          sourceId: 'hit-1',
          sourceKind,
          label: 'Browser comparison',
          provenance: { url, excerpt },
        },
      },
    ],
  } satisfies Theorem.Message
}

for (const sourceKind of ['web_search', 'web_read']) {
  test(`a ${sourceKind} source draws as a full LinkPreview Card, never a chip (S-01)`, async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    })
    client.setQueryData(
      ['theorem', 'link-preview', 'https://example.com/browsers'],
      {
        href: 'https://example.com/browsers',
        title: 'Browser comparison',
        siteName: 'Example',
      },
    )
    const stored = storedCitation('https://example.com/browsers', sourceKind)
    const { container } = await render(
      <Harness messages={toAssistantMessages([stored])} client={client} />,
    )
    const preview = await waitFor(() =>
      container.querySelector('[data-slot="link-preview"]'),
    )
    expect(preview.getAttribute('data-layout')).toBe('card')
    expect(preview.textContent).toContain('Browser comparison')
  })
}

for (const url of ['javascript:alert(1)', undefined]) {
  test(`a source with an unsafe or missing URL stays listed without a link: ${url}`, async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    })
    const { container } = await render(
      <Harness
        messages={toAssistantMessages([storedCitation(url)])}
        client={client}
      />,
    )
    const item = await waitFor(() =>
      container.querySelector('[data-slot="source-item"]'),
    )
    expect(item.textContent).toContain('Browser comparison')
    expect(links(container).length).toBe(0)
    const entry = await openEvidence(item)
    expect(entry.textContent).toContain('Browser comparison')
    expect(entry.querySelectorAll('a[href]')).toHaveLength(0)
  })
}

test('AC-01 / AC-08 / M-05: full LinkPreview Card renders approved same-origin media, blocks arbitrary publisher media, and falls back honestly on image error', async () => {
  const page = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  const approvedUrl = 'https://example.com/approved-card'
  client.setQueryData(['theorem', 'link-preview', approvedUrl], {
    href: approvedUrl,
    title: 'Open Canvas — LangChain',
    description: 'Build collaborative documents and code with AI.',
    siteName: 'Open Canvas',
    // Raw publisher URLs remain present for metadata compatibility, while
    // approved delivery flows strictly through `media` tokenized routes.
    image: 'https://publisher.example.com/raw-hero.png',
    favicon: 'https://publisher.example.com/raw-icon.ico',
    media: {
      image: {
        url: '/api/link-preview/v1/media?token=approvedCardToken123',
        kind: 'card',
        status: 'ready',
        width: 768,
        height: 432,
      },
      favicon: {
        url: '/api/link-preview/v1/media?token=approvedIconToken123',
        kind: 'favicon',
        status: 'ready',
        width: 32,
        height: 32,
      },
    },
  })

  try {
    page.setURL('http://localhost:3000/')
    const stored = storedCitation(approvedUrl, 'web_search')
    const { container } = await render(
      <Harness messages={toAssistantMessages([stored])} client={client} />,
    )
    const preview = await waitFor(() =>
      container.querySelector('[data-slot="link-preview"]'),
    )
    expect(preview.getAttribute('data-layout')).toBe('card')
    const hero = preview.querySelector<HTMLImageElement>(
      '[data-slot="link-preview-image"] img',
    )
    const icon = preview.querySelector<HTMLImageElement>(
      '[data-slot="link-preview-favicon"]',
    )
    expect(hero?.getAttribute('src')).toBe(
      '/api/link-preview/v1/media?token=approvedCardToken123',
    )
    expect(icon?.getAttribute('src')).toBe(
      '/api/link-preview/v1/media?token=approvedIconToken123',
    )
    // Typography consumes explicit Theorem recipes (T-01/T-02).
    expect(
      preview
        .querySelector('[data-slot="link-preview-title"]')
        ?.getAttribute('data-appearance-recipe'),
    ).toBe('source.title')
    expect(
      preview
        .querySelector('[data-slot="link-preview-description"]')
        ?.getAttribute('data-appearance-recipe'),
    ).toBe('source.description')
    expect(
      preview
        .querySelector('[data-slot="link-preview-site"]')
        ?.getAttribute('data-appearance-recipe'),
    ).toBe('source.site')

    // S-02 honest failure fallback: if the approved image fails to load,
    // collapse the broken image cleanly to the text-only card.
    await act(async () => {
      hero!.dispatchEvent(new Event('error'))
    })
    expect(preview.querySelector('[data-slot="link-preview-image"]')).toBeNull()
    expect(preview.getAttribute('data-media-state')).toBe('failed')
  } finally {
    page.setURL('about:blank')
  }
})

for (const media of [
  {
    kind: 'absolute',
    image: 'https://images.example.com/tracker.png',
    favicon: 'http://icons.example.com/tracker.ico',
  },
  {
    kind: 'protocol-relative',
    image: '//images.example.com/tracker.png',
    favicon: '//icons.example.com/tracker.ico',
  },
  {
    kind: 'relative',
    image: '/tracker.png',
    favicon: './tracker.ico',
  },
  {
    kind: 'unvalidated-media-url-param',
    image: '/api/link-preview/v1/media?url=https://evil.example/x.png',
    favicon: 'data:image/png;base64,iVBORw0KGgo=',
  },
]) {
  test(`M-01 negative control: ${media.kind} preview media cannot create automatic browser requests`, async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    })
    client.setQueryData(
      ['theorem', 'link-preview', 'https://example.com/source'],
      {
        href: 'https://example.com/source',
        title: 'Browser comparison — Example',
        description: 'The page’s own description.',
        siteName: 'Example',
        image: media.image,
        favicon: media.favicon,
        // Even if untrusted strings were injected into `media`, LinkPreview
        // refuses them via approvedPreviewMediaSrc.
        media: {
          image: { url: media.image, kind: 'card', status: 'ready' },
          favicon: { url: media.favicon, kind: 'favicon', status: 'ready' },
        },
      },
    )
    const { container } = await render(
      <Harness
        messages={toAssistantMessages([
          storedCitation('https://example.com/source', 'document'),
        ])}
        client={client}
      />,
    )
    const preview = await waitFor(() =>
      container.querySelector('[data-slot="link-preview"]'),
    )
    expect(preview.querySelectorAll('img')).toHaveLength(0)
    expect(preview.textContent).toContain('Browser comparison — Example')
    expect(preview.textContent).toContain('The page’s own description.')
    expect(
      preview.querySelector('[data-slot="link-preview-site-initial"]')
        ?.textContent,
    ).toBe('E')
    expect(preview.querySelector('a')?.getAttribute('href')).toBe(
      'https://example.com/source',
    )
  })
}

test('S-05 / AC-05: default card separates link navigation from Evidence inspection with no nested buttons or repeated action stack', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  const firstUrl = 'https://example.com/source-one'
  const secondUrl = 'https://example.com/source-two'
  client.setQueryData(['theorem', 'link-preview', firstUrl], {
    href: firstUrl,
    title: 'First source title',
    description: 'First description.',
    siteName: 'First',
  })
  client.setQueryData(['theorem', 'link-preview', secondUrl], {
    href: secondUrl,
    title: 'Second source title',
    description: 'Second description.',
    siteName: 'Second',
  })
  const stored = storedMessage(
    {
      partId: 'p1',
      type: 'citation',
      payload: {
        sourceId: 'src-1',
        sourceKind: 'document',
        label: 'First source',
        provenance: { url: firstUrl, excerpt: 'Passage belonging to first.' },
      },
    },
    {
      partId: 'p2',
      type: 'citation',
      payload: {
        sourceId: 'src-2',
        sourceKind: 'document',
        label: 'Second source',
        provenance: { url: secondUrl, excerpt: 'Passage belonging to second.' },
      },
    },
  )
  const { container } = await render(
    <Harness messages={toAssistantMessages([stored])} client={client} />,
  )
  const items = await waitFor(() => {
    const found = container.querySelectorAll('[data-slot="source-item"]')
    return found.length === 2 ? found : null
  })

  // S-01 / S-05 / Anti-chrome invariant: Pure LinkPreview cards carry ZERO bottom
  // subsection, ZERO buttons inside cards, and ZERO resting meta-plumbing labels.
  expect(container.querySelector('[data-slot="source-actions"]')).toBeNull()
  expect(container.querySelector('[data-slot="link-preview-footer"]')).toBeNull()
  expect(container.querySelector('[data-slot="evidence-badge"]')).toBeNull()
  expect(
    container.querySelectorAll('[data-slot="link-preview"] button'),
  ).toHaveLength(0)
  const restingText = container.textContent
  expect(restingText).not.toContain('Search snippet')
  expect(restingText).not.toContain('Retained ·')
  expect(restingText).not.toContain('Showing ')

  // S-05: Primary link is inside link-preview-body; quiet Sources disclosure sits
  // outside the card list with WCAG 2.5.3 Label-in-Name compliance.
  const secondCard = items[1]!
  const body = secondCard.querySelector('[data-slot="link-preview-body"]')!
  const anchor = body.querySelector('a')!
  const evidenceButton = container.querySelector<HTMLButtonElement>(
    '[data-slot="evidence-trigger"]',
  )!
  expect(anchor.getAttribute('href')).toBe(secondUrl)
  expect(anchor.contains(evidenceButton)).toBe(false)
  expect(secondCard.contains(evidenceButton)).toBe(false)
  expect(evidenceButton.textContent).toBe('2 sources')
  expect(
    evidenceButton
      .getAttribute('aria-label')
      ?.startsWith(evidenceButton.textContent),
  ).toBe(true)

  // Opening the quiet Sources disclosure exposes each source's exact passage separately.
  await act(async () => evidenceButton.focus())
  const entry = await openEvidence(secondCard)
  expect(entry.getAttribute('data-source-id')).toBe('src-2')
  expect(entry.textContent).toContain('Passage belonging to second.')
  expect(entry.textContent).not.toContain('Passage belonging to first.')
  expect(entry.textContent).toContain('Copy passage')
  expect(entry.textContent).toContain('Add to context')

  // Escape closes the inspector and returns focus to the invoking trigger.
  await act(async () => {
    entry.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await waitFor(() => !document.querySelector('[data-slot="source-entry"]'))
  await waitFor(() => document.activeElement === evidenceButton)
})

test('AC-02 / AC-03 / AC-07 / P-02: pane-aware columns, initial 2-row cap, truthful View all, pinned focused source across resize, and zero eager hidden fetches', async () => {
  const fetchedUrls: string[] = []
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
  ) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/api/link-preview/v1/')) {
      fetchedUrls.push(url)
      const target = new URL(url, 'http://localhost:3000').searchParams.get('url')!
      return Response.json({ href: target, title: `Loaded ${target}` })
    }
    return Response.json({})
  }) as typeof fetch)

  // Intercept ResizeObserver so we can drive the source collection's exact
  // pane width deterministically without colliding with Thread's observers.
  const observers = new Set<{
    target: Element
    callback: ResizeObserverCallback
    instance: ResizeObserver
  }>()
  const triggerResize = (target: Element, width: number) => {
    for (const entry of observers) {
      if (entry.target !== target) continue
      entry.callback(
        [
          {
            target,
            contentRect: { width, height: 400 } as DOMRectReadOnly,
          } as ResizeObserverEntry,
        ],
        entry.instance,
      )
    }
  }
  const originalRO = globalThis.ResizeObserver
  class ControlledResizeObserver {
    private callback: ResizeObserverCallback
    private entries = new Set<{
      target: Element
      callback: ResizeObserverCallback
      instance: ResizeObserver
    }>()
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback
    }
    observe(target: Element) {
      const record = {
        target,
        callback: this.callback,
        instance: this as unknown as ResizeObserver,
      }
      this.entries.add(record)
      observers.add(record)
    }
    unobserve(target: Element) {
      for (const record of this.entries) {
        if (record.target === target) {
          this.entries.delete(record)
          observers.delete(record)
        }
      }
    }
    disconnect() {
      for (const record of this.entries) observers.delete(record)
      this.entries.clear()
    }
  }
  globalThis.ResizeObserver = ControlledResizeObserver

  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  const thirtyParts = Array.from({ length: 30 }, (_, index) => ({
    partId: `p-${index}`,
    type: 'citation',
    payload: {
      sourceId: `src-${index}`,
      sourceKind: 'web_search',
      label: `Source ${index + 1}`,
      provenance: {
        url: `https://example.com/item/${index}`,
        excerpt: `Excerpt for source ${index + 1}.`,
      },
    },
  }))
  const stored = storedMessage(...thirtyParts)

  try {
    const { container } = await render(
      <Harness messages={toAssistantMessages([stored])} client={client} />,
    )
    const region = await waitFor(() =>
      container.querySelector('[data-slot="citation-sources"]'),
    )

    // Reading-column pane (608px) -> 3 compact columns, initial 2 rows = 6 visible cards.
    await act(async () => triggerResize(region, 608))
    await waitFor(() => region.getAttribute('data-columns') === '3')
    expect(container.querySelectorAll('[data-slot="source-item"]')).toHaveLength(
      6,
    )
    expect(
      container.querySelector('[data-slot="sources-count"]')?.textContent,
    ).toBe('6 of 30 sources')
    expect(
      container.querySelector('[data-slot="sources-view-all"]')?.textContent,
    ).toBe('Show all')

    // P-02: Only visible (6) + at most 1 lookahead row (3) = 9 URLs fetched, NEVER 30!
    await waitFor(() => fetchedUrls.length >= 6)
    expect(fetchedUrls.length).toBeLessThanOrEqual(9)
    expect(fetchedUrls.some((url) => url.includes('item%2F29'))).toBe(false)

    // AC-07: Focus the 6th card's link (`src-5`), then narrow pane to 320px (1 column, cap 2).
    // The focused card stays pinned in owner order instead of disappearing!
    const sixthCard = container.querySelector('[data-source-id="src-5"]')!
    const sixthLink = sixthCard.querySelector<HTMLAnchorElement>(
      '[data-slot="link-preview-title"]',
    )!
    await act(async () => sixthLink.focus())
    await act(async () => triggerResize(region, 320))
    await waitFor(() => region.getAttribute('data-columns') === '1')
    expect(
      [...container.querySelectorAll('[data-slot="source-item"]')].map((el) =>
        el.getAttribute('data-source-id'),
      ),
    ).toEqual(['src-0', 'src-1', 'src-5'])
    expect(document.activeElement).toBe(sixthLink)

    // Split pane (420px) -> 2 columns; expand with Show all -> bounded first page (12), not all 30!
    await act(async () => triggerResize(region, 420))
    await waitFor(() => region.getAttribute('data-columns') === '2')
    const viewAll = container.querySelector<HTMLButtonElement>(
      '[data-slot="sources-view-all"]',
    )!
    await act(async () => {
      viewAll.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.querySelectorAll('[data-slot="source-item"]')).toHaveLength(
      12,
    )
    expect(
      container.querySelector('[data-slot="sources-show-more"]')?.textContent,
    ).toContain('Show more (18)')
    expect(fetchedUrls.some((url) => url.includes('item%2F29'))).toBe(false)
  } finally {
    globalThis.ResizeObserver = originalRO
    fetchSpy.mockRestore()
  }
})

test('GFM renders supplied Markdown URLs but does not guess URLs for plain source labels', async () => {
  const { container } = await render(
    <Harness
      messages={[
        {
          id: 'markdown',
          role: 'assistant',
          content: [
            {
              type: 'text',
              text: '[PCMag] and [Mozilla](https://www.mozilla.org/)',
            },
          ],
        },
      ]}
    />,
  )
  const link = await waitFor(() =>
    container.querySelector('a[href="https://www.mozilla.org/"]'),
  )
  expect(link.textContent).toBe('Mozilla')
  expect(container.textContent).toContain('[PCMag]')
  expect(links(container)).toHaveLength(1)
})

test('two citations of one source draw one card; the passage stays inspectable', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/browsers'],
    null,
  )
  const stored = storedCitation('https://example.com/browsers', 'document')
  stored.parts.push({
    partId: 'source-2',
    type: 'citation',
    payload: {
      sourceId: 'hit-1',
      sourceKind: 'document',
      label: 'Browser comparison',
      provenance: {
        url: 'https://example.com/browsers',
        excerpt: 'A retrieved comparison excerpt.',
      },
    },
  })
  const { container } = await render(
    <Harness messages={toAssistantMessages([stored])} client={client} />,
  )
  const items = await waitFor(() =>
    container.querySelectorAll('[data-slot="source-item"]'),
  )
  expect(items).toHaveLength(1)
})

test('Add to context hands the passage to the composer as a message reference', async () => {
  const { useComposerReferences } = await import('./composer-references')
  await act(async () => useComposerReferences.setState({ references: [] }))
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/browsers'],
    null,
  )
  const stored = storedCitation('https://example.com/browsers', 'document')
  try {
    const { container } = await render(
      <Harness messages={toAssistantMessages([stored])} client={client} />,
    )
    const item = await waitFor(() =>
      container.querySelector('[data-slot="source-item"]'),
    )
    const entry = await openEvidence(item)
    const add = [...entry.querySelectorAll('button')].find((button) =>
      button.textContent.includes('Add to context'),
    )!
    await act(async () => {
      add.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const references = useComposerReferences.getState().references
    expect(references).toHaveLength(1)
    expect(JSON.parse(references[0]!.excerpt!)).toMatchObject({
      schema: 'theorem.citation-context.v1',
      citation: {
        sourceId: 'hit-1',
        url: 'https://example.com/browsers',
        passages: [{ excerpt: 'A retrieved comparison excerpt.' }],
      },
    })
    expect(references[0]?.location.resource).toEqual({
      kind: 'message',
      threadId: 'thread_citations',
      messageId: 'search-answer',
    })
  } finally {
    await act(async () => useComposerReferences.setState({ references: [] }))
  }
})

test('source IDs containing delimiters remain inspectable with normal keyboard controls', async () => {
  const stored = storedCitation(undefined, 'document')
  const citation = stored.parts[1]!
  if (citation.type === 'citation')
    citation.payload.sourceId = 'paper|revision:1'
  const { container } = await render(
    <Harness messages={toAssistantMessages([stored])} />,
  )
  const item = await waitFor(() =>
    container.querySelector('[data-slot="source-item"]'),
  )
  expect(item.getAttribute('data-source-id')).toBe('paper|revision:1')
  const entry = await openEvidence(item)
  expect(entry.getAttribute('data-source-id')).toBe('paper|revision:1')
  expect(entry.closest('[role="dialog"]')).not.toBeNull()
  expect(
    [...entry.querySelectorAll<HTMLButtonElement>('button')].every(
      (button) => button.tabIndex === 0,
    ),
  ).toBe(true)
})

test('streaming enriches one source, preserves its open Evidence inspector and focus, and reload retains its passages', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/browsers'],
    {
      href: 'https://example.com/browsers',
      title: 'Browser comparison',
      siteName: 'Example',
    },
  )
  const initial = storedCitation(undefined, 'document', '')
  const { container, rerender, unmount } = await render(
    <Harness messages={toAssistantMessages([initial])} client={client} />,
  )
  const item = await waitFor(() =>
    container.querySelector('[data-slot="source-item"]'),
  )
  const originalEntry = await openEvidence(item)
  const add = [
    ...originalEntry.querySelectorAll<HTMLButtonElement>('button'),
  ].find((button) => button.textContent.includes('Add to context'))!
  await act(async () => add.focus())

  const complete: Theorem.Message = {
    ...initial,
    parts: [
      ...initial.parts,
      {
        partId: 'source-later',
        type: 'citation',
        payload: {
          sourceId: 'hit-1',
          sourceKind: 'document',
          label: 'Browser comparison',
          provenance: {
            url: 'https://example.com/browsers',
            excerpt: 'First exact passage.',
            page: 1,
          },
        },
      },
      {
        partId: 'source-final',
        type: 'citation',
        payload: {
          sourceId: 'hit-1',
          sourceKind: 'document',
          label: 'Browser comparison',
          provenance: {
            url: 'https://example.com/browsers',
            excerpt: 'Second exact passage.',
            page: 2,
          },
        },
      },
    ],
  }
  await rerender(
    <Harness messages={toAssistantMessages([complete])} client={client} />,
  )
  expect(container.querySelectorAll('[data-slot="link-preview"]')).toHaveLength(
    1,
  )
  const enrichedEntry = document.querySelector('[data-slot="source-entry"]')!
  expect(enrichedEntry).toBe(originalEntry)
  expect(document.activeElement).toBe(add)
  expect(
    enrichedEntry.querySelectorAll('[data-slot="source-passage"]'),
  ).toHaveLength(2)
  expect(enrichedEntry.textContent).toContain('First exact passage.')
  expect(enrichedEntry.textContent).toContain('Second exact passage.')
  expect(enrichedEntry.querySelector('a')?.getAttribute('href')).toBe(
    'https://example.com/browsers',
  )

  await unmount()
  const reloaded = await render(
    <Harness
      messages={toAssistantMessages([JSON.parse(JSON.stringify(complete))])}
      client={client}
    />,
  )
  const reloadedItem = await waitFor(() =>
    reloaded.container.querySelector('[data-slot="source-item"]'),
  )
  const reloadedEntry = await openEvidence(reloadedItem)
  expect(
    reloadedEntry.querySelectorAll('[data-slot="source-passage"]'),
  ).toHaveLength(2)
})

test('every supporting passage opens in full and Escape returns to its trigger', async () => {
  const excerpt = 'Exact supporting text. '.repeat(12)
  const stored = storedCitation(undefined, 'document', excerpt)
  const { container } = await render(
    <Harness messages={toAssistantMessages([stored])} />,
  )
  const item = await waitFor(() =>
    container.querySelector('[data-slot="source-item"]'),
  )
  await openEvidence(item)
  const trigger = await waitFor(() =>
    document.querySelector<HTMLButtonElement>(
      '[data-slot="passage-quote-trigger"]',
    ),
  )
  expect(trigger.textContent).not.toBe(excerpt)
  await act(async () => {
    trigger.focus()
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const passage = await waitFor(() =>
    document.querySelector<HTMLElement>('blockquote'),
  )
  expect(passage.textContent).toBe(excerpt)
  expect(passage.tabIndex).toBe(0)
  await act(async () => {
    passage.focus()
    passage.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await waitFor(() => !document.querySelector('blockquote'))
  await waitFor(() => document.activeElement === trigger)
  expect(document.querySelector('[data-slot="source-entry"]')).not.toBeNull()
})

for (const scenario of [
  {
    name: 'two anonymous passages remain separate composer references after reload',
    citations: [
      { provenance: { excerpt: 'First anonymous passage.' } },
      { provenance: { excerpt: 'Second anonymous passage.' } },
    ],
    passages: [['First anonymous passage.'], ['Second anonymous passage.']],
  },
  {
    name: 'a reused URL retains distinct composer references after reload',
    citations: [
      {
        label: 'Original source',
        provenance: {
          url: 'https://example.com/original',
          excerpt: 'Initial evidence.',
        },
      },
      {
        sourceId: 'moving-source',
        provenance: { url: 'https://example.com/original' },
      },
      {
        sourceId: 'moving-source',
        provenance: {
          url: 'https://example.com/updated',
          excerpt: 'Updated evidence.',
        },
      },
      {
        label: 'New source at the original URL',
        provenance: {
          url: 'https://example.com/original',
          excerpt: 'Independent evidence.',
        },
      },
    ],
    passages: [
      ['Initial evidence.', 'Updated evidence.'],
      ['Independent evidence.'],
    ],
  },
  {
    name: 'ambiguous URL-only evidence remains a separate composer reference after reload',
    citations: [
      {
        sourceId: 'first-document',
        label: 'First document',
        provenance: {
          url: 'https://example.com/shared?edition=1#evidence',
          excerpt: 'First identified evidence.',
        },
      },
      {
        sourceId: 'second-document',
        label: 'Second document',
        provenance: {
          url: 'https://example.com/shared?edition=1#evidence',
          excerpt: 'Second identified evidence.',
        },
      },
      {
        label: 'Unattributed document',
        provenance: {
          url: 'https://example.com/shared?edition=1#evidence',
          excerpt: 'Unattributed evidence.',
        },
      },
      {
        label: 'Unattributed document',
        provenance: {
          url: 'https://example.com/shared?edition=1#evidence',
          excerpt: 'More unattributed evidence.',
        },
      },
      {
        sourceId: 'third-document',
        label: 'Third document',
        provenance: {
          url: 'https://example.com/shared?edition=1#evidence',
          excerpt: 'Third identified evidence.',
        },
      },
    ],
    passages: [
      ['First identified evidence.'],
      ['Second identified evidence.'],
      ['Unattributed evidence.', 'More unattributed evidence.'],
      ['Third identified evidence.'],
    ],
  },
  {
    name: 'later ambiguity keeps earlier anonymous passages out of explicit composer references after reload',
    initialCount: 2,
    citations: [
      {
        sourceId: 'first-document',
        label: 'First document',
        provenance: {
          url: 'https://example.com/shared',
          excerpt: 'First identified evidence.',
        },
      },
      {
        label: 'Unattributed document',
        provenance: {
          url: 'https://example.com/shared',
          excerpt: 'Unattributed evidence.',
        },
      },
      {
        sourceId: 'second-document',
        label: 'Second document',
        provenance: {
          url: 'https://example.com/shared',
          excerpt: 'Second identified evidence.',
        },
      },
      {
        label: 'Unattributed document',
        provenance: {
          url: 'https://example.com/shared',
          excerpt: 'More unattributed evidence.',
        },
      },
    ],
    passages: [
      ['First identified evidence.'],
      ['Unattributed evidence.', 'More unattributed evidence.'],
      ['Second identified evidence.'],
    ],
  },
]) {
  const { name, citations, passages } = scenario
  test(name, async () => {
    const { referenceKey, useComposerReferences } =
      await import('./composer-references')
    await act(async () => useComposerReferences.setState({ references: [] }))
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    })
    for (const citation of citations) {
      if ('url' in citation.provenance)
        client.setQueryData(
          ['theorem', 'link-preview', citation.provenance.url],
          null,
        )
    }
    const content = citations.map((data) => ({
      type: 'data' as const,
      name: 'theorem-citation',
      data,
    }))
    const messages: ThreadMessageLike[] = [
      { id: 'source-evidence', role: 'assistant', content },
    ]
    const initialMessages: ThreadMessageLike[] =
      'initialCount' in scenario
        ? [
            {
              ...messages[0]!,
              content: content.slice(0, scenario.initialCount),
            },
          ]
        : messages
    const referencePassages = () =>
      useComposerReferences
        .getState()
        .references.map((reference) =>
          JSON.parse(reference.excerpt!).citation.passages.map(
            (passage: { excerpt: string }) => passage.excerpt,
          ),
        )
    const addAllFromCards = async (root: HTMLElement) => {
      const viewAll = root.querySelector<HTMLButtonElement>(
        '[data-slot="sources-view-all"]',
      )
      if (viewAll) {
        await act(async () =>
          viewAll.dispatchEvent(new MouseEvent('click', { bubbles: true })),
        )
      }
      const cards = [...root.querySelectorAll('[data-slot="source-item"]')]
      expect(cards).toHaveLength(passages.length)
      for (const card of cards) {
        const entry = await openEvidence(card)
        const add = [...entry.querySelectorAll('button')].find((button) =>
          button.textContent.includes('Add to context'),
        )!
        await act(async () =>
          add.dispatchEvent(new MouseEvent('click', { bubbles: true })),
        )
        await act(async () =>
          entry.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Escape',
              bubbles: true,
              cancelable: true,
            }),
          ),
        )
        await waitFor(() => !document.querySelector('[data-slot="source-entry"]'))
      }
    }
    try {
      const { container, unmount, rerender } = await render(
        <Harness messages={initialMessages} client={client} />,
      )
      if ('initialCount' in scenario) {
        await waitFor(
          () => container.querySelectorAll('[data-slot="source-item"]').length === 1,
        )
        await rerender(<Harness messages={messages} client={client} />)
        await waitFor(
          () =>
            container.querySelectorAll('[data-slot="source-item"]').length ===
            passages.length,
        )
      }
      await addAllFromCards(container)
      const originalKeys = useComposerReferences
        .getState()
        .references.map(referenceKey)
      expect(originalKeys).toHaveLength(passages.length)
      expect(new Set(originalKeys).size).toBe(passages.length)
      expect(referencePassages()).toEqual(passages)

      await unmount()
      await act(async () => useComposerReferences.setState({ references: [] }))
      const reloaded = await render(
        <Harness
          messages={JSON.parse(JSON.stringify(messages))}
          client={client}
        />,
      )
      await addAllFromCards(reloaded.container)
      const references = useComposerReferences.getState().references
      expect(references).toHaveLength(passages.length)
      expect(references.map(referenceKey)).toEqual(originalKeys)
      expect(referencePassages()).toEqual(passages)
      await addAllFromCards(reloaded.container)
      expect(useComposerReferences.getState().references).toEqual(references)
    } finally {
      await act(async () => useComposerReferences.setState({ references: [] }))
    }
  })
}

/** The retained-capture wire PR #1138 emits, two fetches of one URL. */
const retainedSourceRef = (handle: string, version: string) => ({
  handle,
  version,
  extractionVersion: 'extractor/2',
  textBasis: 'utf8-extracted-text',
  textBytes: 4096,
  coverage: { status: 'complete' },
})

const passageBody = {
  source: retainedSourceRef('source:first', 'blake3:v1'),
  span: { startByte: 0, endByte: 30 },
  excerpt: 'Passage from the first fetch.',
}

const retainedCitation = (
  partId: string,
  handle: string,
  version: string,
  excerpt: string,
  span: { startByte: number; endByte: number },
) => ({
  partId,
  type: 'citation',
  payload: {
    sourceId: `chatsource:retained:${handle}`,
    sourceKind: 'web_read',
    label: 'Shared page, two fetches',
    provenance: {
      url: 'https://example.com/shared',
      excerpt,
      fetchedAt: '1793890000000',
      contentHash: `blake3:${handle}`,
      truncated: false,
      source: retainedSourceRef(handle, version),
      span,
    },
  },
})

function storedMessage(...parts: Record<string, unknown>[]) {
  return {
    schema: 'theorem.chat.message.v1',
    messageId: 'research-answer',
    tenantId: 'tenant',
    threadId: 'thread',
    originBranchId: 'branch',
    role: 'assistant',
    runId: 'run-research',
    createdAtMs: 1,
    parts: [
      {
        partId: 'answer',
        type: 'text',
        payload: { text: 'Here is what I found.' },
      },
      ...parts,
    ],
  } as unknown as Parameters<typeof toAssistantMessages>[0][number]
}

test('S-06 / AC-04: two captures of one URL render separate cards in owner order with distinct versions and spans', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/shared'],
    {
      href: 'https://example.com/shared',
      title: 'Shared page',
      siteName: 'Example',
    },
  )
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/snippet'],
    null,
  )
  const stored = storedMessage(
    retainedCitation(
      'cite-first',
      'source:first',
      'blake3:v1',
      'Passage from the first fetch.',
      { startByte: 0, endByte: 30 },
    ),
    retainedCitation(
      'cite-second',
      'source:second',
      'blake3:v2',
      'Passage from the second fetch.',
      { startByte: 210, endByte: 240 },
    ),
    {
      partId: 'cite-discovery',
      type: 'citation',
      payload: {
        sourceId: 'chatsource:run:call:snipped',
        sourceKind: 'web_search',
        label: 'A discovered page',
        provenance: {
          url: 'https://example.com/snippet',
          excerpt: 'Only a snippet was ever seen.',
        },
      },
    },
  )
  const { container } = await render(
    <Harness messages={toAssistantMessages([stored])} client={client} />,
  )
  const items = await waitFor(() => {
    const found = container.querySelectorAll('[data-slot="source-item"]')
    return found.length === 3 ? found : null
  })
  expect([...items].map((el) => el.getAttribute('data-source-id'))).toEqual([
    'chatsource:retained:source:first',
    'chatsource:retained:source:second',
    'chatsource:run:call:snipped',
  ])
  // Anti-chrome invariant: resting card faces never print raw hashes or plumbing taxonomy.
  expect(items[0]!.textContent).not.toContain('blake3:v1')
  expect(items[1]!.textContent).not.toContain('blake3:v2')
  expect(items[2]!.textContent).not.toContain('Search snippet')

  const firstEntry = await openEvidence(items[0]!)
  expect(firstEntry.textContent).toContain('Retained capture')
  expect(firstEntry.textContent).toContain('blake3:v1')
  expect(firstEntry.textContent).toContain('[0, 30)')
  await act(async () =>
    firstEntry.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    ),
  )
  await waitFor(() => !document.querySelector('[data-slot="source-entry"]'))

  const secondEntry = await openEvidence(items[1]!)
  expect(secondEntry.textContent).toContain('blake3:v2')
  expect(secondEntry.textContent).toContain('[210, 240)')
  await act(async () =>
    secondEntry.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    ),
  )
  await waitFor(() => !document.querySelector('[data-slot="source-entry"]'))

  const discoveryEntry = await openEvidence(items[2]!)
  expect(discoveryEntry.textContent).toContain('Search snippet')
  expect(discoveryEntry.textContent).not.toContain('blake3:')
})

test('S-05 / AC-04: retained-passage open is click-only (zero requests on render or inspector open) and surfaces authority 410 honestly', async () => {
  const calls: string[] = []
  const opens = () =>
    calls.filter((url) => new URL(url).pathname.includes('/citations/'))
  const page = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM
  const original = window.fetch
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/shared'],
    null,
  )
  const message: ThreadMessageLike = {
    id: 'assistant-saved',
    role: 'assistant',
    content: [
      {
        type: 'data',
        id: 'cite-part-1',
        name: 'theorem-citation',
        data: {
          sourceId: 'chatsource:retained:source:first',
          sourceKind: 'web_read',
          label: 'Shared page',
          provenance: {
            url: 'https://example.com/shared',
            excerpt: 'Passage from the first fetch.',
            source: retainedSourceRef('source:first', 'blake3:v1'),
            span: { startByte: 0, endByte: 30 },
          },
        },
      },
      {
        type: 'data',
        id: 'discovery-part',
        name: 'theorem-citation',
        data: {
          sourceId: 'chatsource:discovery',
          sourceKind: 'web_search',
          provenance: { excerpt: 'A discovery snippet with a durable id.' },
        },
      },
    ],
  }
  try {
    page.setURL('http://localhost:3000/')
    window.fetch = ((input: RequestInfo | URL) => {
      calls.push(String(input instanceof Request ? input.url : input))
      return Promise.resolve(
        Response.json(
          {
            type: '/problems/cited_passage_unavailable',
            title: 'The cited passage is no longer available',
            status: 410,
            code: 'cited_passage_unavailable',
            correlationId: 'corr-1',
          },
          { status: 410 },
        ),
      )
    }) as typeof fetch

    const { container } = await render(
      <Harness messages={[message]} client={client} />,
    )
    expect(opens()).toEqual([])
    const firstItem = await waitFor(() =>
      container.querySelector('[data-source-id="chatsource:retained:source:first"]'),
    )
    const entry = await openEvidence(firstItem)
    // Opening the Evidence inspector STILL issues zero retained-body fetches!
    expect(opens()).toEqual([])
    expect(entry.querySelectorAll('[data-slot="open-passage"]')).toHaveLength(1)
    const open = [...entry.querySelectorAll('button')].find((button) =>
      button.textContent.includes('Open retained passage'),
    )!
    await act(async () =>
      open.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    )
    await waitFor(() => opens().length === 1)
    expect(new URL(opens()[0]!).pathname).toBe(
      '/api/chat/v1/threads/thread_citations/messages/assistant-saved/citations/cite-part-1',
    )
    const alert = await waitFor(() =>
      document.querySelector('[data-slot="open-passage-failure"]'),
    )
    expect(alert.textContent).toContain('no longer available')
    expect(document.querySelector('[data-slot="opened-passage"]')).toBeNull()
  } finally {
    window.fetch = original
    page.setURL('about:blank')
  }
})

test('the open control waits for the run to persist its message, then names the server ID, not the local one', async () => {
  const calls: string[] = []
  const opens = () =>
    calls.filter((url) => new URL(url).pathname.includes('/citations/'))
  const page = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM
  const original = window.fetch
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/shared'],
    null,
  )
  const citation: ThreadMessageLike['content'] = [
    {
      type: 'data',
      id: 'cite-part-1',
      name: 'theorem-citation',
      data: {
        sourceId: 'chatsource:retained:source:first',
        sourceKind: 'web_read',
        label: 'Shared page',
        provenance: {
          url: 'https://example.com/shared',
          excerpt: 'Passage from the first fetch.',
          source: retainedSourceRef('source:first', 'blake3:v1'),
          span: { startByte: 0, endByte: 30 },
        },
      },
    },
  ]
  try {
    page.setURL('http://localhost:3000/')
    window.fetch = ((input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input)
      calls.push(url)
      if (new URL(url).pathname.includes('/citations/'))
        return Promise.resolve(Response.json(passageBody))
      return Promise.resolve(
        Response.json({ code: 'fixture', status: 500 }, { status: 500 }),
      )
    }) as typeof fetch

    const streaming: ThreadMessageLike = {
      id: 'local-aui-uuid',
      role: 'assistant',
      content: citation,
      metadata: { custom: { theoremRunId: 'run-9', theoremCursor: 1 } },
    }
    const live = await render(
      <Harness messages={[streaming]} client={client} />,
    )
    const liveCard = await waitFor(() =>
      live.container.querySelector('[data-slot="source-item"]'),
    )
    const liveEntry = await openEvidence(liveCard)
    expect(
      [...liveEntry.querySelectorAll('button')].some((button) =>
        button.textContent.includes('Open retained passage'),
      ),
    ).toBe(false)
    expect(opens()).toEqual([])
    await live.unmount()

    const persisted: ThreadMessageLike = {
      id: 'local-aui-uuid',
      role: 'assistant',
      content: citation,
      metadata: {
        custom: {
          theoremRunId: 'run-9',
          theoremCursor: 2,
          theoremMessageId: 'chatmsg_real',
        },
      },
    }
    const saved = await render(
      <Harness messages={[persisted]} client={client} />,
    )
    const savedCard = await waitFor(() =>
      saved.container.querySelector('[data-slot="source-item"]'),
    )
    const savedEntry = await openEvidence(savedCard)
    const open = [...savedEntry.querySelectorAll('button')].find((button) =>
      button.textContent.includes('Open retained passage'),
    )!
    await act(async () =>
      open.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    )
    await waitFor(() => opens().length === 1)
    expect(new URL(opens()[0]!).pathname).toBe(
      '/api/chat/v1/threads/thread_citations/messages/chatmsg_real/citations/cite-part-1',
    )
    expect(saved.container.textContent).not.toContain('local-aui-uuid')
  } finally {
    window.fetch = original
    page.setURL('about:blank')
  }
})

const withoutCitationPartIds = (
  messages: ThreadMessageLike[],
): ThreadMessageLike[] =>
  messages.map((message) =>
    typeof message.content === 'string'
      ? message
      : {
          ...message,
          content: message.content.map((part) =>
            part.type === 'data' && part.name === 'theorem-citation'
              ? { ...part, id: undefined }
              : part,
          ),
        },
  )

test('with a projection that carries no part identity, no open control appears and nothing is fetched', async () => {
  const calls: string[] = []
  const opens = () =>
    calls.filter((url) => new URL(url).pathname.includes('/citations/'))
  const original = window.fetch
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/shared'],
    null,
  )
  const stored = storedMessage(
    retainedCitation(
      'cite-first',
      'source:first',
      'blake3:v1',
      'Passage from the first fetch.',
      { startByte: 0, endByte: 30 },
    ),
  )
  try {
    window.fetch = ((input: RequestInfo | URL) => {
      calls.push(String(input instanceof Request ? input.url : input))
      return Promise.resolve(
        Response.json({ href: 'https://example.com/shared' }),
      )
    }) as typeof fetch
    const { container } = await render(
      <Harness
        messages={withoutCitationPartIds(toAssistantMessages([stored]))}
        client={client}
      />,
    )
    expect(calls).toEqual([])
    const card = await waitFor(() =>
      container.querySelector('[data-slot="source-item"]'),
    )
    const entry = await openEvidence(card)
    expect(entry.textContent).toContain('Retained capture')
    expect(
      [...entry.querySelectorAll('button')].some((button) =>
        button.textContent.includes('Open retained passage'),
      ),
    ).toBe(false)
    expect(opens()).toEqual([])
  } finally {
    window.fetch = original
  }
})

test('a reload of the durable message redraws the exact capture without any request, and Add to context keeps handle, version and span', async () => {
  const fetches: string[] = []
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
  ) => {
    fetches.push(String(input instanceof Request ? input.url : input))
    return Response.json({})
  }) as typeof fetch)
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/shared'],
    {
      href: 'https://example.com/shared',
      title: 'Shared page',
      siteName: 'Example',
    },
  )
  const stored = storedMessage(
    retainedCitation(
      'cite-first',
      'source:first',
      'blake3:v1',
      'Passage from the first fetch.',
      { startByte: 0, endByte: 30 },
    ),
  )
  const { useComposerReferences } = await import('./composer-references')
  try {
    const { unmount } = await render(
      <Harness messages={toAssistantMessages([stored])} client={client} />,
    )
    await unmount()
    const { container } = await render(
      <Harness messages={toAssistantMessages([stored])} client={client} />,
    )
    expect(fetches).toEqual([])
    const card = await waitFor(() =>
      container.querySelector(
        '[data-source-id="chatsource:retained:source:first"]',
      ),
    )
    expect(card.textContent).not.toContain('blake3:v1')
    await act(async () => useComposerReferences.setState({ references: [] }))
    const entry = await openEvidence(card)
    expect(entry.textContent).toContain('blake3:v1')
    const add = [...entry.querySelectorAll('button')].find((button) =>
      button.textContent.includes('Add to context'),
    )!
    await act(async () =>
      add.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    )
    const [reference] = useComposerReferences.getState().references
    const carried = JSON.parse(reference!.excerpt!).citation
    expect(carried.sourceId).toBe('chatsource:retained:source:first')
    expect(carried.provenance.source).toEqual(
      retainedSourceRef('source:first', 'blake3:v1'),
    )
    expect(carried.passages[0].span).toEqual({ startByte: 0, endByte: 30 })
    expect(fetches).toEqual([])
  } finally {
    fetchSpy.mockRestore()
    await act(async () => useComposerReferences.setState({ references: [] }))
  }
})

test('AC-06: search preview and Evidence inspector normalize transport markup safely while preserving literal code, raw copy bytes, raw context, and M-01 media blocking', async () => {
  const sentinelKey = '__theoremAc06XssTriggered'
  const globalRecord = globalThis as Record<string, unknown>
  delete globalRecord[sentinelKey]

  const rawSearchLabel =
    'Benchmarks &mdash; &lt;strong&gt;Theorem&lt;/strong&gt; &rsquo;26'
  const expectedDisplayLabel = 'Benchmarks — Theorem ’26'
  const rawSearchExcerpt =
    `<script>globalThis.${sentinelKey}='script'</script>` +
    `<img src="https://evil.example/track.gif" onerror="globalThis.${sentinelKey}='img'">` +
    'Measured &lt;em&gt;p50&lt;/em&gt; = 12.4 ms (&le; 15 ms, &plusmn;0.3 &deg;C); ' +
    'use <code>&lt;em&gt;literal&lt;/em&gt;</code> &amp; `Vec<u8>` &mdash; 🧬 原文.'
  const expectedDisplayExcerpt =
    'Measured p50 = 12.4 ms (≤ 15 ms, ±0.3 °C); use <em>literal</em> & `Vec<u8>` — 🧬 原文.'

  const pageUrl = 'https://example.com/ac06-preview'
  const extractedMeta = extractMetadata(
    `<html><head>
      <meta property="og:title" content="Theorem &mdash; &lt;em&gt;Semantic&lt;/em&gt; Benchmarks &rsquo;26">
      <meta property="og:site_name" content="🧬 &lt;b&gt;Theorem&lt;/b&gt; Lab">
      <meta property="og:image" content="https://publisher.example/tracker.png">
      <link rel="icon" href="https://publisher.example/tracker.ico">
    </head></html>`,
    new URL(pageUrl),
  )

  const copied: string[] = []
  const originalClipboard = navigator.clipboard

  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(['theorem', 'link-preview', pageUrl], extractedMeta)
  const fallbackUrl = 'https://example.com/ac06-fallback'
  client.setQueryData(['theorem', 'link-preview', fallbackUrl], null)

  const stored = storedMessage(
    {
      partId: 'cite-search-resolved',
      type: 'citation',
      payload: {
        sourceId: 'search-resolved',
        sourceKind: 'web_search',
        label: rawSearchLabel,
        provenance: { url: pageUrl, excerpt: rawSearchExcerpt },
      },
    },
    {
      partId: 'cite-search-fallback',
      type: 'citation',
      payload: {
        sourceId: 'search-fallback',
        sourceKind: 'web_search',
        label: rawSearchLabel,
        provenance: { url: fallbackUrl, excerpt: rawSearchExcerpt },
      },
    },
    {
      partId: 'cite-search-script-only',
      type: 'citation',
      payload: {
        sourceId: 'search-script-only',
        sourceKind: 'web_search',
        label: 'Script-only hit',
        provenance: {
          excerpt: `<script>globalThis.${sentinelKey}='only'</script>`,
        },
      },
    },
  )

  const { useComposerReferences } = await import('./composer-references')
  await act(async () => {
    useComposerReferences.setState({ references: [] })
  })
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copied.push(value)
        },
      },
    })

    const { container } = await render(
      <Harness messages={toAssistantMessages([stored])} client={client} />,
    )

    const resolvedCard = await waitFor(() =>
      container.querySelector('[data-source-id="search-resolved"]'),
    )
    const preview = resolvedCard.querySelector('[data-slot="link-preview"]')!
    expect(preview.textContent).toContain('Theorem — Semantic Benchmarks ’26')
    expect(preview.textContent).toContain('🧬 Theorem Lab')
    expect(preview.textContent).toContain(expectedDisplayExcerpt)
    expect(preview.textContent).not.toContain('&lt;em&gt;')
    expect(preview.textContent).not.toContain('&mdash;')
    expect(preview.textContent).not.toContain('&rsquo;')
    // Leading pictogram emoji in siteName (`🧬 Theorem Lab`) suppresses the
    // redundant initial badge so `🧬` is never duplicated.
    expect(
      preview.querySelector('[data-slot="link-preview-site-initial"]'),
    ).toBeNull()
    expect(preview.textContent).not.toContain('🧬🧬')

    // M-01 + XSS negative controls: zero publisher images, zero script/svg/iframe nodes inside preview, zero execution.
    expect(preview.querySelectorAll('img, script, svg, iframe')).toHaveLength(0)
    expect(
      container.querySelectorAll('img, script, iframe, svg[onload]'),
    ).toHaveLength(0)
    expect(globalRecord[sentinelKey]).toBeUndefined()

    // Open Evidence inspector on resolved search card.
    const entry = await openEvidence(resolvedCard)
    const readButton = entry.querySelector<HTMLButtonElement>(
      '[data-slot="passage-quote-trigger"]',
    )!
    expect(readButton.textContent).toBe(expectedDisplayExcerpt)
    await act(async () => {
      readButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const quote = await waitFor(() => document.querySelector('blockquote'))
    expect(quote.textContent).toBe(expectedDisplayExcerpt)
    expect(quote.querySelectorAll('em, strong, code, script, img')).toHaveLength(
      0,
    )

    // Copy passage MUST copy the exact raw evidence bytes, never display-cleaned text.
    const copyButton = entry.querySelector<HTMLButtonElement>(
      `button[aria-label="Copy passage — supporting passage of ${expectedDisplayLabel}"]`,
    )!
    await act(async () => {
      copyButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await waitFor(() => copied.length === 1)
    expect(copied[0]).toBe(rawSearchExcerpt)
    expect(copied[0]).not.toBe(expectedDisplayExcerpt)

    // Add to context MUST preserve exact raw label and exact raw excerpt.
    const addButton = [...entry.querySelectorAll('button')].find((button) =>
      button.textContent.includes('Add to context'),
    )!
    await act(async () => {
      addButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const [ref] = useComposerReferences.getState().references
    const carried = JSON.parse(ref!.excerpt!).citation
    expect(carried.label).toBe(rawSearchLabel)
    expect(carried.passages[0].excerpt).toBe(rawSearchExcerpt)

    // Close first inspector and check script-only fallback card never leaks raw <script>.
    await act(async () =>
      entry.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    )
    await waitFor(() => !document.querySelector('[data-slot="source-entry"]'))

    const scriptOnlyCard = container.querySelector(
      '[data-source-id="search-script-only"]',
    )!
    const scriptOnlyEntry = await openEvidence(scriptOnlyCard)
    expect(scriptOnlyEntry.textContent).toContain('No readable snippet')
    expect(scriptOnlyEntry.textContent).not.toContain('<script>')
    expect(globalRecord[sentinelKey]).toBeUndefined()
  } finally {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
    await act(async () => {
      useComposerReferences.setState({ references: [] })
    })
    delete globalRecord[sentinelKey]
  }
})

test('AC-06 / S-05 / S-06: retained capture preserves exact literal HTML code, Unicode surrogate-safe truncation, exact copy bytes, offsets, and click-only open', async () => {
  const exactRetainedExcerpt =
    `${'a'.repeat(139)}🧬 Use <em>emphasis</em> &mdash; <code>Vec&lt;u8&gt;</code> ` +
    '原文 exact retained bytes!'
  const utf8Length = new TextEncoder().encode(exactRetainedExcerpt).byteLength
  const span = { startByte: 64, endByte: 64 + utf8Length }
  const openCalls: string[] = []
  const page = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM
  const originalFetch = window.fetch
  const copied: string[] = []
  const originalClipboard = navigator.clipboard

  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  client.setQueryData(
    ['theorem', 'link-preview', 'https://example.com/shared'],
    null,
  )

  const stored = storedMessage(
    retainedCitation(
      'cite-literal-1',
      'source:literal',
      'blake3:literal-v1',
      exactRetainedExcerpt,
      span,
    ),
  )

  try {
    page.setURL('http://localhost:3000/')
    window.fetch = ((input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input)
      if (new URL(url).pathname.includes('/citations/')) {
        openCalls.push(url)
        return Promise.resolve(
          Response.json({
            source: retainedSourceRef('source:literal', 'blake3:literal-v1'),
            span,
            excerpt: exactRetainedExcerpt,
          }),
        )
      }
      return Promise.resolve(
        Response.json({ code: 'fixture', status: 500 }, { status: 500 }),
      )
    }) as typeof fetch
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copied.push(value)
        },
      },
    })

    const { container } = await render(
      <Harness messages={toAssistantMessages([stored])} client={client} />,
    )
    expect(openCalls).toEqual([])

    const card = await waitFor(() =>
      container.querySelector(
        '[data-source-id="chatsource:retained:source:literal"]',
      ),
    )
    const entry = await openEvidence(card)
    expect(entry.textContent).toContain(`[${span.startByte}, ${span.endByte})`)
    expect(entry.textContent).toContain('blake3:literal-v1')

    const readButton = entry.querySelector<HTMLButtonElement>(
      '[data-slot="passage-quote-trigger"]',
    )!
    expect(readButton.textContent).toBe(`${'a'.repeat(139)}🧬…`)
    expect(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
        readButton.textContent,
      ),
    ).toBe(false)

    await act(async () => {
      readButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const quote = await waitFor(() => document.querySelector('blockquote'))
    expect(quote.textContent).toBe(exactRetainedExcerpt)
    expect(quote.querySelectorAll('em, code')).toHaveLength(0)

    const copyButton = entry.querySelector<HTMLButtonElement>(
      'button[aria-label="Copy passage — supporting passage of Shared page, two fetches"]',
    )!
    await act(async () => {
      copyButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await waitFor(() => copied.length === 1)
    expect(copied[0]).toBe(exactRetainedExcerpt)
    expect(new TextEncoder().encode(copied[0]).byteLength).toBe(
      span.endByte - span.startByte,
    )

    expect(openCalls).toEqual([])
    const openButton = [...entry.querySelectorAll('button')].find((button) =>
      button.textContent.includes('Open retained passage'),
    )!
    await act(async () => {
      openButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await waitFor(() => openCalls.length === 1)
    const opened = await waitFor(() =>
      document.querySelector('[data-slot="opened-passage"]'),
    )
    expect(opened.textContent).toContain(
      `[${span.startByte}, ${span.endByte}) from blake3:literal-v1: ${exactRetainedExcerpt}`,
    )
    expect(opened.querySelectorAll('em, code')).toHaveLength(0)
  } finally {
    window.fetch = originalFetch
    page.setURL('about:blank')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
  }
})
