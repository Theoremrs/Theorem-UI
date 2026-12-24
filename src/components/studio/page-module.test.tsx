// SOURCING: bun:test over the page's own module, on the fake of Theorem's artifact routes
// (test/blocks/artifact-backend.ts). The page around it is the settings it may write.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { backend } from '../../../test/blocks/artifact-backend'
import { buttonNamed, cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { PageSettingsProvider } from '@/components/pages/page-settings'
import type { ModuleViewProps } from '@/lib/modules/registry'
import { editLayer } from '@/lib/studio/design'
import { addControl, newInterface } from '@/lib/studio/interface'
import { useStudioSettings } from '@/lib/studio/settings'
import { interfaceStore } from '@/lib/studio/store'
import { StudioModule } from './page-module'
import { studioInterfaces } from './use-studio'

const real = { ...studioInterfaces }
const parts = useStudioSettings.getState().on
beforeEach(() => {
  studioInterfaces.current = interfaceStore(backend().store)
  useStudioSettings.setState({ on: { ...parts, graph: true, pages: true } })
})
afterEach(async () => {
  await cleanup()
  Object.assign(studioInterfaces, real)
  useStudioSettings.setState({ on: parts })
  localStorage.clear()
})

const held = addControl(newInterface('Adder', { record: 'program-draft:a', content: 'program:sha256:a' }), {
  label: 'Value', kind: 'number', limits: { min: 0, max: 100, step: 1 }, initial: 40,
  target: { kind: 'runInput', nodeId: 'quick', field: 'value' },
})

const on = (revision: string, written: Array<unknown>, client = new QueryClient()) => {
  const view = {
    instanceId: 'one', path: 'one', arranging: false, settings: { interface: 'adder', revision }, inputs: {},
    output: () => {}, emit: () => {}, action: () => () => {},
  } as unknown as ModuleViewProps
  return (
    <QueryClientProvider client={client}>
      <PageSettingsProvider value={(id, props) => void written.push([id, props])}>
        <StudioModule {...view} />
      </PageSettingsProvider>
    </QueryClientProvider>
  )
}

test('S20: a newer version is seen in its place with the values that are here, and the page takes it when told', async () => {
  const store = studioInterfaces.current
  const first = await store.save('adder', held)
  const second = await store.save('adder', { ...held, design: editLayer(held.design, 'interface-title', { content: 'Summer' }) }, first)
  const written: Array<unknown> = []
  const client = new QueryClient()
  const { container, rerender } = await render(on(first.digest, written, client))
  await waitFor(() => buttonNamed(container, 'See it here'))
  const regions = () => [...container.querySelectorAll<HTMLElement>('[data-slot="studio-region"]')]
  const [mine] = regions()
  const field = mine!.querySelector('input')!
  await act(async () => {
    field.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '7')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.blur()
  })
  await click(buttonNamed(container, 'See it here')!)
  const newer = regions().find((one) => one.textContent.includes('Summer'))!
  expect(newer.querySelector('input')!.value).toBe('7')
  // The page's own stays where it was, out of sight, and nothing is written by looking.
  expect(regions().includes(mine!)).toBe(true)
  expect(mine!.closest('[hidden]') !== null).toBe(true)
  expect(written).toEqual([])
  await click(buttonNamed(container, 'Back to this page’s')!)
  expect(regions()).toHaveLength(1)
  expect(mine!.closest('[hidden]')).toBeNull()
  await click(buttonNamed(container, 'Use it on this page')!)
  expect(written).toEqual([['one', { revision: second.digest }]])
  // The page now names the newer one: it takes the place of this one with what was set in it.
  await rerender(on(second.digest, written, client))
  await waitFor(() => container.textContent.includes('Summer'))
  expect(regions()).toHaveLength(1)
  expect(regions()[0] === mine).toBe(true)
  expect(regions()[0]!.querySelector('input')!.value).toBe('7')
})

test('S20: a page on the newest version offers nothing', async () => {
  const first = await studioInterfaces.current.save('adder', held)
  const { container } = await render(on(first.digest, []))
  await waitFor(() => container.querySelector('[data-slot="studio-region"]'))
  await act(() => new Promise((next) => setTimeout(next, 50)))
  expect(container.textContent.includes('A newer version')).toBe(false)
})
