// SOURCING: bun:test over the panel beside a graph, on the graph's own store and the fake of
// Theorem's artifact routes (test/blocks/artifact-backend.ts).
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { backend } from '../../../test/blocks/artifact-backend'
import { buttonNamed, cleanup, click, render, waitFor as found } from '../../../test/blocks/render'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import { useStudioSettings } from '@/lib/studio/settings'
import { interfaceStore } from '@/lib/studio/store'
import { InterfacePanel } from './interface-panel'
import { studioInterfaces } from './use-studio'

const program = {
  name: 'Adder',
  nodes: [
    {
      id: 'quick', kind: 'stochastic', block_id: 'theorem.code.quickjs', affordance_id: 'theorem.code.quickjs', bypassed: false, muted: false,
      contract: { id: 'c', name: 'QuickJS', version: '1', description: '', capabilities: [] },
      inputs: [{ id: 'value', shape_id: 'any' }], outputs: [{ id: 'output', shape_id: 'any' }],
    },
  ],
  edges: [],
  metadata: { code_nodes: { quick: { runtime: 'quick_js', source: 'return { value: input.value + tweak.increment };' } } },
} as unknown as ProgramDefinition

/** Long enough for a busy machine: what is waited for is whether it comes, not how soon. */
const waitFor = <T,>(find: () => T | null | undefined | false) => found(find, 20_000)

const real = { ...studioInterfaces }
const parts = useStudioSettings.getState().on
beforeEach(() => {
  studioInterfaces.current = interfaceStore(backend().store)
  useStudioSettings.setState({ on: { ...parts, graph: true } })
  useProgramDoc.setState({ nodeId: 'program-draft:a', contentId: 'program:sha256:a', program })
})
afterEach(async () => {
  await cleanup()
  Object.assign(studioInterfaces, real)
  useStudioSettings.setState({ on: parts })
  useProgramDoc.setState({ nodeId: undefined, contentId: undefined, program: undefined } as never)
  localStorage.clear()
})

const type = (container: HTMLElement, label: string, value: string) =>
  act(async () => {
    const name = [...container.querySelectorAll('label')].find((one) => one.textContent === label)!
    const field = container.querySelector<HTMLTextAreaElement>(`#${CSS.escape(name.htmlFor)}`)!
    field.focus()
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.blur()
  })

test('S05: coming back to a graph and saving again is not a change made somewhere else', async () => {
  // One cache for the whole visit, as the app has.
  const client = new QueryClient()
  const panel = (place: string) => (
    <QueryClientProvider client={client}>
      <InterfacePanel key={place} />
    </QueryClientProvider>
  )
  const save = async (container: HTMLElement, words: string) => {
    await click([...container.querySelectorAll('ul[aria-label="Layers"] button')].find((one) => one.textContent.endsWith('Words'))!)
    await type(container, 'Words', words)
    await click(buttonNamed(container, 'Save')!)
    await waitFor(() => buttonNamed(container, 'Save')?.disabled || container.querySelector('[role=alert]'))
    return container.querySelector('[role=alert]')?.textContent
  }
  const first = await render(panel('beside'))
  await click(await waitFor(() => buttonNamed(first.container, 'Make interface')))
  await click(await waitFor(() => buttonNamed(first.container, 'Design')))
  expect(await save(first.container, 'Once')).toBeUndefined()
  // Taken down and put up in another place in one step, as an own panel does.
  await first.rerender(panel('own'))
  await click(await waitFor(() => buttonNamed(first.container, 'Design')))
  expect(await save(first.container, 'Again')).toBeUndefined()
  await first.unmount()

  const again = await render(panel('beside'))
  await click(await waitFor(() => buttonNamed(again.container, 'Design')))
  expect(again.container.querySelector('[data-slot="studio-region"]')!.textContent.includes('Again')).toBe(true)
  expect(await save(again.container, 'Twice')).toBeUndefined()
}, 60_000)

