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
import { resetStudioRevocationForTest, studioInterfaces } from './use-studio'

const real = { ...studioInterfaces }
const parts = useStudioSettings.getState().on
beforeEach(() => {
  resetStudioRevocationForTest()
  studioInterfaces.current = interfaceStore(backend().store)
  useStudioSettings.setState({ on: { ...parts, graph: true, pages: true } })
})
afterEach(async () => {
  await cleanup()
  resetStudioRevocationForTest()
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

const twoControls = addControl(held, {
  label: 'Increment',
  kind: 'number',
  limits: { min: 0, max: 10, step: 1 },
  initial: 2,
  target: { kind: 'runTweak', nodeId: 'quick', field: 'increment' },
})

const placementView = (
  instanceId: string,
  settings: Record<string, unknown>,
): ModuleViewProps =>
  ({
    instanceId,
    path: instanceId,
    arranging: false,
    settings,
    inputs: {},
    output: () => {},
    emit: () => {},
    action: () => () => {},
  }) as unknown as ModuleViewProps

const typeNumber = async (input: HTMLInputElement, next: string) => {
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, next)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.blur()
  })
}

test('S07: linked placements share one live instance, forking detaches with state, promoting updates head, and upgrading preserves unrelated overrides', async () => {
  const store = studioInterfaces.current
  const v1 = await store.save('adder', twoControls)
  const client = new QueryClient()

  let placements: Array<{ id: string; settings: Record<string, unknown> }> = [
    {
      id: 'p1',
      settings: { interface: 'adder', revision: v1.digest, instance: 'shared-1', heading: 'Primary desk' },
    },
    {
      id: 'p2',
      settings: { interface: 'adder', revision: v1.digest, instance: 'shared-1' },
    },
    {
      id: 'p3',
      settings: {
        interface: 'adder',
        revision: v1.digest,
        heading: 'Custom panel',
        defaults: JSON.stringify({ value: 55 }),
      },
    },
  ]

  const tree = () => (
    <QueryClientProvider client={client}>
      <PageSettingsProvider
        value={(id, props) => {
          placements = placements.map((one) =>
            one.id === id ? { ...one, settings: { ...one.settings, ...props } } : one,
          )
        }}
      >
        <div>
          {placements.map((one) => (
            <div key={one.id} data-placement={one.id}>
              <StudioModule {...placementView(one.id, one.settings)} />
            </div>
          ))}
        </div>
      </PageSettingsProvider>
    </QueryClientProvider>
  )

  const { container, rerender } = await render(tree())
  await waitFor(() => container.querySelectorAll('[data-slot="studio-region"]').length === 3)

  const boxOf = (id: string) => container.querySelector<HTMLElement>(`[data-placement="${id}"]`)!
  const numberInput = (id: string, label: string) =>
    [...boxOf(id).querySelectorAll<HTMLInputElement>('input')].find(
      (one) => one.type !== 'range' && one.getAttribute('aria-labelledby') && boxOf(id).querySelector(`#${CSS.escape(one.getAttribute('aria-labelledby')!)}`)?.textContent === label,
    ) ?? boxOf(id).querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!

  // 1. Heading override applies to p1 and p3 without changing interface title.
  expect(boxOf('p1').querySelector('[data-slot="studio-region"]')?.getAttribute('aria-label')).toBe('Primary desk')
  expect(boxOf('p3').querySelector('[data-slot="studio-region"]')?.getAttribute('aria-label')).toBe('Custom panel')
  // Local defaults override applies to p3.
  expect(numberInput('p3', 'Value').value).toBe('55')
  expect(numberInput('p3', 'Increment').value).toBe('2')

  // 2. Linked placements p1 and p2 share one live instance.
  expect(boxOf('p1').textContent).toContain('Linked')
  expect(boxOf('p2').textContent).toContain('Linked')
  await typeNumber(numberInput('p1', 'Increment'), '7')
  expect(numberInput('p2', 'Increment').value).toBe('7')
  // Unlinked p3 stays at 2.
  expect(numberInput('p3', 'Increment').value).toBe('2')

  // 3. Fork p2: detaches from shared-1 while keeping its current values (value=40, increment=7).
  const forkButton = buttonNamed(boxOf('p2'), 'Fork copy')
  expect(forkButton).toBeDefined()
  await click(forkButton!)
  await rerender(tree())
  expect(placements.find((one) => one.id === 'p2')?.settings.instance).toBe('')
  expect(boxOf('p2').textContent).not.toContain('Linked')
  expect(numberInput('p2', 'Increment').value).toBe('7')

  // Editing p1 now changes p1 only; forked p2 retains independent state (7).
  await typeNumber(numberInput('p1', 'Increment'), '9')
  expect(numberInput('p1', 'Increment').value).toBe('9')
  expect(numberInput('p2', 'Increment').value).toBe('7')

  // 4. Promote p1's Increment (9) to definition default.
  const promoteButton = buttonNamed(boxOf('p1'), 'Save Increment as default')
  expect(promoteButton).toBeDefined()
  await click(promoteButton!)
  await waitFor(() => buttonNamed(boxOf('p3'), 'Use it on this page'))
  const head = await store.head('adder')
  expect(head?.digest).not.toBe(v1.digest)
  const storedHead = await store.read(head!.digest)
  expect(storedHead.bindings.controls.find((c) => c.id === 'increment')?.initial).toBe(9)
  // No placement was silently rewritten.
  expect(placements.every((one) => one.settings.revision === v1.digest)).toBe(true)

  // 5. Upgrade p3 to the new definition: untouched Increment updates from 2 -> 9,
  // while unrelated Value override (55) and heading override ("Custom panel") survive!
  await click(buttonNamed(boxOf('p3'), 'Use it on this page')!)
  await rerender(tree())
  await waitFor(() => numberInput('p3', 'Increment').value === '9')
  expect(numberInput('p3', 'Value').value).toBe('55')
  expect(boxOf('p3').querySelector('[data-slot="studio-region"]')?.getAttribute('aria-label')).toBe('Custom panel')
  // Forked p2 still retains its independent Increment value (7).
  expect(numberInput('p2', 'Increment').value).toBe('7')

  // 6. Unmounting one of two linked placements must not stop or reset the remaining linked placement.
  placements = [
    ...placements,
    { id: 'p4', settings: { interface: 'adder', revision: v1.digest, instance: 'shared-1' } },
  ]
  await rerender(tree())
  await waitFor(() => container.querySelectorAll('[data-slot="studio-region"]').length === 4)
  expect(numberInput('p4', 'Increment').value).toBe('9')
  placements = placements.filter((one) => one.id !== 'p1')
  await rerender(tree())
  await waitFor(() => container.querySelectorAll('[data-slot="studio-region"]').length === 3)
  expect(numberInput('p4', 'Increment').value).toBe('9')
})

