// SOURCING: bun:test over the chrome policy of a hosted App (D4), with the App's
// own document fixture and the real page builder, as document-app.test.tsx
// mounts it.
import { afterEach, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import * as esbuild from 'esbuild-wasm'
import * as hosted from '@/lib/blocks/hosted-app'
import { serve } from '@/lib/blocks/sandbox/protocol'
import type {
  Presentation,
  SandboxMethods,
} from '@/lib/blocks/sandbox/protocol'
import { AppDocument } from '@/lib/theorem/apps'
import { connectAppFrame } from '../../../test/blocks/app-frame'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { DocumentAppView } from './document-app'

const originalHosted = hosted.hostedAppDocument
afterEach(cleanup)

/** The App this test draws, from its own document store. */
async function app() {
  const store = await appDocumentFixture()
  return new AppDocument('app-document', store.api, store.change)
}

/** The rectangle the holder gives the view: not an ancestor of the runtime. */
const room = () => document.createElement('div')

const triggerOf = (container: HTMLElement) =>
  container.querySelector<HTMLButtonElement>('button[aria-label="App actions"]')

/** A menu's items are its own role's, not buttons: base ui renders them so. */
const itemNamed = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-slot="menu-item"]')].find(
    (item) => item.textContent.trim() === name,
  )

const healthy = async () => {
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    (html) => originalHosted(html, esbuild),
  )
  const view = await render(
    <DocumentAppView
      app={await app()}
      initiallyRunning
      hosted
      presentation={{ mode: 'panel', room: room() }}
    />,
  )
  return { ...view, compile }
}

test('a healthy hosted App is one small menu, with no toolbar row and no status row (D4)', async () => {
  const { container, compile } = await healthy()
  try {
    const trigger = await waitFor(() => triggerOf(container))
    // Nothing of the old chrome is in the view at rest.
    expect(container.querySelector('[data-slot="app-toolbar"]')).toBeNull()
    expect(buttonNamed(container, 'Stop App')).toBeUndefined()
    expect(buttonNamed(container, 'Edit source')).toBeUndefined()
    // The one menu holds the same actions, and what is saved.
    await click(trigger)
    await waitFor(() => itemNamed('Stop App'))
    for (const name of ['Edit source', 'Ask about this App', 'Reload'])
      expect(itemNamed(name)).toBeDefined()
    const receipts = await waitFor(() =>
      document.querySelector('[data-slot="saved-receipts"]'),
    )
    for (const label of ['Content', 'Running state', 'This view'])
      expect(receipts.textContent).toContain(label)
    // The receipts are the menu's, under its own heading.
    expect(receipts.textContent).not.toContain('What’s saved')
    expect(document.body.textContent).toContain('What’s saved')
  } finally {
    compile.mockRestore()
  }
}, 20_000)

test('a stopped hosted App keeps its actions in view instead of behind the menu (D4)', async () => {
  const { container } = await render(
    <DocumentAppView
      app={await app()}
      hosted
      presentation={{ mode: 'panel', room: room() }}
    />,
  )
  const row = await waitFor(() =>
    container.querySelector('[data-slot="app-toolbar"]'),
  )
  expect(buttonNamed(row, 'Run App')).toBeDefined()
  expect(triggerOf(container)).toBeNull()
})

test('the menu opens from the keyboard and Escape returns to its trigger (D4)', async () => {
  const { container, compile } = await healthy()
  try {
    const trigger = await waitFor(() => triggerOf(container))
    // Tab reaches the trigger without opening anything.
    await act(async () => trigger.focus())
    expect(document.activeElement).toBe(trigger)
    expect(document.querySelector('[data-slot="menu-popup"]')).toBeNull()
    // ArrowDown opens it, onto the menu: the same key a button would take.
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
    })
    const popup = await waitFor(() =>
      document.querySelector('[data-slot="menu-popup"]'),
    )
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(popup.contains(document.activeElement)).toBe(true)
    // Arrow keys move between the items.
    const first = document.activeElement
    await act(async () => {
      popup.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
    })
    expect(document.activeElement).not.toBe(first)
    // Escape closes it and puts focus back on the trigger.
    await act(async () => {
      popup.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    await waitFor(() => !document.querySelector('[data-slot="menu-popup"]'))
    expect(document.activeElement).toBe(trigger)
  } finally {
    compile.mockRestore()
  }
}, 20_000)

test('a hosted App’s frame is told the holder’s mode and room on the wire (D1, D2, D5)', async () => {
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    (html) => originalHosted(html, esbuild),
  )
  // The holder's slot, with the height this test says the browser gave it.
  const held = room()
  const height = { value: 540 }
  Object.defineProperty(held, 'clientHeight', {
    get: () => height.value,
    configurable: true,
  })
  try {
    const { container } = await render(
      <DocumentAppView
        app={await app()}
        initiallyRunning
        hosted
        presentation={{ mode: 'panel', room: held }}
      />,
    )
    const frame = await connectAppFrame(container)
    const sent: Array<Presentation> = []
    serve<SandboxMethods, 'presentation.changed'>(
      frame.rpc,
      'presentation.changed',
      (params) => {
        sent.push(params)
        return null
      },
    )
    // The room the holder gave it, and the device's own ratio, on the wire.
    height.value = 500
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
    })
    await waitFor(() => sent.at(-1)?.height === 500)
    expect(sent.at(-1)).toMatchObject({
      mode: 'panel',
      height: 500,
      dpr: window.devicePixelRatio,
      visible: true,
    })
    frame.close()
  } finally {
    compile.mockRestore()
  }
}, 20_000)
