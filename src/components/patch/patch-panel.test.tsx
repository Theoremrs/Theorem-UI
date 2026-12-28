// SOURCING: bun:test over the panel a person keeps beside a canvas, on the real canvas
// and its in-memory host.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { buttonNamed, cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { studioInterfaces } from '@/components/studio/use-studio'
import { createLocalHost } from '@/lib/patch/local-host'
import { announceSelection, useOpenCanvas } from '@/lib/patch/open-canvas'
import type { Patch } from '@/lib/patch/types'
import { useChromeLayout } from '@/lib/studio/chrome'
import { useStudioSettings } from '@/lib/studio/settings'
import { PatchSurface } from './patch-surface'

const SEED: Patch = {
  id: 'c1',
  title: 'Test canvas',
  nodes: [
    { id: 'a', op: 'input', params: { items: ['a lighthouse'] } },
    { id: 't', op: 'text.template', params: { template: 'Paint {{in}}' } },
  ],
  wires: [{ id: 'w1', from: { node: 'a', port: 'out' }, to: { node: 't', port: 'in' } }],
}
const real = { ...studioInterfaces }
const parts = useStudioSettings.getState().on
beforeEach(() => {
  studioInterfaces.current = { ...real.current, head: async () => undefined }
  useStudioSettings.setState({ on: { ...parts, graph: true } })
  useChromeLayout.setState({ patch: false })
})
afterEach(async () => {
  await cleanup()
  Object.assign(studioInterfaces, real)
  useStudioSettings.setState({ on: parts })
  useChromeLayout.setState({ patch: false })
  localStorage.clear()
})

async function mount() {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <PatchSurface patchId="c1" send={host.send} />
    </QueryClientProvider>,
  )
  const card = () => view.container.querySelector('[data-slot="patch-node"][data-node-id="t"]')
  await waitFor(card)
  const store = useOpenCanvas.getState().store!
  return { ...view, card, store }
}

test('S03: the panel comes and goes beside a canvas that is not drawn again', async () => {
  const { container, card, store } = await mount()
  const before = card()
  expect(container.querySelector('[aria-label="Canvas commands"]')).toBeNull()
  await act(async () => useChromeLayout.setState({ patch: true }))
  await waitFor(() => container.querySelector('[aria-label="Canvas commands"]'))
  expect(card() === before).toBe(true)
  expect(useOpenCanvas.getState().store).toBe(store)
  await click(buttonNamed(container, 'Close panel')!)
  expect(container.querySelector('[aria-label="Canvas commands"]')).toBeNull()
  expect(card() === before).toBe(true)
})

test('S03: what the panel sets is the canvas’s own edit, on the chosen node, and one step back', async () => {
  const { container, store } = await mount()
  await act(async () => useChromeLayout.setState({ patch: true }))
  await waitFor(() => buttonNamed(container, 'Run canvas'))
  await act(async () => announceSelection(store, ['t']))
  const field = await waitFor(() =>
    [...container.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('[data-studio-region="selection.inspector"] :is(textarea, input)')].find(
      ({ value }) => value === 'Paint {{in}}',
    ),
  )
  const value = () => store.getState().view!.patch.nodes.find(({ id }) => id === 't')!.params?.template
  // An own panel opens to be arranged, so its parts are out of reach until that is done.
  expect(field.closest('[inert]')).not.toBeNull()
  await click(buttonNamed(container, 'Arrange')!)
  expect(field.closest('[inert]')).toBeNull()
  await act(async () => {
    field.focus()
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, 'Draw {{in}}')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.blur()
  })
  await waitFor(() => value() === 'Draw {{in}}')
  expect(store.getState().undoStack).toHaveLength(1)
  await click(buttonNamed(container, 'Undo canvas')!)
  await waitFor(() => value() === 'Paint {{in}}')
  expect(store.getState().view!.patch.nodes).toHaveLength(2)
})
