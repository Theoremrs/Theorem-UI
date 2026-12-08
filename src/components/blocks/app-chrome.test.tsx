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

/**
 * The styles the page already had. CodeMirror mounts its own stylesheet in
 * <head> the first time an editor exists, and a copy of a page carries every
 * style the document holds (`snapshotHtml`), so one left behind changes what a
 * later suite reads: display.test.ts's copy gains the editor's rules.
 */
const preset = new Set(document.head.querySelectorAll('style'))

afterEach(cleanup)
afterEach(() => {
  for (const style of document.head.querySelectorAll('style'))
    if (!preset.has(style)) style.remove()
})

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

test('a filling holder floats what the App says over the frame it fills, in one stack (B2, D2)', async () => {
  const { container, compile } = await healthy()
  try {
    const trigger = await waitFor(() => triggerOf(container))
    const stack = trigger.closest<HTMLElement>('[data-slot="app-chrome"]')
    expect(stack).not.toBeNull()
    // Over the frame's rectangle, not in its flow, and above it: the frame
    // keeps the whole room, and every press the chrome does not take is the
    // frame's.
    expect(stack!.style.position).toBe('absolute')
    expect(stack!.style.zIndex).toBe('2')
    expect(stack!.style.pointerEvents).toBe('none')
    // What the stack has between its parts lets a press through; each part
    // standing over the frame takes its own. One rule, at the stack.
    expect(stack!.className).toContain('[&>*]:pointer-events-auto')
    // The host's own standing control keeps the start corner: the stack begins
    // after the width the stage publishes for it, so the two cannot cover each
    // other however wide the App's chrome gets.
    expect(stack!.style.insetInlineStart).toBe(
      'var(--artifact-host-chrome-inline-size, 0px)',
    )
    // The frame is what the stack stands over, not part of it: one sibling of
    // the other, the stack drawn after the frame's own box in paint order.
    const frame = await waitFor(() =>
      container.querySelector<HTMLElement>('[data-slot="block-frame"]'),
    )
    expect(frame.closest('[data-slot="app-chrome"]')).toBeNull()
    expect(stack!.nextElementSibling).toBe(frame)
    // The source editor is chrome too: opened from the menu, it is drawn in
    // the same stack, above the frame, where it can be reached and used.
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      )
    })
    const edit = await waitFor(() => itemNamed('Edit source'))
    await click(edit)
    const editor = await waitFor(() => container.querySelector('.cm-content'))
    expect(editor.closest('[data-slot="app-chrome"]')).toBe(stack)
    expect(buttonNamed(stack!, 'Save source')).toBeDefined()
    expect(buttonNamed(stack!, 'Cancel edit')).toBeDefined()
  } finally {
    compile.mockRestore()
  }
}, 30_000)

test('a filled App that needs the person keeps its row in that same stack (B2)', async () => {
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    (html) => originalHosted(html, esbuild),
  )
  try {
    const { container } = await render(
      <DocumentAppView
        app={await app()}
        initiallyRunning
        hosted
        // This result is of an older revision: the row stays in view (D4).
        // A panel fills its frame like the stage; on the expanded stage a newer
        // revision alone stays in the quiet menu, since a live App's own saves
        // advance it while the person works.
        pinnedPosition={0}
        presentation={{ mode: 'panel', room: room() }}
      />,
    )
    const row = await waitFor(() =>
      container.querySelector<HTMLElement>('[data-slot="app-toolbar"]'),
    )
    expect(row.textContent).toContain('Changed since this result')
    const stack = row.closest<HTMLElement>('[data-slot="app-chrome"]')
    expect(stack).not.toBeNull()
    expect(stack!.style.position).toBe('absolute')
    expect(buttonNamed(row, 'Edit source')).toBeDefined()
  } finally {
    compile.mockRestore()
  }
}, 30_000)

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
