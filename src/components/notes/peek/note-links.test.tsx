// SOURCING: bun:test over React in happy-dom (test/workspace render); the workspace store's openFrom is replaced with a spy, so each assertion is what the link did, not what Dockview then did
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../../test/workspace'
import { useAnchors } from '../commands/anchors'
import { useNotesPrefs } from '../commands/notes-prefs'
import { useNotesWorkspace } from '../notes-workspace-state'
import { NoteLinks } from './note-links'
import { useModalAnchor } from './peek-layer'
import { usePeek } from './peek-state'

const opened: Array<{
  documentId: string
  modifiers: Record<string, unknown>
  from?: string
}> = []
const realOpenFrom = useNotesWorkspace.getState().openFrom

beforeEach(() => {
  opened.length = 0
  useNotesWorkspace.setState({
    openFrom: (documentId, modifiers, from) => {
      opened.push({ documentId, modifiers: { ...modifiers }, from })
    },
  })
  useNotesPrefs.setState({ peekOnHover: true, peekDelayMs: 15 })
})
afterEach(() => {
  cleanup()
  useNotesWorkspace.setState({ openFrom: realOpenFrom })
  usePeek.setState({ card: undefined, modal: undefined })
  useAnchors.setState({ pending: {} })
})

const pause = (ms: number) =>
  act(() => new Promise<void>((done) => setTimeout(done, ms)))

async function mount(extra = '') {
  await render(
    <NoteLinks paneId="note:here">
      <a
        className="note-link"
        data-note-link
        data-entry-id="doc:target"
        data-resolved="true"
        href="/notes/target#Intro"
      >
        Target
      </a>
      <a
        className="note-link"
        data-note-link
        data-entry-id="doc:nothing"
        data-resolved="false"
      >
        Nothing
      </a>
      {extra}
    </NoteLinks>,
  )
  return document.querySelector<HTMLAnchorElement>(
    'a[data-entry-id="doc:target"]',
  )!
}

const click = (el: Element, init: MouseEventInit = {}) =>
  act(() => {
    el.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
        ...init,
      }),
    )
  })
const pointer = (el: Element, type: string, init: PointerEventInit = {}) =>
  act(() => {
    el.dispatchEvent(
      new PointerEvent(type, { bubbles: true, cancelable: true, ...init }),
    )
  })

test('a click opens here; the pane and the anchor are passed on', async () => {
  const link = await mount()
  await click(link)
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatchObject({ documentId: 'target', from: 'note:here' })
  expect(opened[0]!.modifiers.metaKey).toBeFalsy()
  expect(useAnchors.getState().pending.target?.fragment).toBe('Intro')
})

test('modifiers reach the workspace, which maps them to a tab, a split or a window', async () => {
  const link = await mount()
  await click(link, { metaKey: true })
  await click(link, { metaKey: true, altKey: true })
  await click(link, { metaKey: true, altKey: true, shiftKey: true })
  expect(
    opened.map((o) => [
      o.modifiers.metaKey,
      o.modifiers.altKey,
      o.modifiers.shiftKey,
    ]),
  ).toEqual([
    [true, false, false],
    [true, true, false],
    [true, true, true],
  ])
})

test('a link to nothing yet is left to the editor', async () => {
  await mount()
  await click(document.querySelector('[data-entry-id="doc:nothing"]')!)
  expect(opened).toHaveLength(0)
})

test('resting on a link shows the peek card after the delay, and leaving cancels it', async () => {
  const link = await mount()
  await pointer(link, 'pointerover')
  expect(usePeek.getState().card).toBeUndefined()
  await pause(40)
  expect(usePeek.getState().card).toMatchObject({
    documentId: 'target',
    fragment: 'Intro',
  })
  usePeek.getState().hideCard()
  await pointer(link, 'pointerover')
  await pointer(link, 'pointerout', { relatedTarget: document.body })
  await pause(40)
  expect(usePeek.getState().card).toBeUndefined()
})

test('typing takes the peek card away, and a link drawn under a pointer that has not moved does not bring it back', async () => {
  const link = await mount()
  await pointer(link, 'pointerover', { clientX: 10, clientY: 10 })
  await pause(40)
  expect(usePeek.getState().card).toBeDefined()
  await act(() => {
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
  })
  expect(usePeek.getState().card).toBeUndefined()
  // The page draws the link again under the same, resting pointer (as it does after a block is picked from the `((` menu).
  await pointer(link, 'pointerout', { relatedTarget: document.body })
  await pointer(link, 'pointerover', { clientX: 10, clientY: 10 })
  await pause(40)
  expect(usePeek.getState().card).toBeUndefined()
  // The pointer is moved: the card is the person's again.
  await pointer(link, 'pointermove', { clientX: 14, clientY: 10 })
  await pause(40)
  expect(usePeek.getState().card).toBeDefined()
})

test('hover peek is a person setting: off shows nothing, the delay is honoured', async () => {
  const link = await mount()
  useNotesPrefs.setState({ peekOnHover: false })
  await pointer(link, 'pointerover')
  await pause(40)
  expect(usePeek.getState().card).toBeUndefined()
  await pointer(link, 'pointerout', { relatedTarget: document.body })
  useNotesPrefs.setState({ peekOnHover: true, peekDelayMs: 120 })
  await pointer(link, 'pointerover')
  await pause(40)
  expect(usePeek.getState().card).toBeUndefined()
  await pause(150)
  expect(usePeek.getState().card).toBeDefined()
})

test('a long press opens the modal, not the link, and Esc returns focus to the link', async () => {
  const link = await mount()
  await pointer(link, 'pointerdown', { button: 0, clientX: 5, clientY: 5 })
  await pause(560)
  expect(usePeek.getState().modal).toMatchObject({
    documentId: 'target',
    returnTo: link,
  })
  await pointer(link, 'pointerup')
  await click(link)
  expect(opened).toHaveLength(0)
  act(() => usePeek.getState().closeModal())
  await pause(5)
  expect(document.activeElement).toBe(link)
})

test('a short press is just a click', async () => {
  const link = await mount()
  await pointer(link, 'pointerdown', { button: 0 })
  await pointer(link, 'pointerup')
  await pause(560)
  expect(usePeek.getState().modal).toBeUndefined()
})

test('leaving the pane ends a hover wait and a long press', async () => {
  useNotesPrefs.setState({ peekOnHover: true, peekDelayMs: 40 })
  const link = await mount()
  await pointer(link, 'pointerover', { pointerType: 'mouse' })
  await pointer(link, 'pointerdown', { button: 0, clientX: 1, clientY: 1 })
  cleanup()
  await pause(600)
  expect(usePeek.getState().card).toBeUndefined()
  expect(usePeek.getState().modal).toBeUndefined()
})

test('the peek modal asks for the heading or block its link named, and lets go when it closes', async () => {
  function Modal() {
    useModalAnchor('target', 'Intro')
    return null
  }
  await render(<Modal />)
  expect(useAnchors.getState().pending.target?.fragment).toBe('Intro')
  cleanup()
  expect(useAnchors.getState().pending.target).toBeUndefined()
})
