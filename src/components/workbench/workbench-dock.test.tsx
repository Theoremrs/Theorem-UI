// SOURCING: none — bun:test over ./dock-geometry and ./workbench-dock, rendered into happy-dom through test/blocks/render with the real shell state; a stub stands in for the wasm workbench
import { afterEach, describe, expect, test } from 'bun:test'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, useState } from 'react'
import { useShell } from '@/components/shell/shell-state'
import {
  WORKBENCH_ACT,
  answerWorkbenchRequest,
  isPersonTypingOutsideWorkbench,
} from '@/lib/workbench/agent/operations'
import { dockMaxWidth, dockMinWidth } from './dock-geometry'
import type { Placement } from './placement'
import { WorkbenchDock } from './workbench-dock'
import { cleanup, click, render } from '../../../test/blocks/render'

test('the resize bounds keep the conversation minimum at a narrow viewport', () => {
  expect(dockMaxWidth(700)).toBe(280)
  expect(dockMinWidth(700)).toBe(280)
  expect(dockMaxWidth(1200)).toBe(780)
  expect(dockMinWidth(1200)).toBe(360)
  expect(dockMaxWidth(390)).toBe(0)
  expect(dockMinWidth(390)).toBe(0)
})

const initial = useShell.getState()
afterEach(async () => {
  await cleanup()
  useShell.setState(initial, true)
  localStorage.removeItem('theorem-ui:shell')
})

type View = { shown: boolean; companion: boolean; immersive: boolean }

/**
 * The shell's row as chat-shell draws it: the conversation column the
 * Workspace attaches to, and the Workspace, placed where the shell state says.
 */
function Shell({ seen }: { seen: (view: View) => void }) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const choice = useShell((s) => s.workbench)
  const placement: Placement | undefined =
    choice === undefined || choice === 'closed' ? undefined : choice
  return (
    <div ref={setFrame} data-testid="frame">
      <div data-workbench-anchor="" data-testid="conversation">
        conversation
      </div>
      <WorkbenchDock placement={placement} frame={frame}>
        {(view) => {
          seen(view)
          return <div data-testid="workspace">workspace</div>
        }}
      </WorkbenchDock>
    </div>
  )
}

const doubleClick = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })

const pointer = (
  target: EventTarget,
  type: string,
  options: PointerEventInit = {},
) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      pointerId: 11,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX: 100,
      clientY: 100,
      ...options,
    }),
  )

const mouse = (
  target: EventTarget,
  type: string,
  options: MouseEventInit = {},
) =>
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      button: 0,
      buttons: type === 'mouseup' ? 0 : 1,
      clientX: 100,
      clientY: 100,
      ...options,
    }),
  )

test('activity borrows the mounted workspace and returns the same view to its dock', async () => {
  let move!: (embedded: boolean) => void
  let seen: View | undefined
  function BorrowedShell() {
    const [slot, setSlot] = useState<HTMLDivElement | null>(null)
    const [embedded, setEmbedded] = useState(false)
    move = setEmbedded
    return (
      <>
        <div ref={setSlot} data-testid="activity-slot" />
        <WorkbenchDock
          placement="side"
          frame={null}
          activityHost={embedded ? slot : null}
          activityShown={embedded}
        >
          {(view) => {
            seen = view
            return <div data-testid="borrowed-workspace" />
          }}
        </WorkbenchDock>
      </>
    )
  }
  const { container } = await render(<BorrowedShell />)
  const slot = container.querySelector('[data-testid="activity-slot"]')!
  const dock = container.querySelector('[data-workbench-placement]')!
  const workspace = dock.querySelector('[data-testid="borrowed-workspace"]')!
  expect(workspace).not.toBeNull()
  await act(async () => move(true))
  expect(slot.querySelector('[data-testid="borrowed-workspace"]')).toBe(workspace)
  expect(seen).toEqual({ shown: true, companion: true, immersive: false })
  await act(async () => move(false))
  expect(dock.querySelector('[data-testid="borrowed-workspace"]')).toBe(workspace)
})

async function open(placement: Placement) {
  let view: View | undefined
  useShell.getState().setWorkbench(placement)
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <Shell seen={(next) => (view = next)} />,
    }),
    history: createMemoryHistory(),
  })
  await router.load()
  await render(<RouterProvider router={router} />)
  const by = (id: string) =>
    document.querySelector(`[data-testid="${id}"]`) as HTMLElement
  return {
    view: () => view,
    frame: by('frame'),
    conversation: by('conversation'),
    workspace: by('workspace'),
  }
}

