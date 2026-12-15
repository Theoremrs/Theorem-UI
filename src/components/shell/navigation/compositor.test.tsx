// The compositor against the real catalog and the shell's persisted arrangement: a contribution that comes and goes, a person's arrangement that outlives it, and a fault that stays inside its module (A06, A07, A08).
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { SidebarProvider } from '@/components/coss/sidebar'
import {
  registerComposition,
  registerNavModule,
  registerNavProvider,
} from '@/lib/navigation/registry'
import { cleanup, click, render, waitFor } from '../../../../test/blocks/render'
import { useShell } from '../shell-state'
import { NavHeaderControls, NavigationPanel } from './compositor'

const removals: Array<() => void> = []
afterEach(async () => {
  await cleanup()
  for (const remove of removals.splice(0)) remove()
  useShell.getState().restoreNavigation('test')
})

function Greeting() {
  return <p data-testid="greeting">Hello from a contribution</p>
}
function Broken(): never {
  throw new Error('the module broke')
}

const greeting = {
  id: 'acme.greeting',
  label: 'Greeting',
  provider: 'acme',
  role: 'utility' as const,
  scopes: ['test'],
  Component: Greeting,
}

function install() {
  removals.push(registerNavProvider({ id: 'acme', label: 'Acme' }))
  removals.push(
    registerComposition({
      id: 'test',
      label: 'Test',
      modules: [{ id: 'greeting', module: 'acme.greeting', label: 'Greeting' }],
    }),
  )
}

const panel = (
  <SidebarProvider>
    <NavigationPanel id="test" />
  </SidebarProvider>
)

test('a contribution shows, goes away with its provider by name, and comes back where it was', async () => {
  install()
  let remove = registerNavModule(greeting)
  const { container } = await render(panel)
  expect(container.textContent).toContain('Hello from a contribution')

  // The provider goes; the placement stays and says what it was.
  await act(async () => remove())
  const status = await waitFor(() =>
    container.querySelector('[data-nav-status]'),
  )
  expect(status.textContent).toContain('Greeting is not available')
  expect(useShell.getState().navigation.test).toBeUndefined()

  // It comes back, and shows where it was placed.
  await act(async () => {
    remove = registerNavModule(greeting)
  })
  await waitFor(
    () => container.querySelector('[data-testid="greeting"]') ?? undefined,
  )
  expect(container.querySelector('[data-nav-status]')).toBeNull()
  removals.push(remove)
})

test('a module placed outside its scope is not drawn, and says so', async () => {
  install()
  removals.push(registerNavModule({ ...greeting, scopes: ['elsewhere'] }))
  const { container } = await render(panel)
  expect(container.querySelector('[data-testid="greeting"]')).toBeNull()
  expect(container.textContent).toContain('Greeting is not offered here')
})

test('a module that throws stays inside its frame, with a retry', async () => {
  install()
  removals.push(registerNavModule({ ...greeting, Component: Broken }))
  const original = console.error
  console.error = () => {}
  try {
    const { container } = await render(panel)
    const status = await waitFor(() =>
      container.querySelector('[data-nav-status]'),
    )
    expect(status.textContent).toContain('Greeting stopped working')
    expect(container.querySelector('[data-nav-header]')).not.toBeNull()
  } finally {
    console.error = original
  }
})

test('hiding a module from the customize menu persists, and restore brings the default back', async () => {
  install()
  removals.push(registerNavModule(greeting))
  const { container } = await render(panel)
  await click(container.querySelector('[aria-label="Customize Test sidebar"]')!)
  const toggle = await waitFor(() =>
    document.querySelector<HTMLElement>('[aria-label="Show Greeting"]'),
  )
  await click(toggle)
  await waitFor(() =>
    container.querySelector('[data-testid="greeting"]') ? undefined : true,
  )
  expect(useShell.getState().navigation.test).toEqual([
    {
      id: 'greeting',
      module: 'acme.greeting',
      label: 'Greeting',
      hidden: true,
    },
  ])
  const restore = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Restore defaults',
  )!
  await click(restore)
  await waitFor(
    () => container.querySelector('[data-testid="greeting"]') ?? undefined,
  )
  expect(useShell.getState().navigation.test).toBeUndefined()
})

function Placed({ placement }: { placement: string }) {
  return <p data-testid="placed">{placement}</p>
}

