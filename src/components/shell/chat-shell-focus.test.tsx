// SOURCING: bun:test over chat-shell's collapsed-sidebar slot and its focus
// hand-off in happy-dom. No backend is running.
import { afterEach, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import {
  choosesPlace,
  SidebarSlot,
  SidebarVisible,
  isShellControlVisible,
  transferCollapsedNavigationFocus,
} from './chat-shell'

afterEach(async () => {
  await cleanup()
})

/** The navigation the split mounts into its slot (placeSidebar does this). */
function navigation(label: string) {
  const nav = document.createElement('div')
  nav.dataset.appearancePart = 'navigation'
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('aria-label', label)
  nav.append(button)
  return { nav, button }
}

test('a collapsed sidebar slot is hidden and inert, and focus moves to Open sidebar', async () => {
  let setVisible!: (value: boolean) => void
  function Harness() {
    const [visible, update] = useState(true)
    setVisible = update
    return (
      <div className="appearance-shell">
        {!visible && (
          <header>
            <button type="button" aria-label="Open sidebar">
              Open sidebar
            </button>
          </header>
        )}
        <SidebarVisible.Provider value={visible}>
          <SidebarSlot />
        </SidebarVisible.Provider>
      </div>
    )
  }

  const { container } = await render(<Harness />)
  const slot = container.querySelector<HTMLDivElement>('[data-sidebar-slot]')!
  const { nav, button } = navigation('Workspace options')
  slot.append(nav)

  button.focus()
  expect(slot.hidden).toBe(false)
  expect(slot.hasAttribute('inert')).toBe(false)
  expect(document.activeElement).toBe(button)
  expect(isShellControlVisible(button)).toBe(true)

  await act(async () => setVisible(false))

  const openSidebar = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Open sidebar"]',
  )!
  expect(slot.hidden).toBe(true)
  expect(slot.hasAttribute('inert')).toBe(true)
  expect(isShellControlVisible(button)).toBe(false)
  expect(isShellControlVisible(openSidebar)).toBe(true)

  // Desktop collapse: the sidebar is not visible, with or without an overlay.
  const target = transferCollapsedNavigationFocus(
    container.querySelector('.appearance-shell'),
    { element: button, inShell: true },
    false,
  )
  expect(target).toBe(openSidebar)
  expect(document.activeElement).toBe(openSidebar)
})

test('a sidebar slot with no provider stays visible and interactive', async () => {
  const { container } = await render(<SidebarSlot />)
  const slot = container.querySelector<HTMLDivElement>('[data-sidebar-slot]')!
  const { nav, button } = navigation('Drawer nav')
  slot.append(nav)
  expect(slot.hidden).toBe(false)
  expect(slot.hasAttribute('inert')).toBe(false)
  expect(isShellControlVisible(button)).toBe(true)
})

test('collapsing navigation prefers the visible control with the same label', async () => {
  const { container } = await render(
    <div className="appearance-shell">
      <header>
        <button type="button" aria-label="Open sidebar">
          Open sidebar
        </button>
        <button type="button" aria-label="New chat">
          New chat
        </button>
      </header>
      <SidebarVisible.Provider value={false}>
        <SidebarSlot />
      </SidebarVisible.Provider>
    </div>,
  )
  const slot = container.querySelector<HTMLDivElement>('[data-sidebar-slot]')!
  const { nav, button: hiddenNewChat } = navigation('New chat')
  slot.append(nav)
  const visibleNewChat = container.querySelector<HTMLButtonElement>(
    'header button[aria-label="New chat"]',
  )!
  document.body.focus()

  const target = transferCollapsedNavigationFocus(
    container.querySelector('.appearance-shell'),
    { element: hiddenNewChat, inShell: true },
    false,
  )
  expect(target).toBe(visibleNewChat)
  expect(document.activeElement).toBe(visibleNewChat)
})

test('collapsing navigation leaves focus on a visible control outside it', async () => {
  const { container } = await render(
    <div className="appearance-shell">
      <header>
        <button type="button" aria-label="Open sidebar">
          Open sidebar
        </button>
      </header>
      <SidebarVisible.Provider value={false}>
        <SidebarSlot />
      </SidebarVisible.Provider>
      <div data-appearance-part="main">
        <button type="button" aria-label="Send message">
          Send
        </button>
      </div>
    </div>,
  )
  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send message"]',
  )!
  send.focus()

  const target = transferCollapsedNavigationFocus(
    container.querySelector('.appearance-shell'),
    { element: send, inShell: true },
    false,
  )
  expect(target).toBeNull()
  expect(document.activeElement).toBe(send)
})

test('an expanded sidebar keeps focus on its navigation', async () => {
  const { container } = await render(
    <div className="appearance-shell">
      <SidebarVisible.Provider value={true}>
        <SidebarSlot />
      </SidebarVisible.Provider>
    </div>,
  )
  const slot = container.querySelector<HTMLDivElement>('[data-sidebar-slot]')!
  const { nav, button } = navigation('Workspace options')
  slot.append(nav)
  button.focus()

  const target = transferCollapsedNavigationFocus(
    container.querySelector('.appearance-shell'),
    { element: button, inShell: true },
    true,
  )
  expect(target).toBeNull()
  expect(document.activeElement).toBe(button)
})

test('choosing where the person already is counts as a choice, so the drawer closes', async () => {
  const { container } = await render(
    <div>
      <button type="button" aria-current="page">
        <span id="current">Everything</span>
      </button>
      <a href="/settings">
        <span id="link">Settings</span>
      </a>
      <button type="button" id="other">
        More
      </button>
    </div>,
  )
  const chosen = (id: string) =>
    choosesPlace(container.querySelector(`#${id}`)!)
  expect(chosen('current')).toBe(true)
  expect(chosen('link')).toBe(true)
  expect(chosen('other')).toBe(false)
})
