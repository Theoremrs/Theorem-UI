// SOURCING: bun:test over chat-shell's collapsed-sidebar slot and its focus
// hand-off in happy-dom. No backend is running.
import { afterEach, expect, test } from 'bun:test'
import { act, lazy, useLayoutEffect, useRef, useState } from 'react'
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

test('ShellWorkbenchHost keeps one polite live region through lazy load, announces once per closed-to-agent open, and stays silent on Activity close or already-open calls', async () => {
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
          document.querySelector('[role="status"], [aria-live]')?.textContent ??
          null
      }
    }, [])
    useWorkbenchPersonOpenFocus(input, true, shown, focusOnMount)
    return (
      <div data-terminal-type="">
        <textarea ref={input} aria-label="Workbench terminal input" />
      </div>
    )
  }

  let resolveLazy!: (mod: { default: typeof FakeWorkbench }) => void
  const LazyWorkbench = lazy(
    () =>
      new Promise<{ default: typeof FakeWorkbench }>((resolve) => {
        resolveLazy = resolve
      }),
  )

  let setActivitySlot!: (
    slot: { host: HTMLDivElement; shown: boolean } | null,
  ) => void
  let setHidePlacement!: (hide: boolean) => void

  function Harness() {
    const workbench = useShell((s) => s.workbench)
    const [hidePlacement, updateHidePlacement] = useState(false)
    setHidePlacement = updateHidePlacement
    const placement =
      workbench === 'closed' || hidePlacement ? undefined : workbench
    const [workbenchMounted, setWorkbenchMounted] = useState(
      placement !== undefined,
    )
    if (placement !== undefined && !workbenchMounted) {
      setWorkbenchMounted(true)
    }
    const [frame, setFrame] = useState<HTMLDivElement | null>(null)
    const [slot, updateSlot] = useState<{
      host: HTMLDivElement
      shown: boolean
    } | null>(null)
    setActivitySlot = updateSlot
    return (
      <div ref={setFrame}>
        <button type="button" aria-label="Chat action">
          Chat action
        </button>
        <ShellWorkbenchHost
          mounted={workbenchMounted}
          projectId="p1"
          placement={slot ? undefined : placement}
          frame={frame}
          activitySlot={slot}
          WorkbenchView={LazyWorkbench}
        />
      </div>
    )
  }

  try {
    useShell.setState({
      workbench: 'closed',
      workbenchOpenedByAgent: false,
      workbenchAgentOpenSeq: 0,
    })
    const { container } = await render(<Harness />)
    const chatButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Chat action"]',
    )!
    chatButton.focus()
    expect(document.activeElement).toBe(chatButton)

    // Before first open: workbench is not mounted, and exactly one empty live region exists.
    expect(
      container.querySelector(
        `[role="region"][aria-label="${WORKBENCH_LABEL}"]`,
      ),
    ).toBeNull()
    const liveRegions = () =>
      Array.from(container.querySelectorAll('[role="status"], [aria-live]'))
    expect(liveRegions().length).toBe(1)
    const statusBefore = liveRegions()[0]!
    expect(statusBefore.textContent).toBe('')

    // 1. Agent opens while the real lazy view is still pending: Suspense fallback keeps
    // its visible text ("Opening workspace…") without creating a second live region.
    await act(async () => {
      useShell.getState().openWorkbenchForAgent('side')
    })
    expect(container.textContent).toContain('Opening workspace…')
    expect(liveRegions().length).toBe(1)
    expect(liveRegions()[0]).toBe(statusBefore)
    expect(statusBefore.textContent).toBe('')

    // 2. Lazy view resolves and mounts: live region is empty during mount commit,
    // fills once after mount, focusOnMount is false, and focus stays on the chat control.
    await act(async () => {
      resolveLazy({ default: FakeWorkbench })
      await Promise.resolve()
    })
    const region = container.querySelector(
      `[role="region"][aria-label="${WORKBENCH_LABEL}"]`,
    )
    expect(region).not.toBeNull()
    expect(liveRegions().length).toBe(1)
    expect(liveRegions()[0]).toBe(statusBefore)
    expect(observed.statusAtFirstMount).toBe('')
    expect(statusBefore.textContent).toBe(`${WORKBENCH_LABEL} opened by agent.`)
    expect(seenFocus.at(-1)).toEqual({ shown: true, focusOnMount: false })
    expect(document.activeElement).toBe(chatButton)

    // 3. Activity opens and closes: closing Activity must not re-announce the prior open.
    const activityHost = document.createElement('div')
    container.append(activityHost)
    await act(async () => {
      setActivitySlot({ host: activityHost, shown: true })
    })
    expect(statusBefore.textContent).toBe('')
    await act(async () => {
      setActivitySlot(null)
    })
    expect(statusBefore.textContent).toBe('')

    // 4. Person closes it, then opens it themselves: announcement stays empty
    // and the workbench input takes focus.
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

    // 5. Agent calls openWorkbenchForAgent while it is already open: stays silent.
    await act(async () => {
      useShell.getState().openWorkbenchForAgent('side')
    })
    expect(statusBefore.textContent).toBe('')

    // 6. Agent opens while Activity is open (ChatShell passes placement=undefined),
    // then Activity closes: closing Activity still announces nothing.
    await act(async () => {
      useShell.getState().setWorkbench('closed')
      setActivitySlot({ host: activityHost, shown: true })
    })
    await act(async () => {
      useShell.getState().openWorkbenchForAgent('side')
    })
    expect(statusBefore.textContent).toBe('')
    await act(async () => {
      setActivitySlot(null)
    })
    expect(statusBefore.textContent).toBe('')

    // 7. Closed -> agent-open again announces once for the new transition.
    await act(async () => {
      useShell.getState().setWorkbench('closed')
    })
    await act(async () => {
      useShell.getState().openWorkbenchForAgent('full')
    })
    expect(liveRegions().length).toBe(1)
    expect(statusBefore.textContent).toBe(`${WORKBENCH_LABEL} opened by agent.`)

    // 8. Transiently hiding placement (full -> undefined -> full without Activity)
    // clears the announcement and does not re-announce when returning to full.
    await act(async () => {
      setHidePlacement(true)
    })
    expect(statusBefore.textContent).toBe('')
    await act(async () => {
      setHidePlacement(false)
    })
    expect(statusBefore.textContent).toBe('')
  } finally {
    await cleanup()
    useShell.setState(previous, true)
  }
})
