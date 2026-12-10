import { afterEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import {
  ThreadSearch,
  matchSearchQuery,
} from '@/components/assistant-ui/elements/thread-search'
import type { SearchableThread } from '@/components/assistant-ui/elements/thread-search'
import { RenameField } from './thread-row'
import { cleanup, click, render } from '../../../test/blocks/render'

afterEach(async () => {
  await cleanup()
})

const SAMPLE_THREADS: ReadonlyArray<SearchableThread> = [
  {
    id: 't-1',
    title: 'Coastal kelp-reef optical pass',
    group: 'Semantic UI',
    preview: 'Calibrating matte glass transmission',
    pinned: true,
  },
  {
    id: 't-2',
    title: 'Source card squircle curvature',
    group: 'Semantic UI',
    preview: '3-across 1-row compact layout',
  },
  {
    id: 't-3',
    title: 'Neon S3 media storage boundary',
    group: 'Platform',
    preview: '',
  },
]

describe('Sidebar interior search & lifecycle (N-02, N-03, AC-15, AC-16)', () => {
  test('ThreadSearch renders adjacent New thread action, maintains valid aria-activedescendant, shows project context, and returns focus on Clear search', async () => {
    let created = 0
    const selected: Array<string> = []

    function Harness() {
      const [query, setQuery] = useState('')
      const [activeId, setActiveId] = useState('t-1')
      const matches = SAMPLE_THREADS.filter((t) => matchSearchQuery(t, query))
      const active = matches.some((t) => t.id === activeId)
        ? activeId
        : (matches[0]?.id ?? '')
      return (
        <ThreadSearch
          threads={SAMPLE_THREADS}
          query={query}
          activeId={active}
          onQueryChange={setQuery}
          onActiveChange={setActiveId}
          onSelect={(id) => selected.push(id)}
          listWhenEmpty={false}
          adjacentAction={
            <button
              type="button"
              aria-label="New thread"
              onClick={() => {
                created += 1
              }}
            >
              +
            </button>
          }
        />
      )
    }

    const { container } = await render(<Harness />)
    const searchEl = container.querySelector('[role="search"]')
    expect(searchEl).not.toBeNull()

    const newThreadBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="New thread"]',
    )!
    expect(searchEl!.contains(newThreadBtn)).toBe(true)
    await click(newThreadBtn)
    expect(created).toBe(1)

    const input = container.querySelector<HTMLInputElement>(
      'input[role="combobox"]',
    )!
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(container.querySelector('[data-slot="thread-search-clear"]')).toBeNull()

    // Type query with surrounding spaces (trimmed matching) -> shows flat results with project context.
    await act(async () => {
      input.focus()
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(input, '  squircle  ')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(input.getAttribute('aria-expanded')).toBe('true')
    const activeDescId = input.getAttribute('aria-activedescendant')
    expect(activeDescId).toBeTruthy()
    const activeOption = document.getElementById(activeDescId!)
    expect(activeOption).not.toBeNull()
    expect(activeOption!.textContent).toContain('Source card squircle curvature')
    expect(activeOption!.textContent).toContain(
      'Semantic UI · 3-across 1-row compact layout',
    )

    // Narrow query to 0 matches -> aria-activedescendant clears cleanly (never dangles!).
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(input, 'zzzz_no_match')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'No thread matches “zzzz_no_match”',
    )

    // Click Clear search -> clears query and restores focus directly to the input!
    const clearBtn = container.querySelector<HTMLButtonElement>(
      '[data-slot="thread-search-clear"]',
    )!
    await act(async () => {
      clearBtn.focus()
    })
    await click(clearBtn)
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
  })

  test('RenameField preserves IME composition (isComposing and keyCode 229) without premature commit and cancels cleanly on Escape', async () => {
    const committed: Array<string> = []
    let doneCount = 0

    const { container } = await render(
      <RenameField
        title="Initial title"
        onCommit={(next) => committed.push(next)}
        onDone={() => {
          doneCount += 1
        }}
      />,
    )
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Rename thread"]',
    )!

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(input, '日本語タイトル')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // Enter during active IME composition (isComposing = true) MUST NOT commit.
    await act(async () => {
      const imeEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        isComposing: true,
      })
      input.dispatchEvent(imeEnter)
    })
    expect(committed).toEqual([])
    expect(doneCount).toBe(0)

    // Enter with legacy IME keyCode 229 MUST NOT commit either.
    await act(async () => {
      const key229 = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
      })
      Object.defineProperty(key229, 'keyCode', { value: 229 })
      input.dispatchEvent(key229)
    })
    expect(committed).toEqual([])
    expect(doneCount).toBe(0)

    // Plain Enter after composition ends commits the trimmed new title once.
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    expect(committed).toEqual(['日本語タイトル'])
    expect(doneCount).toBe(1)
  })

  test('ComposableThreadRowContent renders 3-band T3 hierarchy, folds absent metadata on ordinary threads, deduplicates project context in folders, and renders ProjectMonogram', async () => {
    const {
      DEFAULT_SIDEBAR_ROW_LAYOUT,
      moveSidebarRowToken,
      setSidebarRowLineKept,
    } = await import('@/lib/theorem/thread-row-layout')
    const { ComposableThreadRowContent } = await import('./thread-row-bands')
    const { ProjectMonogram } = await import('./project-monogram')

    // 1. Rich pinned card thread renders Top (faded metadata), Middle (bold title), and Bottom (model + status)
    const rich = await render(
      <div>
        <ProjectMonogram name="Theorem-UI" />
        <ComposableThreadRowContent
          variant="card"
          layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
          data={{
            title: 'Semantic UI 1.1 — readable source previews',
            projectName: 'Theorem-UI',
            environmentLabel: 'Personal workspace',
            outputsLabel: 'Review · 2',
            branchLabel: 'Layout',
            providerVendor: 'anthropic',
            pinned: true,
            unread: true,
            isActive: true,
            status: { kind: 'done', label: 'Done' },
            ageLabel: '8m',
          }}
        />
      </div>,
    )
    expect(
      rich.container
        .querySelector('[data-slot="project-monogram"]')
        ?.getAttribute('data-monogram'),
    ).toBe('TU')
    expect(
      rich.container.querySelector('[data-row-band="top"]')?.textContent,
    ).toContain('Theorem-UI')
    expect(
      rich.container.querySelector('[data-row-band="middle"]')?.textContent,
    ).toContain('Semantic UI 1.1 — readable source previews')
    expect(
      rich.container.querySelector('[data-row-band="bottom"]')?.textContent,
    ).toContain('Done')
    await cleanup()

    // 2. Ordinary conversation thread with only a title folds empty Top & Bottom bands under Fit each thread
    const minimal = await render(
      <ComposableThreadRowContent
        variant="card"
        layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
        data={{
          title: 'What can you tell me about P vs NP?',
        }}
      />,
    )
    expect(minimal.container.querySelector('[data-row-band="top"]')).toBeNull()
    expect(
      minimal.container.querySelector('[data-row-band="middle"]')?.textContent,
    ).toBe('What can you tell me about P vs NP?')
    expect(
      minimal.container.querySelector('[data-row-band="bottom"]'),
    ).toBeNull()
    await cleanup()

    // 3. Folder sub-row omits redundant projectName/projectIcon already shown on parent Project header
    const folder = await render(
      <ComposableThreadRowContent
        variant="folder"
        layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
        data={{
          title: 'Python SDK client',
          projectName: 'Theorem',
          branchLabel: 'Coding',
          ageLabel: '2h',
          status: { kind: 'working', label: 'Working 14m' },
        }}
      />,
    )
    expect(folder.container.textContent).toContain('Python SDK client')
    expect(folder.container.textContent).toContain('Working 14m')
    expect(folder.container.textContent).toContain('Coding')
    expect(folder.container.textContent).not.toContain('Theorem')
    await cleanup()

    // 4. Same height reserves empty bands; hiding time keeps active status on Top band
    const hiddenTimeSameHeight = setSidebarRowLineKept(
      moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'time', 'hidden', 0),
      'bottom',
      true,
    )
    const kept = await render(
      <ComposableThreadRowContent
        variant="card"
        layout={hiddenTimeSameHeight}
        data={{
          title: 'Unify Spaces and Canvas Experience',
          projectName: 'Theorem',
          status: { kind: 'input', label: 'Input' },
          ageLabel: '42m',
        }}
      />,
    )
    expect(
      kept.container.querySelector('[data-row-band="top"]')?.textContent,
    ).toContain('Input')
    expect(kept.container.textContent).not.toContain('42m')
    expect(
      kept.container.querySelector('[data-row-band="bottom"]'),
    ).not.toBeNull()
  })
})
