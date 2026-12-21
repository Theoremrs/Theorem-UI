// SOURCING: bun:test over React in happy-dom; a stand-in for dockview's panel api (isVisible, onDidVisibilityChange), the two members dockview-core 8.8 fires from updateParentGroup and runEvents
import { afterEach, expect, test } from 'bun:test'
import { act, useEffect } from 'react'
import type { ReactNode } from 'react'
import { cleanup, render } from '../../../test/workspace'
import { ShownOnce } from './shown-once'
import type { VisibilityApi } from './shown-once'

afterEach(cleanup)

/** A tab whose visibility the test sets, as dockview does when it is chosen. */
function tab(visible: boolean) {
  const listeners = new Set<(event: { isVisible: boolean }) => void>()
  const api: VisibilityApi = {
    isVisible: visible,
    onDidVisibilityChange: (listener) => {
      listeners.add(listener)
      return { dispose: () => listeners.delete(listener) }
    },
  }
  return {
    api,
    show(isVisible: boolean) {
      ;(api as { isVisible: boolean }).isVisible = isVisible
      for (const listener of listeners) listener({ isVisible })
    },
  }
}

/** Counts what a tool's loaders would do: one per mount. */
function Loader({ loads }: { loads: Array<string> }): ReactNode {
  useEffect(() => {
    loads.push('load')
  }, [loads])
  return <p>tool</p>
}

test('a tool in a background tab loads nothing until its tab is shown', async () => {
  const loads: Array<string> = []
  const background = tab(false)
  const { container } = await render(
    <ShownOnce api={background.api}>
      <Loader loads={loads} />
    </ShownOnce>,
  )
  expect(loads).toEqual([])
  expect(container.textContent).toBe('')

  await act(async () => background.show(true))
  expect(loads).toEqual(['load'])
  expect(container.textContent).toBe('tool')
})

test('a tool once shown stays mounted behind another tab', async () => {
  const loads: Array<string> = []
  const front = tab(true)
  const { container } = await render(
    <ShownOnce api={front.api}>
      <Loader loads={loads} />
    </ShownOnce>,
  )
  expect(loads).toEqual(['load'])

  await act(async () => front.show(false))
  await act(async () => front.show(true))
  expect(loads).toEqual(['load'])
  expect(container.textContent).toBe('tool')
})
