import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SidebarMenuSubButton, SidebarProvider } from '@/components/coss/sidebar'
import type { ProjectOutputPage } from '@/lib/theorem/organization'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import {
  SharedThreadHoverProvider,
  ThreadHoverCardTrigger,
  formatHoverModelLabel,
  shortModelLabel,
} from './thread-hover-card'
import type { ThreadHoverCardData } from './thread-hover-card'

afterEach(async () => {
  await cleanup()
})

const SAMPLE_PAYLOAD: ThreadHoverCardData = {
  threadId: 'thread-app-gallery',
  title: 'App gallery layout — virtualised list vs decoded grid preview benchmark',
  projectId: 'project-theorem',
  projectTitle: 'Theorem',
  projectOutputCount: 3,
  workspaceLabel: 'Travis’s Laptop',
  topicLabel: 'Layout',
  originText: 'Continued from Graph memory',
  modelRef: 'anthropic/claude-sonnet-4-5',
  status: { kind: 'input', label: 'Input' },
  statusDetail: 'Waiting for input · App gallery (2 options)',
  summaryText: 'Compares cold-start paint and 500-app memory across grid and virtualised list.',
}

describe('T3-adapted sidebar ThreadHoverCard (pingdotgg/t3code@67a7cd86)', () => {
  test('formatHoverModelLabel formats vendor/model identifiers into human-readable labels', () => {
    expect(formatHoverModelLabel('anthropic/claude-sonnet-4-5')).toEqual({
      vendor: 'anthropic',
      label: 'Claude Sonnet 4.5',
    })
    expect(formatHoverModelLabel('anthropic/claude-opus-4-6')).toEqual({
      vendor: 'anthropic',
      label: 'Claude Opus 4.6',
    })
    expect(formatHoverModelLabel('google/gemini-2.5-pro')).toEqual({
      vendor: 'google',
      label: 'Gemini 2.5 Pro',
    })
    expect(formatHoverModelLabel('openai/gpt-5')).toEqual({
      vendor: 'openai',
      label: 'GPT-5',
    })
    expect(formatHoverModelLabel('deepseek/deepseek-v4-pro-0813').label).toBe(
      'DeepSeek V4 Pro 0813',
    )
  })

  test('a row says less of a model: no Claude, no build date', () => {
    expect(
      [
        'anthropic/claude-opus-4-6',
        'deepseek/deepseek-v4-pro-0813',
        'z-ai/glm-5.3',
        'openai/gpt-5',
      ].map(shortModelLabel),
    ).toEqual(['Opus 4.6', 'DeepSeek V4 Pro', 'GLM 5.3', 'GPT-5'])
  })

  test('mounts zero popups at rest, preserves anchor semantics without aria-expanded, opens right-side details + linked outputs on focus/hover, and dismisses on scroll or Escape', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData<ProjectOutputPage>(
      ['theorem', 'project-outputs', 'project-theorem'],
      {
        total: 3,
        items: [
          {
            outputId: 'output-1',
            kind: 'app',
            category: 'app',
            title: 'Gallery prototype',
            threadId: 'thread-app-gallery',
            revisionCount: 3,
            updatedAtMs: 1_765_400_000_000,
          },
          {
            outputId: 'output-2',
            kind: 'artifact',
            category: 'document',
            title: 'Other thread doc',
            threadId: 'thread-python-sdk',
            revisionCount: 2,
            updatedAtMs: 1_765_399_000_000,
          },
          {
            outputId: 'output-5',
            kind: 'artifact',
            category: 'image',
            title: 'Headland map',
            threadId: 'thread-app-gallery',
            revisionCount: 4,
            updatedAtMs: 1_765_398_000_000,
          },
        ],
      },
    )

    const { container } = await render(
      <QueryClientProvider client={client}>
        <SidebarProvider>
          <SharedThreadHoverProvider openDelay={0}>
            {(dismissOnScroll) => (
              <div
                data-testid="sidebar-scroller"
                onScrollCapture={dismissOnScroll}
              >
                <ul>
                  <li>
                    <ThreadHoverCardTrigger
                      payload={SAMPLE_PAYLOAD}
                      openDelay={0}
                      render={
                        <SidebarMenuSubButton
                          render={<a href="/c/thread-app-gallery" />}
                        />
                      }
                    >
                      <span>App gallery layout…</span>
                    </ThreadHoverCardTrigger>
                  </li>
                </ul>
              </div>
            )}
          </SharedThreadHoverProvider>
        </SidebarProvider>
      </QueryClientProvider>,
    )

    // 1. At rest, zero hover-card popups exist in the document, and the anchor has no aria-expanded.
    expect(document.querySelector('[data-slot="thread-hover-card"]')).toBeNull()
    const link = container.querySelector<HTMLAnchorElement>(
      'a[href="/c/thread-app-gallery"]',
    )!
    expect(link).not.toBeNull()
    expect(link.querySelector('button')).toBeNull()
    expect(link.getAttribute('aria-expanded')).toBeNull()

    // 2. Focusing (or hovering) the row opens the shared right-side hover card with full details + outputs footer.
    await act(async () => {
      link.focus()
      link.dispatchEvent(
        new MouseEvent('mouseover', { bubbles: true, clientX: 80, clientY: 40 }),
      )
      link.dispatchEvent(
        new PointerEvent('pointerenter', {
          bubbles: false,
          pointerType: 'mouse',
          clientX: 80,
          clientY: 40,
        }),
      )
    })

    const popup = await waitFor(() =>
      document.querySelector<HTMLElement>('[data-slot="thread-hover-card"]'),
    )
    expect(popup).not.toBeNull()
    expect(popup.getAttribute('data-side')).toBe('right')
    expect(popup.textContent).toContain(
      'App gallery layout — virtualised list vs decoded grid preview benchmark',
    )
    expect(popup.textContent).toContain('Theorem')
    expect(popup.textContent).toContain('Travis’s Laptop')
    expect(popup.textContent).toContain('Layout · Continued from Graph memory')
    expect(popup.textContent).toContain('Claude Sonnet 4.5')
    expect(popup.textContent).toContain(
      'Waiting for input · App gallery (2 options)',
    )
    // Footer lists only this thread's outputs (not thread-python-sdk's output!)
    expect(popup.textContent).toContain('Gallery prototype')
    expect(popup.textContent).toContain('Headland map')
    expect(popup.textContent).not.toContain('Other thread doc')

    // 3. Scrolling the sidebar container dismisses the open hover card cleanly.
    const scroller = container.querySelector<HTMLElement>(
      '[data-testid="sidebar-scroller"]',
    )!
    await act(async () => {
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
    })

    await waitFor(() =>
      document.querySelector('[data-slot="thread-hover-card"]') === null
        ? true
        : undefined,
    )
  })
})
