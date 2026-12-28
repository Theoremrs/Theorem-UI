import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { AppAskConfirm } from './app-ask-confirm'

afterEach(cleanup)

async function prompt() {
  const sent: string[] = []
  const ask = (text: string) => (
    <AppAskConfirm
      pending={{ id: text, text, origin: { kind: 'app', name: 'Board' } }}
      onSend={() => sent.push(text)}
      onCancel={() => {}}
    />
  )
  const view = await render(ask('A'))
  const button = buttonNamed(view.container, 'Send')!
  const ready = () => waitFor(() => !button.hasAttribute('aria-disabled'))
  const dispatch = (event: Event, trusted = true) => {
    Object.defineProperty(event, 'isTrusted', { value: trusted })
    button.dispatchEvent(event)
    return !event.defaultPrevented
  }
  const pointer = (
    type: 'pointerdown' | 'pointerup' | 'pointercancel' | 'click',
    id?: number,
    trusted = true,
  ) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      detail: 1,
    })
    if (id !== undefined)
      Object.defineProperties(event, {
        pointerId: { value: id },
        pointerType: { value: id === 1 ? 'mouse' : 'touch' },
        isPrimary: { value: true },
      })
    dispatch(event, trusted)
  }
  return {
    sent,
    ready,
    dispatch,
    pointer,
    replace: () => view.rerender(ask('B')),
  }
}

test('cancelling a touch cannot clear a mouse press from an earlier request', async () => {
  const { sent, ready, pointer, replace } = await prompt()
  await ready()
  pointer('pointerdown', 1)
  await replace()
  await ready()
  await act(async () => {
    pointer('pointerdown', 2)
    pointer('pointercancel', 2)
    pointer('pointerup', 1)
    pointer('click', 1)
  })
  expect(sent).toEqual([])
})

test('an early mouse press stays blocked through a touch and its cancellation', async () => {
  const { sent, ready, pointer } = await prompt()
  pointer('pointerdown', 1)
  await ready()
  pointer('pointerdown', 2)
  pointer('pointercancel', 2)
  pointer('pointerup', 1)
  pointer('click', 1)
  expect(sent).toEqual([])
  pointer('click')
  expect(sent).toEqual(['A'])
})

test('a fresh touch can act alongside a held mouse without authorizing its release', async () => {
  const { sent, ready, pointer } = await prompt()
  pointer('pointerdown', 1)
  await ready()
  pointer('pointerdown', 2)
  pointer('pointerup', 2)
  pointer('click', 2)
  expect(sent).toEqual(['A'])
  pointer('pointerup', 1)
  pointer('click', 1)
  expect(sent).toEqual(['A'])
})

test('ambiguous clicks cannot consume a held press, even after a scripted release', async () => {
  const { sent, ready, pointer } = await prompt()
  pointer('pointerdown', 1)
  await ready()
  pointer('pointerup', 1, false)
  pointer('click')
  pointer('pointerdown', 2)
  pointer('pointerup', 2)
  pointer('click')
  pointer('click', 99)
  expect(sent).toEqual([])
  pointer('pointerup', 1)
  pointer('click', 99)
  pointer('click')
  expect(sent).toEqual([])
  pointer('click')
  expect(sent).toEqual(['A'])
})

test('rearming on page hide invalidates both primary pointers even on the same request', async () => {
  const { sent, ready, pointer } = await prompt()
  await ready()
  pointer('pointerdown', 1)
  pointer('pointerdown', 2)
  await act(async () => window.dispatchEvent(new Event('pagehide')))
  await act(async () => window.dispatchEvent(new Event('pageshow')))
  await ready()
  for (const id of [2, 1]) {
    pointer('pointerup', id)
    pointer('click', id)
  }
  expect(sent).toEqual([])
})

test('a new primary touch replaces a drag that ended off the button', async () => {
  const { sent, ready, pointer } = await prompt()
  pointer('pointerdown', 2)
  await ready()
  pointer('pointerdown', 3)
  pointer('pointerup', 3)
  pointer('click')
  expect(sent).toEqual(['A'])
})

test('only a trusted focusout ends a held Space press', async () => {
  const { sent, ready, dispatch } = await prompt()
  await ready()
  const space = (type: 'keydown' | 'keyup') =>
    dispatch(
      new KeyboardEvent(type, { key: ' ', bubbles: true, cancelable: true }),
    )
  for (const trusted of [false, true]) {
    space('keydown')
    dispatch(new FocusEvent('focusout', { bubbles: true }), trusted)
    const allowed = space('keyup')
    expect(allowed).toBe(!trusted)
    if (allowed) dispatch(new MouseEvent('click', { bubbles: true, detail: 0 }))
    expect(sent).toEqual(['A'])
  }
})
