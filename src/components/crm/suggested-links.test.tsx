// SOURCING: bun:test rendering the CRM's record page, table and the Index's Suggested links view with React into happy-dom, inside a router that knows the Index's place (./test-harness); window.fetch is the in-memory fixture (./fixture), which answers relationSuggestions and decideRelationSuggestion as Theorem does
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import {
  RECORDS_HOME_VIEW_ID,
  SUGGESTED_LINKS_VIEW_ID,
} from '@/components/index/programs'
import {
  FIXTURE_TYPE,
  createFixtureServer,
  fixtureFetch,
  fixtureSuggestion,
} from './fixture'
import type { FixtureServer } from './fixture'
import { resetCrmWrites } from './queries'
import { SuggestedLinks } from './suggested-links'
import {
  IndexRecords,
  indexAt,
  itemOf,
  mountAt,
  pageAt,
  tableAt,
} from './test-harness'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

let server: FixtureServer
const realFetch = window.fetch
const serve = (options?: Parameters<typeof createFixtureServer>[0]) => {
  server = createFixtureServer(options)
  window.fetch = fixtureFetch(server)
}
beforeEach(() => {
  resetCrmWrites()
  serve({ suggestions: [fixtureSuggestion()] })
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

const AVERY = pageAt('person', 'person:avery')
const view = (path: string) => mountAt(path, () => <IndexRecords />)
const suggested = (root: ParentNode) =>
  root.querySelector<HTMLElement>('[data-suggested]')
const labelled = (root: ParentNode, label: string) =>
  root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
const unsaved = (root: ParentNode) =>
  root.querySelector<HTMLElement>(
    'section[aria-label="Changes that are not saved"]',
  )
const avery = () => server.state.nodes.find((n) => n.id === 'person:avery')!
const dispatch = (element: Element, event: Event) =>
  act(async () => {
    element.dispatchEvent(event)
  })

test('a guess waits in its field, lighter and dashed, until it is confirmed', async () => {
  const { container } = await view(AVERY)
  const chip = await waitFor(() => suggested(container))
  // It stands in for "Empty", and it is not the field's value yet.
  expect(chip.textContent).toContain('Kiln Street Studio')
  const button = labelled(
    chip,
    'Kiln Street Studio, suggested for Organization',
  )!
  expect(button.className).toContain('border-dashed')
  expect(button.getAttribute('title')).toBe(
    'Suggested from “Avery teaches at Kiln Street Studio.”. Double-click to confirm.',
  )
  expect(avery().properties.organization).toBeUndefined()
  // Nothing announces it: no alert, no count.
  expect(container.querySelector('[role="alert"]')).toBeNull()

  await click(labelled(chip, 'Confirm Kiln Street Studio for Organization')!)
  await waitFor(() => !suggested(container))
  expect(server.state.decisions).toEqual([
    { requestId: 'activity-request:avery-org', decision: 'accept' },
  ])
  expect(avery().properties.organization).toBe('org:kiln')
  // The record is read again and holds the link in its ordinary form.
  await waitFor(() =>
    [...container.querySelectorAll('[title="Kiln Street Studio"]')].some(
      (held) => !held.closest('[data-suggested]'),
    ),
  )
})

test('a double-click confirms, and nothing behind the guess opens', async () => {
  const { container } = await view(AVERY)
  const chip = await waitFor(() => suggested(container))
  const button = labelled(
    chip,
    'Kiln Street Studio, suggested for Organization',
  )!
  await dispatch(button, new MouseEvent('click', { bubbles: true }))
  await dispatch(button, new MouseEvent('dblclick', { bubbles: true }))
  await waitFor(() => !suggested(container))
  expect(server.state.decisions.map((d) => d.decision)).toEqual(['accept'])
  // The row's own editor stayed shut.
  expect(document.querySelector('[role="listbox"]')).toBeNull()
})

test('a rejected guess leaves and writes nothing to the record', async () => {
  const { container } = await view(AVERY)
  const chip = await waitFor(() => suggested(container))
  const version = avery().version
  await click(labelled(chip, 'Reject Kiln Street Studio for Organization')!)
  await waitFor(() => !suggested(container))
  expect(server.state.decisions).toEqual([
    { requestId: 'activity-request:avery-org', decision: 'decline' },
  ])
  expect(avery().properties.organization).toBeUndefined()
  expect(avery().version).toBe(version)
  await waitFor(() => container.textContent.includes('Empty'))
})

test('the context menu offers Confirm and Reject', async () => {
  const { container } = await view(AVERY)
  const chip = await waitFor(() => suggested(container))
  await dispatch(
    chip,
    new MouseEvent('contextmenu', { bubbles: true, clientX: 8, clientY: 8 }),
  )
  const items = await waitFor(() => {
    const found = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ]
    return found.length ? found : undefined
  })
  expect(items.map((item) => item.textContent)).toEqual(['Confirm', 'Reject'])
  const reject = items.find((item) => item.textContent === 'Reject')!
  await act(async () => reject.click())
  await waitFor(() => !suggested(container))
  expect(server.state.decisions.map((d) => d.decision)).toEqual(['decline'])
})

test('a guess the server refuses comes back with its reason', async () => {
  serve({
    suggestions: [fixtureSuggestion()],
    refuseDecision: {
      'activity-request:avery-org':
        "relation_review_unauthorized: confirming a suggestion for person:avery needs the record owner's write access to it",
    },
  })
  const { container } = await view(AVERY)
  const chip = await waitFor(() => suggested(container))
  await click(labelled(chip, 'Confirm Kiln Street Studio for Organization')!)
  const alert = await waitFor(() => unsaved(container))
  expect(alert.textContent).toContain(
    'Confirming Kiln Street Studio for Organization did not go through.',
  )
  expect(alert.textContent).toContain('needs the record owner')
  expect(avery().properties.organization).toBeUndefined()
  // The guess is back, marked, and the message outlived the chip that asked.
  const back = await waitFor(() => suggested(container))
  expect(
    labelled(back, 'Kiln Street Studio, suggested for Organization')!.title,
  ).toContain('needs the record owner')

  await click(
    labelled(
      container,
      'Dismiss the message about Kiln Street Studio for Organization',
    )!,
  )
  await waitFor(() => !unsaved(container))
  expect(suggested(container)).not.toBeNull()
})

test('a later success clears what a refusal said', async () => {
  const refuseDecision: Record<string, string> = {
    'activity-request:avery-org':
      'relation_review_contended: The record was busy.',
  }
  serve({ suggestions: [fixtureSuggestion()], refuseDecision })
  const { container } = await view(AVERY)
  const chip = await waitFor(() => suggested(container))
  await click(labelled(chip, 'Confirm Kiln Street Studio for Organization')!)
  await waitFor(() => unsaved(container))
  delete refuseDecision['activity-request:avery-org']
  const back = await waitFor(() => suggested(container))
  await click(labelled(back, 'Confirm Kiln Street Studio for Organization')!)
  await waitFor(() => avery().properties.organization)
  await waitFor(() => !suggested(container))
  expect(unsaved(container)).toBeNull()
})

test('each refusal announces itself, and dismissing one keeps focus', async () => {
  serve({
    suggestions: [
      fixtureSuggestion(),
      fixtureSuggestion({
        request_id: 'activity-request:sister-org',
        subject_id: 'tie:sister',
        object_type_id: FIXTURE_TYPE.relationship,
        field_key: 'to_organization',
        claim_text: 'Noor is the sister who runs Kiln Street Studio.',
      }),
    ],
    refuseDecision: {
      'activity-request:avery-org': 'relation_review_person_only: First.',
      'activity-request:sister-org': 'relation_review_person_only: Second.',
    },
  })
  const { container } = await mountAt(
    indexAt({ view: SUGGESTED_LINKS_VIEW_ID }),
    () => <SuggestedLinks />,
  )
  await waitFor(() => container.querySelectorAll('li').length === 2)
  const all = await waitFor(() =>
    [...container.querySelectorAll('label')].find(
      (label) => label.textContent === 'Select all',
    ),
  )
  await act(async () => all.click())
  await click(await waitFor(() => buttonNamed(container, 'Reject selected')))
  const alert = await waitFor(
    () => unsaved(container)?.querySelectorAll('li').length === 2,
  ).then(() => unsaved(container)!)
  // The block is not one live region: a new line is read alone.
  expect(alert.getAttribute('role')).toBeNull()
  const said = [...alert.querySelectorAll('[role="alert"]')].map(
    (line) => line.textContent,
  )
  expect(said).toHaveLength(2)
  expect(said[0]).toContain('First.')
  expect(said[0]).not.toContain('Second.')
  expect(said[1]).toContain('Second.')
  expect(said[1]).not.toContain('First.')

  const [first, second] = [
    ...alert.querySelectorAll<HTMLButtonElement>('li button'),
  ]
  await click(first!)
  await waitFor(() => unsaved(container)?.querySelectorAll('li').length === 1)
  expect(document.activeElement).toBe(second!)

  // The last one: focus goes to the guess it was about, which is back.
  await click(second!)
  await waitFor(() => !unsaved(container))
  expect(
    document.activeElement
      ?.closest('[data-suggested]')
      ?.getAttribute('data-suggested'),
  ).toBe('activity-request:sister-org')
})

test('a refusal that closes the guess is still said', async () => {
  serve({
    suggestions: [fixtureSuggestion()],
    refuseDecision: {
      'activity-request:avery-org':
        'record_owner_refused: The link was not made, so the suggestion was closed.',
    },
  })
  const { container } = await view(AVERY)
  const chip = await waitFor(() => suggested(container))
  server.state.suggestions = []
  await click(labelled(chip, 'Confirm Kiln Street Studio for Organization')!)
  await waitFor(() => unsaved(container))
  await waitFor(() => !suggested(container))
  expect(unsaved(container)!.textContent).toContain(
    'so the suggestion was closed.',
  )
  // With no line and no guess left, focus stays on the page.
  const around = unsaved(container)!.parentElement!.closest('section')!
  await click(
    labelled(
      container,
      'Dismiss the message about Kiln Street Studio for Organization',
    )!,
  )
  await waitFor(() => !unsaved(container))
  expect(document.activeElement).toBe(around)
})

test('a refused guess in a table is said above the table, by record', async () => {
  serve({
    suggestions: [fixtureSuggestion()],
    refuseDecision: {
      'activity-request:avery-org':
        'suggestion_already_accepted: Already held.',
    },
  })
  const { container } = await view(tableAt('person'))
  const chip = await waitFor(() => suggested(container))
  await click(labelled(chip, 'Reject Kiln Street Studio for Organization')!)
  const alert = await waitFor(() => unsaved(container))
  expect(alert.textContent).toContain('Avery Quinn: Rejecting')
  expect(alert.textContent).toContain('Already held.')
})

test('a server without suggested links shows the field as it always did', async () => {
  const fixture = fixtureFetch(server)
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body =
      input instanceof Request
        ? await input.clone().text()
        : String(init?.body ?? '')
    if (body.includes('relationSuggestions'))
      return Response.json({
        errors: [
          { message: 'Unknown field "relationSuggestions" on type "Query".' },
        ],
      })
    return fixture(input, init)
  }) as typeof fetch
  const { container } = await view(AVERY)
  await waitFor(() => container.textContent.includes('Avery Quinn'))
  await waitFor(() => container.textContent.includes('Empty'))
  expect(suggested(container)).toBeNull()
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

test('a table cell shows the guess beside the record it is for', async () => {
  const { container } = await view(tableAt('person'))
  const chip = await waitFor(() => suggested(container))
  const row = chip.closest('[role="row"]')!
  expect(row.textContent).toContain('Avery Quinn')
  // Inside the grid, the grid moves focus, not the tab key.
  expect(
    labelled(chip, 'Kiln Street Studio, suggested for Organization')!.tabIndex,
  ).toBe(-1)
})

test('the Index facet confirms or rejects several at once', async () => {
  serve({
    suggestions: [
      fixtureSuggestion(),
      fixtureSuggestion({
        request_id: 'activity-request:sister-org',
        subject_id: 'tie:sister',
        object_type_id: FIXTURE_TYPE.relationship,
        field_key: 'to_organization',
        claim_text: 'Noor is the sister who runs Kiln Street Studio.',
      }),
    ],
  })
  const { container } = await mountAt(
    indexAt({ view: SUGGESTED_LINKS_VIEW_ID }),
    () => <SuggestedLinks />,
  )
  await waitFor(() => container.querySelectorAll('li').length === 2)
  expect(container.textContent).toContain(
    '“Avery teaches at Kiln Street Studio.”',
  )
  // No count anywhere on the page.
  expect(container.textContent).not.toMatch(/\b2\b/)
  const all = await waitFor(() =>
    [...container.querySelectorAll('label')].find(
      (label) => label.textContent === 'Select all',
    ),
  )
  await act(async () => all.click())
  await click(await waitFor(() => buttonNamed(container, 'Reject selected')))
  await waitFor(() =>
    container.textContent.includes('Nothing is waiting to be linked.'),
  )
  expect(server.state.decisions.map((d) => d.decision)).toEqual([
    'decline',
    'decline',
  ])
  expect(server.state.suggestions).toEqual([])
})

test('a link the facet could not reject is named, and the rest are decided', async () => {
  serve({
    suggestions: [
      fixtureSuggestion(),
      fixtureSuggestion({
        request_id: 'activity-request:sister-org',
        subject_id: 'tie:sister',
        object_type_id: FIXTURE_TYPE.relationship,
        field_key: 'to_organization',
        claim_text: 'Noor is the sister who runs Kiln Street Studio.',
      }),
    ],
    refuseDecision: {
      'activity-request:avery-org':
        'relation_review_person_only: Sign in again to decide this.',
    },
  })
  const { container } = await mountAt(
    indexAt({ view: SUGGESTED_LINKS_VIEW_ID }),
    () => <SuggestedLinks />,
  )
  await waitFor(() => container.querySelectorAll('li').length === 2)
  const all = await waitFor(() =>
    [...container.querySelectorAll('label')].find(
      (label) => label.textContent === 'Select all',
    ),
  )
  await act(async () => all.click())
  await click(await waitFor(() => buttonNamed(container, 'Reject selected')))
  await waitFor(() => server.state.decisions.length === 2)
  const alert = await waitFor(() => unsaved(container))
  expect(alert.textContent).toContain('Avery Quinn: Rejecting')
  expect(alert.textContent).toContain('Sign in again to decide this.')
  expect(alert.querySelectorAll('li')).toHaveLength(1)
})

const AVERY_REFUSED = {
  'activity-request:avery-org': 'suggestion_already_accepted: Already held.',
}
const DISMISS = 'Dismiss the message about Kiln Street Studio for Organization'

test('dismissing in the record panel keeps focus there, so Escape still closes it', async () => {
  serve({
    suggestions: [fixtureSuggestion()],
    refuseDecision: AVERY_REFUSED,
  })
  const { container } = await view(
    indexAt({
      view: RECORDS_HOME_VIEW_ID,
      item: itemOf('person', 'person:avery'),
    }),
  )
  const chip = await waitFor(() => suggested(container))
  server.state.suggestions = []
  await click(labelled(chip, 'Confirm Kiln Street Studio for Organization')!)
  await waitFor(() => unsaved(container))
  await waitFor(() => !suggested(container))
  const panel = container.querySelector('aside')!
  await click(labelled(panel, DISMISS)!)
  await waitFor(() => !unsaved(container))
  expect(document.activeElement).toBe(panel)
  await dispatch(
    panel,
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  )
  await waitFor(() => !container.querySelector('aside'))
})

test('dismissing never sends focus to a chip in another tab', async () => {
  serve({
    suggestions: [fixtureSuggestion()],
    refuseDecision: AVERY_REFUSED,
  })
  // A background tab: mounted earlier in the document and out of sight.
  const tab = document.createElement('div')
  tab.style.visibility = 'hidden'
  tab.innerHTML =
    '<span data-suggested="activity-request:avery-org"><button>Kiln Street Studio</button></span>'
  document.body.prepend(tab)
  try {
    const { container } = await view(AVERY)
    const chip = await waitFor(() => suggested(container))
    await click(labelled(chip, 'Confirm Kiln Street Studio for Organization')!)
    await waitFor(() => unsaved(container))
    await waitFor(() => suggested(container))
    await click(labelled(container, DISMISS)!)
    await waitFor(() => !unsaved(container))
    expect(container.contains(document.activeElement)).toBe(true)
    expect(document.activeElement?.closest('[data-suggested]')).not.toBeNull()
  } finally {
    tab.remove()
  }
})

test('discarding an unsaved edit puts focus back on the field', async () => {
  const { container } = await view(AVERY)
  const edit = await waitFor(() => labelled(container, 'Edit Phone'))
  // The record moves on, so the edit is kept as one that is not saved.
  server.changeElsewhere('person:avery', { location: 'Elsewhere' })
  await click(edit)
  const input = await waitFor(() =>
    container.querySelector<HTMLInputElement>('input[aria-label="Phone"]'),
  )
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, '555 0100')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await dispatch(
    input,
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  const block = await waitFor(() => unsaved(container))
  await click(buttonNamed(block, 'Discard')!)
  await waitFor(() => !unsaved(container))
  expect(document.activeElement).toBe(labelled(container, 'Edit Phone'))
})

test('SuggestedLink and SuggestedLinks spell out hidden characters in title, quoted sentence, title attr, and aria-label, and keep the full sentence unwrapped', async () => {
  const tricky = fixtureSuggestion({
    request_id: 'activity-request:tricky',
    suggested: {
      id: 'org:tricky',
      object_type_id: FIXTURE_TYPE.organization,
      label: 'Kiln\u202EStudio',
    },
    claim_text:
      'Avery works\u200Bat Kiln\u202EStudio every week with full details visible.',
  })
  serve({ suggestions: [tricky] })
  const { container } = await mountAt(
    indexAt({ view: SUGGESTED_LINKS_VIEW_ID }),
    () => <SuggestedLinks />,
  )
  const chip = await waitFor(() => suggested(container))
  const chipBtn = labelled(
    chip,
    'Kiln⟨U+202E⟩Studio, suggested for Organization',
  )!
  expect(chipBtn).not.toBeNull()
  expect(chipBtn.textContent).toContain('Kiln⟨U+202E⟩Studio')
  expect(chipBtn.getAttribute('title')).toBe(
    'Suggested from “Avery works⟨U+200B⟩at Kiln⟨U+202E⟩Studio every week with full details visible.”. Double-click to confirm.',
  )
  expect(
    labelled(chip, 'Confirm Kiln⟨U+202E⟩Studio for Organization'),
  ).not.toBeNull()
  expect(
    labelled(chip, 'Reject Kiln⟨U+202E⟩Studio for Organization'),
  ).not.toBeNull()

  // The quoted sentence in SuggestedLinks is spelled out and wrapped (not truncated).
  const quote = [...container.querySelectorAll('li p')].find((p) =>
    p.textContent.includes('Avery works⟨U+200B⟩at Kiln⟨U+202E⟩Studio'),
  )!
  expect(quote).not.toBeNull()
  expect(quote.className).not.toContain('truncate')
  expect(quote.className).toContain('break-words')

  // Double-click still confirms.
  await dispatch(chipBtn, new MouseEvent('dblclick', { bubbles: true }))
  await waitFor(() => server.state.decisions.length === 1)
  expect(server.state.decisions[0]).toEqual({
    requestId: 'activity-request:tricky',
    decision: 'accept',
  })
})