test('a module the person moves to the header draws there, beside the search', async () => {
  removals.push(registerNavProvider({ id: 'acme', label: 'Acme' }))
  removals.push(
    registerComposition({
      id: 'test',
      label: 'Test',
      search: {
        label: 'Search test',
        Component: () => <input aria-label="Search test" />,
      },
      modules: [{ id: 'greeting', module: 'acme.greeting', label: 'Greeting' }],
    }),
  )
  removals.push(
    registerNavModule({
      ...greeting,
      Component: Placed,
      placements: ['header'],
    }),
  )
  const { container } = await render(panel)
  expect(
    container.querySelector('[data-nav-list] [data-testid="placed"]')
      ?.textContent,
  ).toBe('body')

  await click(container.querySelector('[aria-label="Customize Test sidebar"]')!)
  const header = await waitFor(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[aria-label="Greeting: Place"] button',
      ),
    ].find((button) => button.textContent === 'Header'),
  )
  await click(header)
  const moved = await waitFor(() =>
    container.querySelector('[data-nav-header] [data-testid="placed"]'),
  )
  expect(moved.textContent).toBe('header')
  expect(useShell.getState().navigation.test?.[0]?.placement).toBe('header')
})

test('search shown as a button opens its field, and the choice is kept until restore', async () => {
  removals.push(registerNavProvider({ id: 'acme', label: 'Acme' }))
  removals.push(
    registerComposition({
      id: 'test',
      label: 'Test',
      search: {
        label: 'Search test',
        Component: () => <input data-testid="field" aria-label="Search test" />,
      },
      modules: [{ id: 'greeting', module: 'acme.greeting', label: 'Greeting' }],
    }),
  )
  removals.push(registerNavModule(greeting))
  const { container } = await render(panel)
  expect(container.querySelector('[data-testid="field"]')).not.toBeNull()

  await act(async () =>
    useShell.getState().setNavigationSearch('test', 'button'),
  )
  expect(container.querySelector('[data-testid="field"]')).toBeNull()
  await click(container.querySelector('button[aria-label="Search test"]')!)
  await waitFor(() => container.querySelector('[data-testid="field"]'))

  await act(async () => useShell.getState().restoreNavigation('test'))
  expect(useShell.getState().navigationSearch.test).toBeUndefined()
})

function OwnHeaderView() {
  return (
    <div data-testid="own-header-view">
      <NavHeaderControls />
      <p>Main view</p>
    </div>
  )
}

test('an ownHeader composition keeps Customize and Restore defaults reachable when its main module is hidden, unavailable, or fails', async () => {
  removals.push(registerNavProvider({ id: 'acme', label: 'Acme' }))
  removals.push(
    registerComposition({
      id: 'test',
      label: 'Test',
      ownHeader: true,
      modules: [{ id: 'main', module: 'acme.main', label: 'Main' }],
    }),
  )
  let removeMain = registerNavModule({
    id: 'acme.main',
    label: 'Main',
    provider: 'acme',
    role: 'view',
    scopes: ['test'],
    Component: OwnHeaderView,
  })
  const { container } = await render(panel)

  // While the main view renders NavHeaderControls, no duplicate fallback header appears.
  expect(
    container.querySelectorAll('[aria-label="Customize Test sidebar"]').length,
  ).toBe(1)

  // Hiding the main view falls back to the compositor header so Customize and Restore stay reachable.
  await click(container.querySelector('[aria-label="Customize Test sidebar"]')!)
  const toggle = await waitFor(() =>
    document.querySelector<HTMLElement>('[aria-label="Show Main"]'),
  )
  await click(toggle)
  await waitFor(() =>
    container.querySelector('[data-testid="own-header-view"]')
      ? undefined
      : true,
  )
  const fallbackCustomize = await waitFor(
    () =>
      container.querySelector<HTMLElement>(
        '[data-nav-header] [aria-label="Customize Test sidebar"]',
      ) ?? undefined,
  )
  await click(fallbackCustomize)
  const restore = await waitFor(() =>
    [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Restore defaults',
    ),
  )
  await click(restore)
  await waitFor(
    () => container.querySelector('[data-testid="own-header-view"]') ?? undefined,
  )
  expect(container.querySelector('[data-nav-header]')).toBeNull()

  // Removing the provider (unavailable module) mounts the fallback header too.
  await act(async () => removeMain())
  await waitFor(
    () =>
      container.querySelector(
        '[data-nav-header] [aria-label="Customize Test sidebar"]',
      ) ?? undefined,
  )

  // A crashing module inside ModuleBoundary also exposes the fallback header.
  const original = console.error
  console.error = () => {}
  try {
    await act(async () => {
      removeMain = registerNavModule({
        id: 'acme.main',
        label: 'Main',
        provider: 'acme',
        role: 'view',
        scopes: ['test'],
        Component: Broken,
      })
    })
    await waitFor(
      () =>
        container.querySelector(
          '[data-nav-header] [aria-label="Customize Test sidebar"]',
        ) ?? undefined,
    )
    expect(container.querySelector('[data-nav-status]')?.textContent).toContain(
      'Main stopped working',
    )
  } finally {
    console.error = original
    removals.push(removeMain)
  }
})
