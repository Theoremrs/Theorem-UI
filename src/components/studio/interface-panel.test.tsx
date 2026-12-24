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
