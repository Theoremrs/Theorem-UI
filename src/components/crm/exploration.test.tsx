import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { useRouterState } from '@tanstack/react-router'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import { byLabel, mountWithRouter, stubTheorem } from './memory-test-kit'
import { memoryPanel } from './memory-panel'
import { useExplorations } from './exploration-store'
import { useCrmPanelItem, useMemoryNavigate } from './navigation'
import { ASK_ITEM_PREFIX } from '@/components/index/programs'

const clear = () => useExplorations.setState({ byId: {} })
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

beforeEach(clear)
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  clear()
})

const QUESTION = 'Which project changed my mind?'

function Probe() {
  const memory = useMemoryNavigate()
  const href = useRouterState({ select: (state) => state.location.href })
  const item = useCrmPanelItem(ASK_ITEM_PREFIX)
  return (
    <>
      <button type="button" onClick={() => memory.ask(QUESTION)}>
        Ask
      </button>
      <output>{href}</output>
      {item && memoryPanel(`${ASK_ITEM_PREFIX}${item}`, memory.close, () => {})}
    </>
  )
}

test('A1b: a question is opened by an opaque id, never written into the URL, and forgotten on close', async () => {
  const { container } = await mountWithRouter(() => <Probe />, '/index')
  await click(buttonNamed(container, 'Ask')!)
  const field = await waitFor(() => byLabel(container, 'Discovery question'))
  expect(field.value).toBe(QUESTION)
  const href = () =>
    decodeURIComponent(container.querySelector('output')!.textContent)
  expect(href()).toContain(ASK_ITEM_PREFIX)
  expect(href()).not.toContain('project')
  expect(Object.values(window.sessionStorage).join()).not.toContain('project')
  expect(Object.values(window.localStorage).join()).not.toContain('project')

  await click(container.querySelector('[aria-label^="Close"]')!)
  await waitFor(() => !byLabel(container, 'Discovery question'))
  expect(useExplorations.getState().byId).toEqual({})
})

test('A10: a source chip opens its quote, and a dependent conclusion opens by its key', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/discovery/query')
      ? {
          answer: 'You mostly review concisely.',
          kind: 'dependency_audit',
          missingContexts: [],
          citations: [
            {
              evidenceId: 'E9',
              quote: 'Keep it short, please',
              occurredAt: '2026-11-18',
            },
          ],
          counterexamples: [],
          rivalExplanations: [],
          dependentIssues: [
            {
              issueKey: 'issue:x',
              predicate: 'review_style',
              outcomeWithoutScope: 'lost_support',
            },
          ],
        }
      : undefined,
  )
  const { container } = await mountWithRouter(() => <Probe />, '/index')
  await click(buttonNamed(container, 'Ask')!)
  await waitFor(() => byLabel(container, 'Discovery question'))
  await click(buttonNamed(container.querySelector('aside')!, 'Ask')!)
  const chip = await waitFor(() =>
    container.querySelector('[aria-label="Sources"] button'),
  )
  expect(container.querySelector('blockquote')).toBeNull()
  await click(chip)
  expect(container.querySelector('blockquote')!.textContent).toContain(
    'Keep it short, please',
  )
  await click(buttonNamed(container, /Review style/)!)
  await waitFor(() =>
    decodeURIComponent(container.querySelector('output')!.textContent).includes(
      'belief:issue:x',
    ),
  )
})

test('a source chip does not repeat the quote, and links the chat only when the server names one', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/discovery/query')
      ? {
          answer: 'You mostly review concisely.',
          kind: 'dependency_audit',
          missingContexts: [],
          citations: [
            {
              evidenceId: 'E9',
              quote: 'Keep it short, please',
              occurredAt: '2026-11-18',
              source: { threadId: 'thread-7', label: 'Design review chat' },
            },
            {
              evidenceId: 'E10',
              quote: 'No preamble',
              occurredAt: '2026-11-19',
            },
          ],
          counterexamples: [],
          rivalExplanations: [],
          dependentIssues: [],
        }
      : undefined,
  )
  const { container } = await mountWithRouter(() => <Probe />, '/index')
  await click(buttonNamed(container, 'Ask')!)
  await waitFor(() => byLabel(container, 'Discovery question'))
  await click(buttonNamed(container.querySelector('aside')!, 'Ask')!)
  await waitFor(() => container.querySelector('[aria-label="Sources"] button'))
  const [named, unnamed] = container.querySelectorAll(
    '[aria-label="Sources"] button',
  )
  expect(named!.textContent).toContain('Design review chat')
  expect(named!.textContent).not.toContain('Keep it short')
  expect(unnamed!.textContent).toContain('Source 2')
  await click(named!)
  expect(container.querySelector('a[href="/c/thread-7"]')!.textContent).toBe(
    'Design review chat',
  )
  await click(unnamed!)
  expect(container.querySelector('blockquote')!.textContent).toContain(
    'No preamble',
  )
  expect(container.querySelector('a[href^="/c/"]')).toBeNull()
})