describe('the Workspace is a drawer unless the person makes it part of the screen', () => {
  test('with no choice made, at the bottom it is a drawer that a double-click outside closes', async () => {
    const { conversation, workspace } = await open('bottom')
    expect(useShell.getState().workbenchAttachment).toBe('drawer')
    await doubleClick(workspace)
    expect(useShell.getState().workbench).toBe('bottom')
    await doubleClick(conversation)
    expect(useShell.getState().workbench).toBe('closed')
  })

  test('on the right it is a drawer as well, closed the same way', async () => {
    const { conversation } = await open('side')
    await doubleClick(conversation)
    expect(useShell.getState().workbench).toBe('closed')
  })

  test('drawers accompany the conversation without a second Theo composer', async () => {
    const drawer = await open('bottom')
    expect(drawer.view()).toEqual({ shown: true, companion: true, immersive: false })
    await cleanup()
    useShell.getState().setWorkbenchAttachment('docked')
    const docked = await open('side')
    expect(docked.view()).toEqual({ shown: true, companion: true, immersive: false })
  })

  test('as part of the screen it stays open on a double-click outside', async () => {
    useShell.getState().setWorkbenchAttachment('docked')
    const { conversation } = await open('side')
    await doubleClick(conversation)
    expect(useShell.getState().workbench).toBe('side')
  })

  test('Bottom overlays the frame while preserving the Right docking preference', async () => {
    useShell.getState().setWorkbenchAttachment('docked')
    const side = await open('side')
    const region = side.frame.querySelector('[data-workbench-placement]')!
    // Placement remains controlled by the shell's existing layout menu.
    await act(async () => useShell.getState().setWorkbench('bottom'))
    expect(region.getAttribute('data-workbench-attachment')).toBe('drawer')
    expect(region.classList.contains('absolute')).toBe(true)
    expect(side.view()).toEqual({ shown: true, companion: true, immersive: false })
    expect(useShell.getState().workbenchAttachment).toBe('docked')

    await act(async () => useShell.getState().setWorkbench('side'))
    expect(region.getAttribute('data-workbench-attachment')).toBe('docked')
    expect(side.view()).toEqual({ shown: true, companion: true, immersive: false })
  })
})