test('Use/Design switcher uses SegmentedControl buttons and toggles mode state', async () => {
  const client = new QueryClient()
  const mounted = await render(
    <QueryClientProvider client={client}>
      <InterfacePanel />
    </QueryClientProvider>,
  )
  await click(await waitFor(() => buttonNamed(mounted.container, 'Make interface')))

  const group = await waitFor(() =>
    mounted.container.querySelector<HTMLElement>('[role="group"][aria-label="What a press does"]'),
  )
  expect(group.getAttribute('data-slot')).toBe('segmented-control')

  const useButton = buttonNamed(group, 'Use')!
  const designButton = buttonNamed(group, 'Design')!
  expect(useButton.tagName).toBe('BUTTON')
  expect(useButton.type).toBe('button')
  expect(useButton.getAttribute('data-slot')).toBe('segmented-control-item')
  expect(designButton.tagName).toBe('BUTTON')
  expect(designButton.type).toBe('button')
  expect(designButton.getAttribute('data-slot')).toBe('segmented-control-item')

  expect(useButton.getAttribute('aria-pressed')).toBe('true')
  expect(useButton.hasAttribute('data-pressed')).toBe(true)
  expect(designButton.getAttribute('aria-pressed')).toBe('false')
  expect(designButton.hasAttribute('data-pressed')).toBe(false)
  expect(mounted.container.querySelector('ul[aria-label="Layers"]')).toBeNull()

  await click(designButton)
  expect(designButton.getAttribute('aria-pressed')).toBe('true')
  expect(designButton.hasAttribute('data-pressed')).toBe(true)
  expect(useButton.getAttribute('aria-pressed')).toBe('false')
  expect(useButton.hasAttribute('data-pressed')).toBe(false)
  expect(mounted.container.querySelector('ul[aria-label="Layers"]')).not.toBeNull()

  await click(useButton)
  expect(useButton.getAttribute('aria-pressed')).toBe('true')
  expect(useButton.hasAttribute('data-pressed')).toBe(true)
  expect(designButton.getAttribute('aria-pressed')).toBe('false')
  expect(designButton.hasAttribute('data-pressed')).toBe(false)
  expect(mounted.container.querySelector('ul[aria-label="Layers"]')).toBeNull()

  // Coarse-pointer target sizes (44x44) on toolbar and StudioRegion number-field controls.
  for (const label of ['Use', 'Design', 'Point', 'Undo', 'Redo', 'Save']) {
    const control = buttonNamed(mounted.container, label)!
    expect(control.className).toContain('pointer-coarse:min-h-11')
    expect(control.className).toContain('pointer-coarse:min-w-11')
  }
  const region = mounted.container.querySelector('[data-slot="studio-region"]')!
  const slider = region.querySelector('[data-slot="slider"]')!
  expect(slider.className).toContain('pointer-coarse:min-h-11')
  for (const slot of ['number-field-decrement', 'number-field-input', 'number-field-increment']) {
    const el = region.querySelector(`[data-slot="${slot}"]`)!
    expect(el.className).toContain('pointer-coarse:min-h-11')
    expect(el.className).toContain('pointer-coarse:min-w-11')
  }
})

test('an idle pointing overlay is not drawn; Point puts it up and takes it down', async () => {
  const mounted = await render(
    <QueryClientProvider client={new QueryClient()}>
      <InterfacePanel />
    </QueryClientProvider>,
  )
  await click(await waitFor(() => buttonNamed(mounted.container, 'Make interface')))
  await waitFor(() => mounted.container.querySelector('[data-slot="studio-region"]'))
  const overlay = () => mounted.container.querySelector('[data-slot="studio-pointing"]')
  expect(overlay()).toBeNull()
  await click(buttonNamed(mounted.container, 'Point')!)
  expect(overlay()?.getAttribute('data-active')).toBe('true')
  await click(buttonNamed(mounted.container, 'Point')!)
  expect(overlay()).toBeNull()
})

test('a slider thumb in the region is large enough to hold its own input', async () => {
  const mounted = await render(
    <QueryClientProvider client={new QueryClient()}>
      <InterfacePanel />
    </QueryClientProvider>,
  )
  await click(await waitFor(() => buttonNamed(mounted.container, 'Make interface')))
  const slider = await waitFor(() => mounted.container.querySelector('[data-slot="studio-region"] [data-slot="slider"]'))
  expect(slider.className).toContain('[&_[data-slot=slider-thumb]]:size-7')
  expect(slider.className).toContain('min-h-7')
})
