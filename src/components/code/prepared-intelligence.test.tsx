// SOURCING: none — bun:test + happy-dom mounted tests of Review's prepared evidence and the /code Search Everywhere picker over the committed dependency-watch fixtures (./dependency-watch-fixture); the picker service and providers are the real ones.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { WORKSPACE } from '@/components/workbench/fixtures'
import { useFollow } from '@/components/ide/follow'
import type { WorkbenchRevealTarget } from '@/components/ide/follow'
import type { EverywhereProvider } from '@/lib/workbench/search/everywhere'
import {
  WATCH_PATH,
  WATCH_TOPIC,
  fixtureIntelligence,
} from './dependency-watch-fixture'
import type { FixtureWatch } from './dependency-watch-fixture'
import {
  PreparedEvidence,
  PreparedIntelligenceContext,
} from './prepared-evidence'
import {
  SearchEverywhere,
  useEverywhereProviders,
  useSearchEverywhere,
} from './search-everywhere'

afterEach(() => {
  cleanup()
  act(() => useSearchEverywhere.getState().setOpen(false))
})

const GIT_ACTIONS =
  /\b(stage|unstage|commit|revert|discard|push|checkout|reset)\b/i

async function evidence(watch: FixtureWatch) {
  const source = fixtureIntelligence(watch)
  const view = await render(
    <PreparedIntelligenceContext.Provider value={source}>
      <PreparedEvidence workspaceId={WORKSPACE} />
    </PreparedIntelligenceContext.Provider>,
  )
  const section = () =>
    view.container.querySelector<HTMLElement>('[data-prepared-evidence]')!
  await waitFor(() => section().querySelector('[data-watch]'))
  return { source, section }
}

const buttons = (root: HTMLElement) =>
  [...root.querySelectorAll('button')].map((b) => b.textContent.trim())

describe('Review: prepared evidence', () => {
  test('a current watch shows its rows, receipt, basis and limits, and names no confidence the owner does not give', async () => {
    const { section } = await evidence('fresh')
    const watch = section().querySelector(`[data-watch="${WATCH_TOPIC}"]`)!
    expect(watch.getAttribute('data-watch-status')).toBe('current')
    expect(watch.querySelectorAll('[data-watch-row]')).toHaveLength(2)
    expect(watch.querySelector('a')?.getAttribute('href')).toBe(
      'https://github.com/serde-rs/serde/releases/tag/v1.0.221',
    )
    expect(watch.querySelector('[data-watch-receipt]')?.textContent).toContain(
      'generation 4',
    )
    expect(watch.querySelector('[data-watch-receipt]')?.textContent).toContain(
      'automatic run',
    )
    expect(watch.querySelector('[data-watch-limits]')?.textContent).toContain(
      'no confidence score',
    )
    expect(watch.querySelector('[data-watch-limits]')?.textContent).toContain(
      'not diagnostics',
    )
  })

  test('read-only with respect to Git: the section offers Run now and nothing that changes the repository', async () => {
    const { section } = await evidence('stale')
    expect(buttons(section())).toEqual(['Run now'])
    expect(buttons(section()).some((label) => GIT_ACTIONS.test(label))).toBe(
      false,
    )
  })

  test('a stale watch says so, and Run now reads the new explicit receipt from the owner (IDE-072)', async () => {
    const { source, section } = await evidence('stale')
    expect(section().textContent).toContain('Stale: the inputs changed')
    const run = section().querySelector<HTMLButtonElement>('[data-watch-run]')!
    await act(async () => run.click())
    await waitFor(() => section().querySelector('[data-watch-ran]'))
    expect(source.runs()).toBe(1)
    expect(section().querySelector('[data-watch-ran]')?.textContent).toContain(
      'commit committed',
    )
    expect(
      section().querySelector('[data-watch-receipt]')?.textContent,
    ).toContain('generation 5')
    expect(
      section().querySelector('[data-watch-receipt]')?.textContent,
    ).toContain('explicit run')
    expect(
      section()
        .querySelector('[data-watch]')
        ?.getAttribute('data-watch-status'),
    ).toBe('current')
  })

  test('Run now is offered and runs on a current watch too: the explicit path is never gated by an automatic decision', async () => {
    const { source, section } = await evidence('fresh')
    const run = section().querySelector<HTMLButtonElement>('[data-watch-run]')!
    expect(run.disabled).toBe(false)
    await act(async () => run.click())
    await waitFor(() => section().querySelector('[data-watch-ran]'))
    expect(source.runs()).toBe(1)
    expect(section().querySelector('[data-watch-ran]')?.textContent).toContain(
      'stage no_op',
    )
  })

  test('a denied scope shows the refusal and no data: no rows, receipt, status or limits', async () => {
    const { section } = await evidence('refused')
    const refused = section().querySelector('[data-watch-refused]')!
    expect(refused.getAttribute('role')).toBe('alert')
    expect(refused.textContent).toContain('Not in scope')
    for (const selector of [
      '[data-watch-row]',
      '[data-watch-receipt]',
      '[data-watch-limits]',
      '[data-watch-status]',
      'a',
    ])
      expect(section().querySelector(selector)).toBeNull()
  })
})