test('S12: live 403 revocation drops cached interface DOM, picks, and query cache while 503 keeps cached UI', async () => {
  const store = studioInterfaces.current
  const v1 = await store.save('adder', twoControls)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { container, rerender } = await render(
    <QueryClientProvider client={client}>
      <PageSettingsProvider value={() => {}}>
        <StudioModule
          {...placementView('p-s12', {
            interface: 'adder',
            revision: v1.digest,
            instance: 'revokable-1',
            heading: 'Secret desk',
          })}
        />
      </PageSettingsProvider>
    </QueryClientProvider>,
  )
  await waitFor(() => container.querySelector('[data-slot="studio-region"]'))
  expect(container.textContent).toContain('Secret desk')

  // Seed a pick and private cached query entry.
  const { holdPick, newPick, usePicks } = await import('@/lib/studio/picks')
  holdPick(
    newPick({
      label: 'Secret value',
      view: 'view-1',
      place: { kind: 'control', control: 'value' },
      owner: { program: { record: 'program-draft:a', content: 'program:sha256:a' } },
    }),
  )
  expect(Object.keys(usePicks.getState().byId)).toHaveLength(1)

  // Transient 503 on a newer read must NOT evict cached private interface DOM.
  const { notifyStudioShut } = await import('./use-studio')
  await act(async () => {
    notifyStudioShut(Object.assign(new Error('Service unavailable'), { statusCode: 503 }))
  })
  expect(container.querySelector('[data-slot="studio-region"]')).not.toBeNull()
  expect(container.textContent).toContain('Secret desk')

  // Live 403 revocation immediately removes cached interface DOM, picks, and studio query cache!
  await act(async () => {
    notifyStudioShut(Object.assign(new Error('Access revoked.'), { statusCode: 403 }))
  })
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.querySelector('[data-slot="studio-region"]')).toBeNull()
  expect(container.textContent).not.toContain('Secret desk')
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Access revoked.')
  expect(Object.keys(usePicks.getState().byId)).toHaveLength(0)
  expect(client.getQueriesData({ queryKey: ['studio'] })).toHaveLength(0)

  resetStudioRevocationForTest()
  await rerender(
    <QueryClientProvider client={client}>
      <PageSettingsProvider value={() => {}}>
        <StudioModule
          {...placementView('p-s12', {
            interface: 'adder',
            revision: v1.digest,
          })}
        />
      </PageSettingsProvider>
    </QueryClientProvider>,
  )
})
