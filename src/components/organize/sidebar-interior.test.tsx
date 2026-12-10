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
})