const TEXT_ROWS = [{ path: WATCH_PATH, line: 3, text: 'serde = "1"' }]
const fixtureText: EverywhereProvider = {
  id: 'text',
  category: 'Text',
  search: async ({ query }) => ({
    results: TEXT_ROWS.filter((row) => row.text.includes(query)).map((row) => ({
      key: `${row.path}:${row.line}`,
      kind: 'text',
      title: row.text,
      detail: `${row.path}:${row.line}`,
      score: 50,
      target: {
        type: 'resource',
        workspaceId: WORKSPACE,
        resourceId: row.path,
        path: row.path,
      },
    })),
  }),
}

function Picker({ text }: { text?: EverywhereProvider }) {
  const providers = useEverywhereProviders(undefined)
  return (
    <SearchEverywhere
      workspaceId={WORKSPACE}
      projectId="story-project"
      providers={text ? [text, ...providers] : providers}
      initialQuery="serde"
    />
  )
}

async function picker(watch: FixtureWatch) {
  await render(
    <PreparedIntelligenceContext.Provider value={fixtureIntelligence(watch)}>
      <Picker text={fixtureText} />
    </PreparedIntelligenceContext.Provider>,
  )
  act(() => useSearchEverywhere.getState().setOpen(true))
  const dialog = () =>
    document.querySelector<HTMLElement>('[data-search-everywhere]')
  await waitFor(() =>
    dialog()?.querySelector(
      '[data-provider="maintained"]:not([data-provider-state="loading"])',
    ),
  )
  return dialog()!
}

describe('Search Everywhere in /code', () => {
  test('maintained results sit beside the local text hits, with their evidence', async () => {
    const dialog = await picker('fresh')
    await waitFor(() => dialog.querySelector('[data-result-kind="maintained"]'))
    expect(dialog.querySelector('[data-result-kind="text"]')).not.toBeNull()
    expect(
      dialog.querySelectorAll('[data-result-kind="evidence"]'),
    ).toHaveLength(2)
    expect(
      dialog
        .querySelector('[data-provider="maintained"]')
        ?.getAttribute('data-provider-state'),
    ).toBe('done')
  })

  test('one provider refused: its failure is shown where it is, with no rows, and the text hits stay usable (IDE-015)', async () => {
    const dialog = await picker('refused')
    const maintained = dialog.querySelector('[data-provider="maintained"]')!
    expect(maintained.getAttribute('data-provider-state')).toBe('failed')
    expect(maintained.getAttribute('role')).toBe('alert')
    expect(maintained.textContent).toContain('dependency_watch_not_in_scope')
    expect(dialog.querySelector('[data-result-kind="maintained"]')).toBeNull()
    expect(dialog.querySelector('[data-result-kind="evidence"]')).toBeNull()
    expect(dialog.querySelector('[data-result-kind="text"]')).not.toBeNull()
    expect(
      dialog
        .querySelector('[data-provider="text"]')
        ?.getAttribute('data-provider-state'),
    ).toBe('done')
  })

  test('opening the maintained result reveals its file in the shared Editor and closes the picker', async () => {
    const asked: WorkbenchRevealTarget[] = []
    const original = useFollow.getState().requestReveal
    useFollow.setState({
      requestReveal: async (target) => {
        asked.push(target)
        return undefined
      },
    })
    try {
      const dialog = await picker('fresh')
      const item = await waitFor(() =>
        dialog.querySelector<HTMLElement>('[data-result-kind="maintained"]'),
      )
      await act(async () => item.click())
      await waitFor(() => (asked.length > 0 ? true : undefined))
      expect(asked[0]).toMatchObject({
        kind: 'file',
        workspaceId: WORKSPACE,
        path: WATCH_PATH,
      })
      expect(useSearchEverywhere.getState().open).toBe(false)
    } finally {
      useFollow.setState({ requestReveal: original })
    }
  })
})