describe('the drawer keeps only its edge handle around the terminal', () => {
  for (const placement of ['side', 'bottom'] as const) {
    test(`${placement} has no extra workspace navigation bar`, async () => {
      const { frame } = await open(placement)
      expect(
        frame.querySelector('nav[aria-label="Workspace controls"]') === null,
      ).toBe(true)
    })

    test(`${placement} closes from its handle`, async () => {
      const { frame } = await open(placement)
      await click(frame.querySelector('[role="separator"]')!)
      expect(useShell.getState().workbench).toBe('closed')
    })

    test(
      placement + ' ignores a middle-button release while the primary is held',
      async () => {
        const { frame } = await open(placement)
        const handle = frame.querySelector('[role="separator"]')!

        await act(async () => {
          pointer(handle, 'pointerdown')
          mouse(handle, 'mousedown')
          // Anime's onRelease runs on this mouseup even though the primary is held.
          mouse(document, 'mouseup', { button: 1, buttons: 1 })
        })
        expect(useShell.getState().workbench).toBe(placement)

        await act(async () => {
          pointer(document, 'pointerup')
          mouse(document, 'mouseup')
        })
        expect(useShell.getState().workbench).toBe('closed')
      },
    )

    test(
      placement +
        ' closes on a stationary primary release, without a click event',
      async () => {
        const { frame } = await open(placement)
        const handle = frame.querySelector('[role="separator"]')!
        await act(async () => {
          pointer(handle, 'pointerdown')
          mouse(handle, 'mousedown')
          pointer(document, 'pointerup')
          mouse(document, 'mouseup')
        })
        expect(useShell.getState().workbench).toBe('closed')
      },
    )

    for (const move of [
      { name: 'horizontal', x: 112, y: 100 },
      { name: 'vertical', x: 100, y: 112 },
    ]) {
      test(
        placement +
          ' remains open after a ' +
          move.name +
          ' drag away and back',
        async () => {
          const { frame } = await open(placement)
          const handle = frame.querySelector('[role="separator"]')!
          await act(async () => {
            pointer(handle, 'pointerdown')
            mouse(handle, 'mousedown')
            pointer(document, 'pointermove', {
              button: -1,
              clientX: move.x,
              clientY: move.y,
            })
            mouse(document, 'mousemove', {
              button: -1,
              clientX: move.x,
              clientY: move.y,
            })
            pointer(document, 'pointermove', { button: -1 })
            mouse(document, 'mousemove', { button: -1 })
            pointer(document, 'pointerup')
            mouse(document, 'mouseup')
          })
          expect(useShell.getState().workbench).toBe(placement)
        },
      )
    }

    test(placement + ' ignores cancelled primary gestures', async () => {
      const { frame } = await open(placement)
      const handle = frame.querySelector('[role="separator"]')!
      await act(async () => {
        pointer(handle, 'pointerdown')
        mouse(handle, 'mousedown')
        pointer(document, 'pointercancel')
        mouse(document, 'mouseup')
      })
      expect(useShell.getState().workbench).toBe(placement)
    })

    test(
      placement + ' ignores a standalone nonprimary-button release',
      async () => {
        const { frame } = await open(placement)
        const handle = frame.querySelector('[role="separator"]')!
        await act(async () => {
          pointer(handle, 'pointerdown', { button: 1, buttons: 4 })
          mouse(handle, 'mousedown', { button: 1, buttons: 4 })
          pointer(document, 'pointerup', { button: 1, buttons: 0 })
          mouse(document, 'mouseup', { button: 1, buttons: 0 })
        })
        expect(useShell.getState().workbench).toBe(placement)
      },
    )

    for (const key of ['Enter', ' ']) {
      test(`${placement} handle closes with ${key === ' ' ? 'Space' : key}`, async () => {
        const { frame } = await open(placement)
        await act(async () => {
          frame.querySelector('[role="separator"]')!.dispatchEvent(
            new KeyboardEvent('keydown', {
              key,
              bubbles: true,
              cancelable: true,
            }),
          )
        })
        expect(useShell.getState().workbench).toBe('closed')
      })
    }
  }

  test('the handle still resizes with arrow keys', async () => {
    const { frame } = await open('side')
    const width = useShell.getState().sideWidth
    await act(async () => {
      frame.querySelector('[role="separator"]')!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowRight',
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    expect(useShell.getState().sideWidth).toBe(width - 16)
    expect(useShell.getState().workbench).toBe('side')
  })

  test('placement changes and closing keep the workspace mounted', async () => {
    const { workspace } = await open('side')
    for (const next of ['bottom', 'full', 'closed', 'side'] as const) {
      await act(async () => useShell.getState().setWorkbench(next))
      expect(
        document.querySelector('[data-testid="workspace"]') === workspace,
      ).toBe(true)
    }
  })

  test('the full workspace retains its conversation view', async () => {
    const { view, frame } = await open('full')
    expect(view()).toEqual({ shown: true, companion: false, immersive: true })
    expect(
      frame.querySelector('nav[aria-label="Workspace controls"]') === null,
    ).toBe(true)
  })

  test('the full workspace is immersive: no sheet, inset or shadow of its own', async () => {
    const { frame } = await open('full')
    const region = frame.querySelector('[data-workbench-placement="full"]')!
    for (const name of ['rounded-xl', 'bg-sheet', 'shadow-sheet'])
      expect(region.classList.contains(name)).toBe(false)
    expect(region.className).not.toContain('sheet-inset')
    // The seams' colour shows wherever the panes do not reach.
    expect((region as HTMLElement).style.background).not.toBe('')
  })

  test('the side drawer uses a static box-shadow backdrop and never places a CSS drop-shadow filter on the live workspace', async () => {
    const { frame, workspace } = await open('side')
    const region = frame.querySelector('[data-workbench-placement="side"]')!
    expect(region.className).not.toContain('filter-terminal-lift')
    expect(
      region.querySelector('[class*="filter-terminal-lift"]'),
    ).toBeNull()
    const backdrop = region.querySelector(
      '[aria-hidden="true"][class*="shadow-(--shadow-terminal-lift)"]',
    )
    expect(backdrop).not.toBeNull()
    expect(backdrop!.contains(workspace)).toBe(false)
    let ancestor: HTMLElement | null = workspace
    while (ancestor) {
      expect(ancestor.className).not.toContain('filter-terminal-lift')
      ancestor = ancestor.parentElement
    }
  })

  test('an agent opening the workbench full screen is refused while any control outside the workbench has focus', async () => {
    const { container } = await render(
      <div>
        <div data-appearance-part="sheet-frame">
          <textarea aria-label="Message input" />
          <button type="button" aria-label="Sidebar option">
            Sidebar option
          </button>
        </div>
        <div data-terminal-type="">
          <textarea aria-label="Workbench input" />
        </div>
      </div>,
    )
    const composer = container.querySelector<HTMLTextAreaElement>(
      '[aria-label="Message input"]',
    )!
    const sidebarButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Sidebar option"]',
    )!
    const workbenchInput = container.querySelector<HTMLTextAreaElement>(
      '[aria-label="Workbench input"]',
    )!

    for (const outside of [composer, sidebarButton]) {
      outside.focus()
      expect(isPersonTypingOutsideWorkbench()).toBe(true)
      const opened: string[] = []
      const answer = await answerWorkbenchRequest(
        {
          requestRef: 'req-dom-full',
          runId: 'run-1',
          expectedRevision: 1,
          operation: WORKBENCH_ACT,
          args: { action: 'workbench.open', placement: 'full' },
        },
        { open: (placement) => opened.push(placement) },
      )
      expect(answer.outcome).toBe('rejected')
      expect(opened).toEqual([])
    }

    workbenchInput.focus()
    expect(isPersonTypingOutsideWorkbench()).toBe(false)
  })
})
