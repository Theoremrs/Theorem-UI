import { afterEach, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import { InlineArtifact } from './inline-artifact'
import { askAbout, useComposerReferences } from '@/components/chat/composer-references'
import { pinnedAppReference } from '@/lib/theorem/app-references'

afterEach(cleanup)
afterEach(() => { useComposerReferences.getState().take() })

function Counter() {
  const [value, setValue] = useState(0)
  return <button onClick={() => setValue((n) => n + 1)}>Value {value}</button>
}

test('an arriving live artifact leaves focus in the composer and is immediately usable', async () => {
  const composer = document.createElement('textarea')
  document.body.append(composer)
  composer.focus()
  try {
    const { container } = await render(
      <InlineArtifact title="Custom control"><Counter /></InlineArtifact>,
    )
    expect(document.activeElement).toBe(composer)
    expect(container.querySelector('dialog')?.open).toBe(true)
    expect(container.querySelector('[inert]')).toBeNull()
    await click(buttonNamed(container, 'Value 0')!)
    expect(buttonNamed(container, 'Value 1')).toBeDefined()
  } finally {
    composer.remove()
  }
})

test('expansion, streamed rerenders, and Escape preserve the authored component and its state', async () => {
  const view = (title: string) => (
    <InlineArtifact title={title}><Counter /><iframe title="Authored frame" /></InlineArtifact>
  )
  const { container, rerender } = await render(view('Custom control'))
  const dialog = container.querySelector('dialog')!
  const frame = container.querySelector('iframe')!
  await click(buttonNamed(container, 'Value 0')!)
  await click(buttonNamed(container, 'Expand')!)
  expect(dialog.dataset.layout).toBe('full')
  expect(buttonNamed(container, 'Collapse')?.getAttribute('aria-expanded')).toBe('true')
  await rerender(view('Updated answer title'))
  expect(dialog.getAttribute('aria-label')).toBe('Updated answer title')
  expect(buttonNamed(container, 'Value 1')).toBeDefined()
  expect(container.querySelector('iframe')).toBe(frame)

  const cancel = new Event('cancel', { cancelable: true })
  await act(() => { dialog.dispatchEvent(cancel) })
  expect(cancel.defaultPrevented).toBe(true)
  expect(dialog.open).toBe(true)
  expect(dialog.dataset.layout).toBe('inline')
  expect(document.activeElement).toBe(buttonNamed(container, 'Expand')!)
  expect(buttonNamed(container, 'Value 1')).toBeDefined()
  expect(container.querySelector('iframe')).toBe(frame)

  await click(buttonNamed(container, 'Expand')!)
  await click(buttonNamed(container, 'Collapse')!)
  expect(buttonNamed(container, 'Value 1')).toBeDefined()
  expect(container.querySelector('iframe')).toBe(frame)
})

test('Ask from a modal artifact collapses it before focusing the composer', async () => {
  const composer = document.createElement('div')
  composer.className = 'aui-composer-input'
  const input = document.createElement('div')
  input.className = 'theorem-composer-engine'
  input.setAttribute('data-appearance-part', 'editor-viewport')
  input.tabIndex = 0
  Object.defineProperty(input, 'checkVisibility', { value: () => true })
  composer.append(input)
  document.body.append(composer)
  try {
    const { container } = await render(
      <InlineArtifact title="Custom control" artifactId="custom" partId="part-1" current>
        <Counter />
        <button onClick={() => askAbout(pinnedAppReference({ documentId: 'custom', title: 'Custom control', position: '1' }))}>Ask</button>
      </InlineArtifact>,
    )
    const dialog = container.querySelector('dialog')!
    expect(dialog.getAttribute('data-face-thing')).toBe('artifact:custom')
    expect(buttonNamed(container, 'Expand')?.hasAttribute('data-face-opens')).toBe(true)
    await click(buttonNamed(container, 'Value 0')!)
    await click(buttonNamed(container, 'Expand')!)
    // This fallback is a modal dialog: while it is open it is the whole page,
    // so asking has to put it back before the composer it hides takes focus
    // (D3). A hosted App expands into the runtime host's workspace instead,
    // which stays open — see the test below.
    await click(buttonNamed(container, 'Ask')!)
    expect(dialog.dataset.layout).toBe('inline')
    expect(dialog.open).toBe(true)
    expect(buttonNamed(container, 'Value 1')).toBeDefined()
    expect(useComposerReferences.getState().references).toHaveLength(1)
    expect(document.activeElement).toBe(input)
  } finally {
    composer.remove()
  }
})

test('Ask keeps a hosted artifact’s workspace open while the composer takes focus (D3, AP-09)', async () => {
  const composer = document.createElement('div')
  composer.className = 'aui-composer-input'
  const input = document.createElement('div')
  input.className = 'theorem-composer-engine'
  input.setAttribute('data-appearance-part', 'editor-viewport')
  input.tabIndex = 0
  Object.defineProperty(input, 'checkVisibility', { value: () => true })
  composer.append(input)
  document.body.append(composer)
  try {
    // A hosted runtime owns the larger view, not this dialog: the answer stays
    // in the conversation, and the toggle asks the host.
    const { container } = await render(
      <InlineArtifact
        title="Custom control"
        artifactId="custom"
        partId="part-1"
        current
        expand={{ expanded: true, toggle: () => {} }}
      >
        <Counter />
        <button onClick={() => askAbout(pinnedAppReference({ documentId: 'custom', title: 'Custom control', position: '1' }))}>Ask</button>
      </InlineArtifact>,
    )
    await click(buttonNamed(container, 'Value 0')!)
    await click(buttonNamed(container, 'Ask')!)
    expect(useComposerReferences.getState().references).toHaveLength(1)
    // The person is asking about the scene they are looking at, and it stays.
    expect(container.querySelector('dialog')!.dataset.layout).toBe('inline')
    expect(buttonNamed(container, 'Expand')).toBeUndefined()
    expect(document.activeElement).toBe(input)
  } finally {
    composer.remove()
  }
})

test("a hosted App's answer keeps its own controls in the flow, where its frame cannot cover them (WP5 finding)", async () => {
  // A runtime host portals the App's frame into the stage, over the answer: a
  // floating icon row would be under that frame, so the pointer could not reach
  // Expand (the keyboard could). With a host drawing it, the row is a real line
  // and the frame starts below it; a view in place keeps the floating row the
  // chromeless study asked for.
  const hosted = await render(
    <InlineArtifact title="Hosted App" expand={{ expanded: false, toggle: () => {} }}>
      <iframe title="Authored frame" />
    </InlineArtifact>,
  )
  const floatingHosted = hosted.container.querySelector(':scope > dialog > [data-host-actions]')
  expect(floatingHosted).not.toBeNull()
  expect(floatingHosted!.hasAttribute('data-floating')).toBe(false)

  const inPlace = await render(
    <InlineArtifact title="App in place">
      <iframe title="Authored frame" />
    </InlineArtifact>,
  )
  const floatingInPlace = inPlace.container.querySelector(':scope > dialog > [data-host-actions]')
  expect(floatingInPlace!.hasAttribute('data-floating')).toBe(true)
})
