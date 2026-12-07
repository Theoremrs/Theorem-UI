// SOURCING: none — bun:test over happy-dom with the repo's render helpers (test/blocks/render); the note is primed into the query cache as the app's own notes are, so the deck reads and edits it as it would in the app
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { SlideDeck } from './slide-deck'
import { useSlidesPrefs } from './slides-state'

const MARKDOWN =
  '# Talk\n\n## One\nFirst.\n\n## Two\nSecond.\n\n## Three\nThird.\n'

const note = (markdown: string): Note =>
  ({
    documentId: 'doc:talk',
    title: 'Talk',
    markdown,
    savedMarkdown: markdown,
    editable: true,
    retired: false,
    documentKind: 'theorem.note',
  }) as unknown as Note

let client: QueryClient
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(noteKey('doc:talk'), note(MARKDOWN))
  useSlidesPrefs.setState({ editable: false, last: {} })
})
afterEach(cleanup)

async function present(exits: Array<[number, string | undefined]> = []) {
  const view = await render(
    <QueryClientProvider client={client}>
      <SlideDeck
        documentId="doc:talk"
        onExit={(slide, heading) => exits.push([slide, heading])}
      />
    </QueryClientProvider>,
  )
  const deck = await waitFor(() => view.container.querySelector('.reveal'))
  await waitFor(() => deck.querySelector('section.present'))
  return { view, deck: deck as HTMLElement }
}

// reveal.js reads the legacy keyCode.
const CODES: Record<string, number> = {
  ArrowLeft: 37,
  ArrowRight: 39,
  Escape: 27,
}
const key = (target: Element, name: string) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: name,
        keyCode: CODES[name],
        bubbles: true,
        cancelable: true,
      }),
    )
  })
const shown = (deck: HTMLElement) =>
  deck.querySelector('section.present')?.textContent ?? ''

test('three H2 sections and an intro are four slides; the arrow keys move between them', async () => {
  const { deck } = await present()
  expect(deck.querySelectorAll(':scope > .slides > section')).toHaveLength(4)
  expect(shown(deck)).toContain('Talk')
  await key(deck, 'ArrowRight')
  expect(shown(deck)).toContain('First.')
  await key(deck, 'ArrowRight')
  expect(shown(deck)).toContain('Second.')
  await key(deck, 'ArrowLeft')
  expect(shown(deck)).toContain('First.')
})

test('Escape leaves with the slide it was on, and the deck reopens there', async () => {
  const exits: Array<[number, string | undefined]> = []
  const first = await present(exits)
  await key(first.deck, 'ArrowRight')
  await key(first.deck, 'ArrowRight')
  await key(first.deck, 'Escape')
  expect(exits).toEqual([[2, 'Two']])
  await cleanup()
  const again = await present()
  await waitFor(() => shown(again.deck).includes('Second.'))
})

test('slides are read-only until the setting is on, then an edit on a slide is an edit of the note', async () => {
  const { view, deck } = await present()
  expect(deck.querySelector('textarea')).toBeNull()
  await act(async () => useSlidesPrefs.getState().setEditable(true))
  const field = await waitFor(() => deck.querySelector('textarea'))
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!
    set.call(field, '# Talk\n\nIntro, changed.')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(client.getQueryData<Note>(noteKey('doc:talk'))!.markdown).toBe(
    '# Talk\n\nIntro, changed.\n\n## One\nFirst.\n\n## Two\nSecond.\n\n## Three\nThird.\n',
  )
  void view
})
