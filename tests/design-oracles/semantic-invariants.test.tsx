import { afterEach, describe, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { FS_GLASS } from '@/components/glass/liquid-glass/shaders'
import {
  computeSourceColumns,
  selectVisibleSources,
} from '@/lib/theorem/source-collection'
import { semanticSourcesMessages } from '@/stories/fixtures/responses'
import { cleanup, render, waitFor } from '../../test/blocks/render'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})

function ThreadHarness({ messages }: { messages: ThreadMessageLike[] }) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
    adapters: {
      threadList: {
        threadId: 'invariants',
        threads: [
          {
            status: 'regular',
            id: 'invariants',
            remoteId: 'thread_invariants',
          },
        ],
      },
    },
  })
  return (
    <QueryClientProvider client={queryClient}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TheoremPartRenderers />
        <Thread autoFocus={false} />
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}

afterEach(async () => {
  await cleanup()
  queryClient.clear()
})

describe('systemic UI anti-chrome, nesting, curvature, and color-science invariants', () => {
  test('1. Surface & nesting budget: source cards render as clean single-surface tiles with zero nested buttons, zero footer chrome, and 1-row (3-across desktop) default', async () => {
    const items = Array.from({ length: 8 }, (_, idx) => ({ key: `s${idx}` }))
    for (const [width, cols, hidden] of [
      [760, 3, 5],
      [420, 2, 6],
      [300, 1, 7],
    ] as const) {
      const c = computeSourceColumns(width, items.length)
      expect(c).toBe(cols)
      const selection = selectVisibleSources(items, {
        columns: c,
        expanded: false,
        expandedLimit: 12,
      })
      expect(selection.visible).toHaveLength(cols)
      expect(selection.hiddenCount).toBe(hidden)
    }

    const { container } = await render(
      <ThreadHarness messages={toAssistantMessages(semanticSourcesMessages())} />,
    )
    await waitFor(
      () =>
        container.querySelectorAll('[data-slot="link-preview"]').length >= 1,
    )

    const cards = Array.from(
      container.querySelectorAll<HTMLElement>('[data-slot="link-preview"]'),
    )
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      // Zero nested buttons or secondary action footers inside any preview card
      expect(card.querySelectorAll('button')).toHaveLength(0)
      expect(
        card.querySelector('[data-slot="link-preview-footer"]'),
      ).toBeNull()
      // At most 1 anchor link per card, and zero nested interactive elements
      expect(card.querySelectorAll('a').length).toBeLessThanOrEqual(1)
      expect(
        card.querySelectorAll('a button, button a, a a, button button'),
      ).toHaveLength(0)
      // Registered with SPC-06 card radius role
      expect(card.getAttribute('data-appearance-radius-role')).toBe('card')
    }

    // At most one quiet collection-level Sources trigger below the grid
    const sourceTriggers = container.querySelectorAll(
      '[data-slot="evidence-trigger"]',
    )
    expect(sourceTriggers).toHaveLength(1)
  })

  test('2. Zero self-explaining resting meta-plumbing labels in the conversation transcript', async () => {
    const { container } = await render(
      <ThreadHarness messages={toAssistantMessages(semanticSourcesMessages())} />,
    )
    await waitFor(
      () =>
        container.querySelectorAll('[data-slot="link-preview"]').length >= 1,
    )
    const sourcesRegion = container.querySelector(
      '[data-slot="citation-sources"]',
    )
    expect(sourcesRegion).not.toBeNull()
    const restingText = sourcesRegion!.textContent
    expect(restingText).not.toContain('Search snippet')
    expect(restingText).not.toContain('Retained ·')
    expect(restingText).not.toContain('blake3:')
    expect(restingText).not.toContain('Showing ')
    expect(restingText).not.toContain('View all sources (')
  })

  test('3. Mathematical concentric curvature: R_inner = max(4px, R_outer - padding) with progressive squircle corner-shape enhancement', async () => {
    const appearanceCss = await readFile(
      resolve(root, 'src/appearance.css'),
      'utf8',
    )
    const outerRem = Number(
      appearanceCss.match(/--appearance-radius-card:\s*([0-9.]+)rem/)?.[1],
    )
    const squircleRem = Number(
      appearanceCss.match(
        /--appearance-radius-card-squircle:\s*([0-9.]+)rem/,
      )?.[1],
    )
    const paddingRem = Number(
      appearanceCss.match(/--appearance-padding-card:\s*([0-9.]+)rem/)?.[1],
    )

    expect(outerRem).toBe(0.875) // 14px circular fallback
    expect(squircleRem).toBe(1.375) // 22px squircle superellipse(2)
    expect(paddingRem).toBe(0.625) // 10px card padding
    const expectedInnerPx = Math.max(4, (outerRem - paddingRem) * 16)
    expect(expectedInnerPx).toBe(4)

    expect(appearanceCss).toContain(
      'calc(var(--appearance-radius-card) - var(--appearance-padding-card))',
    )
    expect(appearanceCss).toContain('@supports (corner-shape: squircle)')
    expect(appearanceCss).toContain('corner-shape: squircle;')
  })

  test('4. Perceptual color science & matte glass optics: OKLab mixing, no stacked liquid borders, litRim-gated bevel, and forced-colors fallbacks', async () => {
    const [appearanceCss, stylesCss, stageCss] = await Promise.all([
      readFile(resolve(root, 'src/appearance.css'), 'utf8'),
      readFile(resolve(root, 'src/styles.css'), 'utf8'),
      readFile(resolve(root, 'src/lib/blocks/ui/stage.css'), 'utf8'),
    ])

    // No gamma-encoded sRGB color-mix in appearance.css or stage.css
    expect(appearanceCss).not.toContain('color-mix(in srgb')
    expect(stageCss).not.toContain('color-mix(in srgb')
    // Sheet backdrop gradient mixes in perceptual OKLab
    expect(stylesCss).toMatch(/--sheet-top:\s*color-mix\(in oklab/)
    expect(stylesCss).toMatch(/--sheet-shade:\s*color-mix\(in oklab/)

    // Live WebGL liquid-glass surfaces exclude --glass-edge double-border stacking
    expect(appearanceCss).toContain(
      "[data-material='liquid']:not([data-liquid='live'])",
    )

    // Unlit matte glass gates bevel alpha closure on litRim so u_light=u_sheen=u_stroke=0 produces zero 23px white rim halo
    expect(FS_GLASS).toContain(
      'float litRim = clamp(u_light + u_sheen * 2.0 + u_stroke, 0.0, 1.0);',
    )
    expect(FS_GLASS).toContain('float rimClose = rim * litRim;')
    expect(FS_GLASS).toContain(
      'float alpha = mask * (1.0 - u_show * (1.0 - rimClose) * (1.0 - contourClose));',
    )

    // Forced-colors accessibility fallbacks present across all three surface sheets
    expect(appearanceCss).toContain('@media (forced-colors: active)')
    expect(stylesCss).toContain('@media (forced-colors: active)')
    expect(stageCss).toContain('@media (forced-colors: active)')
  })

  test('5. Preserved floating shell & sidebar outer curvature (N-01): Calm and Expressive retain rounded 15px sheet/panel corners and smooth rail-junction fillet', async () => {
    const [chatShellCss, chatShellTsx, floatingCardTsx] = await Promise.all([
      readFile(resolve(root, 'src/components/shell/chat-shell.css'), 'utf8'),
      readFile(resolve(root, 'src/components/shell/chat-shell.tsx'), 'utf8'),
      readFile(resolve(root, 'src/components/shell/floating-card.tsx'), 'utf8'),
    ])

    // Calm preset must not flatten .sheet to sharp 90-degree corners (border-radius: 0)
    expect(chatShellCss).not.toMatch(/\.sheet\s*\{[^}]*border-radius:\s*0/)
    // Both .sheet and FloatingCard share --panel-radius (15px, matching --junction-corner: 15px)
    expect(floatingCardTsx).toContain('[--panel-radius:15px]')
    expect(chatShellTsx).toContain('rounded-(--panel-radius)')
    // Portaled floating sidebar over full-bleed stage preserves bottom-start corner curvature
    expect(chatShellCss).toContain('[data-sidebar-float][data-active=')
  })
})
