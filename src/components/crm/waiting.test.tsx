import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
// First: the change card sits on an import cycle that only loads from this side.
import {
  MemoryIndex,
  mountWithRouter,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'
import { BeliefChangeCard } from './belief-change-part'
import { decodeBeliefChangePart } from './belief-model'
import { CorrectionQuestion, askAboutCorrection } from './field-belief'
import { releaseAll } from './held-state'
import { clearReceipts } from './review-decisions'
import type { StubbedRequest } from './memory-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  clearReceipts()
  await cleanup()
  window.fetch = realFetch
  releaseAll()
})

const MESSAGE =
  'This waits in Review. Answer it from Theorem signed in as yourself. Nothing has changed yet.'

/** The contract's 202: nothing happened, so there is no receipt. */
const waits = (action: string) =>
  Response.json(
    {
      waiting: { action, askedAt: '2026-12-28T10:00:00Z' },
      reason: 'not_the_persons_client',
      message: MESSAGE,
      staleDraftIds: [],
    },
    { status: 202 },
  )

const belief = sampleAssessment({
  issueKey: 'issue:cpp',
  revision: 4,
  displayValue: 'C++',
  value: 'C++',
  crmFieldRef: undefined,
})

const question = {
  issueKey: 'issue:cpp',
  prompt: 'Do you prefer C++?',
  evidenceSummary: 'Seen in 12 sessions',
  consequenceScore: 0.9,
  affectedDecisionsCount: 2,
  whyNow: 'New project',
  options: ['confirm', 'dislike', 'skip'],
  currentAssessment: belief,
}

/** A server whose `decide` answers as `decided` says, over one question. */
const server = (decided: (request: StubbedRequest) => Response | object) =>
  stubTheorem((request) => {
    const { url } = request
    if (url.pathname === '/api/memory/v1/reviews') return { items: [question] }
    if (url.pathname.includes('/explain/')) return belief
    if (url.pathname.endsWith('/decide')) return decided(request)
    return undefined
  })

const decisions = (seen: StubbedRequest[]) =>
  seen.filter((r) => r.url.pathname.endsWith('/decide'))

const review = (path?: string) =>
  mountWithRouter(() => <MemoryIndex view="default:review" />, path)

const menuItem = (name: string) =>
  waitFor(() =>
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (node) => node.textContent === name,
    ),
  )

/** Said, and nowhere said to have been done. */
function saidItWaits() {
  expect(document.body.textContent).toContain(MESSAGE)
  expect(buttonNamed(document.body, 'Undo')).toBeUndefined()
  expect(document.body.textContent).not.toContain('Saved.')
  expect(document.body.textContent).not.toContain('not_the_persons_client')
}

test('Forget from the menu that only waits keeps the dialog, says so and removes nothing', async () => {
  const seen = server(() => waits('forget'))
  const { container } = await review('/index?item=belief:issue%3Acpp')
  await click(
    await waitFor(() => container.querySelector('aside [aria-label="More"]')),
  )
  await click(await menuItem('Forget…'))
  const dialog = await waitFor(() =>
    document.querySelector<HTMLElement>('[role="dialog"]'),
  )
  await click(buttonNamed(dialog, 'Forget')!)
  await waitFor(() => dialog.textContent.includes(MESSAGE))
  expect(decisions(seen)[0]!.body).toMatchObject({
    action: 'forget',
    expectedRevision: 4,
  })
  saidItWaits()
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  // Asking again would only be the same request.
  expect(buttonNamed(dialog, 'Forget')!.disabled).toBe(true)
  expect(buttonNamed(dialog, 'Cancel')).toBeUndefined()
  expect(container.querySelector('aside')!.textContent).toContain('C++')
})

test('an answer in a review row that only waits is said on that row, with no Undo', async () => {
  const seen = server(() => waits('dislike'))
  const { container } = await review()
  await click(
    await waitFor(() =>
      container.querySelector('[aria-label^="Other answers"]'),
    ),
  )
  await click(await menuItem('I dislike it'))
  await waitFor(() => container.textContent.includes(MESSAGE))
  expect(decisions(seen)[0]!.body).toMatchObject({ action: 'dislike' })
  saidItWaits()
  // Not a failure: nothing to retry.
  expect(buttonNamed(container, 'Refresh')).toBeUndefined()
  expect(container.textContent).toContain('Do you prefer C++?')
})

test('an answer in the panel that only waits is said there', async () => {
  server(() => waits('dislike'))
  const { container } = await review('/index?item=belief:issue%3Acpp')
  const panel = await waitFor(() =>
    container.querySelector<HTMLElement>('aside'),
  )
  await click(await waitFor(() => buttonNamed(panel, 'I dislike it')))
  await waitFor(() => panel.textContent.includes(MESSAGE))
  saidItWaits()
})

test('Undo that only waits does not say the answer was taken back', async () => {
  const seen = server(({ body }) =>
    body?.action === 'revert'
      ? waits('revert')
      : {
          receipt: {
            receiptId: 'rcpt:1',
            issueKey: 'issue:cpp',
            summary: 'You confirmed C++.',
          },
          staleDraftIds: [],
        },
  )
  const { container } = await review()
  await click(await waitFor(() => buttonNamed(container, 'Yes')))
  await click(await waitFor(() => buttonNamed(document.body, 'Undo')))
  await waitFor(() => document.body.textContent.includes(MESSAGE))
  expect(decisions(seen)[1]!.body).toMatchObject({
    action: 'revert',
    revertsReceiptId: 'rcpt:1',
  })
  await waitFor(() => !buttonNamed(document.body, 'Undo'))
})

test("the chat's change card says a correction waits and keeps offering nothing as done", async () => {
  const seen = server(() => waits('edit'))
  const entry = decodeBeliefChangePart({
    receiptId: 'rcpt:1',
    issueKey: 'issue:cpp',
    holder: 'theorem',
    subjectId: 'person:me',
    predicate: 'language',
    category: 'corrected',
    summary: 'Language changed.',
    priorValue: 'C',
    nextValue: 'C++',
    recordedAt: '2026-12-20T10:00:00Z',
    staleDraftIds: [],
    affectedCount: 0,
    effectiveAssumed: true,
  })!
  const { container } = await mountWithRouter(() => (
    <BeliefChangeCard entry={entry} />
  ))
  await click(await waitFor(() => buttonNamed(container, 'It was always C++')))
  await waitFor(() => container.textContent.includes(MESSAGE))
  expect(decisions(seen)).toHaveLength(1)
  saidItWaits()
})

test("a field's correction that waits is not reported as saved", async () => {
  server(() => waits('edit'))
  askAboutCorrection('person:noor', 'seats', { belief, value: 8 })
  const { container } = await mountWithRouter(() => (
    <CorrectionQuestion recordId="person:noor" fieldKey="seats" />
  ))
  await click(await waitFor(() => buttonNamed(container, 'It was always this')))
  await waitFor(() => container.textContent.includes(MESSAGE))
  saidItWaits()
})

for (const [shape, body] of [
  ['an empty body', {}],
  [
    'a body this app does not know',
    { queued: true, receipt: { receiptId: 'rcpt:9' } },
  ],
] as const)
  test(`a 202 with ${shape} is not done either`, async () => {
    server(() => Response.json(body, { status: 202 }))
    const { container } = await review()
    await click(await waitFor(() => buttonNamed(container, 'Yes')))
    await waitFor(() =>
      container.textContent.includes(
        'This is waiting for your answer in Review.',
      ),
    )
    expect(buttonNamed(document.body, 'Undo')).toBeUndefined()
  })
