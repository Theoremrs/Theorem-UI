import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { buttonNamed, cleanup, click, waitFor } from '../../../test/blocks/render'
import { BeliefChangeCard } from './belief-change-part'
import { decodeBeliefChangePart } from './belief-model'
import { releaseAll } from './held-state'
import { mountWithRouter, sampleAssessment, stubTheorem } from './memory-test-kit'

const page = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  releaseAll()
})

const change = {
  receiptId: 'rcpt:1',
  issueKey: 'issue:pm',
  holder: 'theorem',
  subjectId: 'person:me',
  predicate: 'package_manager',
  category: 'corrected',
  summary: 'Package manager changed.',
  priorValue: 'pnpm',
  nextValue: 'bun',
  validFrom: '2026-12-20T00:00:00Z',
  recordedAt: '2026-12-20T10:00:00Z',
  staleDraftIds: [],
  affectedCount: 0,
}

const show = async (extra: object) => {
  const entry = decodeBeliefChangePart({ ...change, ...extra })!
  return mountWithRouter(() => <BeliefChangeCard entry={entry} />)
}

test('the server names the field, and an ordinary change offers nothing more', async () => {
  const { container } = await show({ predicateLabel: 'Package tool' })
  expect(container.textContent).toContain('Package tool')
  expect(container.textContent).not.toContain('Counted as a change')
  await cleanup()
  const without = await show({})
  expect(without.container.textContent).toContain('Package manager')
})

test('a change the server assumed says so, and can be said to have always been the new value', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment({ issueKey: 'issue:pm', revision: 9 })
      : url.pathname.endsWith('/decide')
        ? { receipt: { receiptId: 'rcpt:2', issueKey: 'issue:pm', summary: 'Corrected.' } }
        : undefined,
  )
  const { container } = await show({ effectiveAssumed: true })
  expect(container.textContent).toContain('Counted as a change on Dec 20')
  await click(buttonNamed(container, 'It was always bun')!)
  await waitFor(() => seen.some((r) => r.url.pathname.endsWith('/decide')))
  expect(seen.find((r) => r.url.pathname.endsWith('/decide'))!.body).toMatchObject({
    action: 'edit',
    effectiveMode: 'correction',
    newValue: 'bun',
    expectedRevision: 9,
  })
})
