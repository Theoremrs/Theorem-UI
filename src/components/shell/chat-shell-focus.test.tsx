// SOURCING: bun:test over chat-shell's collapsed-sidebar slot and its focus
// hand-off in happy-dom. No backend is running.
import { afterEach, expect, test } from 'bun:test'
import { act, useLayoutEffect, useRef, useState } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import {
  ShellWorkbenchHost,
  SidebarSlot,
  SidebarVisible,
  isShellControlVisible,
  transferCollapsedNavigationFocus,
} from './chat-shell'
import { useShell } from './shell-state'
import { WORKBENCH_LABEL } from '@/components/workbench/label'
import { useWorkbenchPersonOpenFocus } from '@/components/workbench/workbench'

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

test('ShellWorkbenchHost keeps one empty polite live region before first mount, fills it after agent mount, and focuses on a later person open', async () => {
  const previous = useShell.getState()
  const seenFocus: Array<{ shown?: boolean; focusOnMount?: boolean }> = []
  const observed: { statusAtFirstMount: string | null } = {
    statusAtFirstMount: null,
  }

  function FakeWorkbench({
    shown = true,
    focusOnMount = true,
  }: {
    projectId: string
    shown?: boolean
    companion?: boolean
    immersive?: boolean
    focusOnMount?: boolean
  }) {
    const input = useRef<HTMLTextAreaElement>(null)
    seenFocus.push({ shown, focusOnMount })
    useLayoutEffect(() => {
      if (observed.statusAtFirstMount === null) {
        observed.statusAtFirstMount =
          document.querySelector('[role="status"][aria-live="polite"]')
            ?.textContent ?? null
      }
    }, [])
    useWorkbenchPersonOpenFocus(input, true, shown, focusOnMount)
    return (
      <div data-terminal-type="">
        <textarea ref={input} aria-label="Workbench terminal input" />
      </div>
    )
  }

  function Harness() {
    const workbench = useShell((s) => s.workbench)
    const placement = workbench === 'closed' ? undefined : workbench
    const [workbenchMounted, setWorkbenchMounted] = useState(
      placement !== undefined,
    )
    if (placement !== undefined && !workbenchMounted) {
      setWorkbenchMounted(true)
    }
    const [frame, setFrame] = useState<HTMLDivElement | null>(null)
    return (
      <div ref={setFrame}>
        <button type="button" aria-label="Chat action">
          Chat action
        </button>
        <ShellWorkbenchHost
          mounted={workbenchMounted}
          projectId="p1"
          placement={placement}
          frame={frame}
          WorkbenchView={FakeWorkbench}
        />
      </div>
    )
  }

  try {
    useShell.setState({ workbench: 'closed', workbenchOpenedByAgent: false })
    const { container } = await render(<Harness />)
    const chatButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Chat action"]',
    )!
    chatButton.focus()
    expect(document.activeElement).toBe(chatButton)

    // Before first open: workbench is not mounted, and one empty live region is already in the DOM.
    expect(
      container.querySelector(
        `[role="region"][aria-label="${WORKBENCH_LABEL}"]`,
      ),
    ).toBeNull()
    const statusBefore = container.querySelector(
      '[role="status"][aria-live="polite"]',
    )
    if (!statusBefore) throw new Error('expected polite status live region')
    expect(statusBefore.textContent).toBe('')

    // 1. Agent opens the workbench for the first time (workbenchMounted: false -> true):
    // the pre-existing live region stays empty during mount commit, fills after mount,
    // focusOnMount is false, and focus stays on the chat control.
    await act(async () => {
      useShell.getState().openWorkbenchForAgent('side')
    })
    const region = container.querySelector(
      `[role="region"][aria-label="${WORKBENCH_LABEL}"]`,
    )
    expect(region).not.toBeNull()
    const statuses = container.querySelectorAll(
      '[role="status"][aria-live="polite"]',
    )
    expect(statuses.length).toBe(1)
    expect(statuses[0]).toBe(statusBefore)
    expect(observed.statusAtFirstMount).toBe('')
    expect(statusBefore.textContent).toBe(`${WORKBENCH_LABEL} opened by agent.`)
    expect(seenFocus.at(-1)).toEqual({ shown: true, focusOnMount: false })
    expect(document.activeElement).toBe(chatButton)

    // 2. Person closes it, then opens it themselves later while still mounted:
    // announcement clears and the workbench input takes focus.
    await act(async () => {
      useShell.getState().setWorkbench('closed')
    })
    expect(statusBefore.textContent.trim()).toBe('')
    chatButton.focus()
    await act(async () => {
      useShell.getState().setWorkbench('side')
    })
    const wbInput = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Workbench terminal input"]',
    )!
    expect(seenFocus.at(-1)).toEqual({ shown: true, focusOnMount: true })
    expect(document.activeElement).toBe(wbInput)
    expect(statusBefore.textContent.trim()).toBe('')
  } finally {
    await cleanup()
    useShell.setState(previous, true)
  }
})
