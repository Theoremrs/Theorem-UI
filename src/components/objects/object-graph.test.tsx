// SOURCING: bun:test mounting ObjectGraph in the CRM's router harness (components/crm/test-harness) over the in-memory register fixture (components/crm/fixture), as notes-objects.test does, with the same layout stand-ins (happy-dom lays nothing out). NP-LINK-12: the Tags and Orphans filters, a node's right-click opening the shared context menu at that object, and the PNG export control.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { useContextMenu } from '@/components/context-actions/context-actions'
import { ObjectGraph } from './object-graph'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
// happy-dom lays nothing out, so here every box is a screen's size, as a
// browser pane would be, and keeps it (happy-dom's ResizeObserver reports
// every box as empty): the virtualized lists then have rows in view.
const SIZES = {
  clientWidth: 1024,
  clientHeight: 900,
  offsetWidth: 1024,
  offsetHeight: 900,
} as const
const realSizes = Object.keys(SIZES).map(
  (key) =>
    [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)] as const,
)
const realRect = HTMLElement.prototype.getBoundingClientRect
const realObserver = window.ResizeObserver
class StillObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  for (const [key, value] of Object.entries(SIZES))
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get: () => value,
    })
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1024,
      bottom: 900,
      width: 1024,
      height: 900,
    }) as DOMRect
  window.ResizeObserver = StillObserver
})
afterAll(() => {
  page.setURL('about:blank')
  for (const [key, descriptor] of realSizes)
    if (descriptor)
      Object.defineProperty(HTMLElement.prototype, key, descriptor)
    else
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  HTMLElement.prototype.getBoundingClientRect = realRect
  window.ResizeObserver = realObserver
})

let server: ReturnType<typeof createFixtureServer>
const realFetch = window.fetch
beforeEach(() => {
  server = createFixtureServer()
  window.fetch = fixtureFetch(server)
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

const pressedState = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLElement>('button[aria-pressed]')]
    .find((b) => b.textContent.trim() === name)
    ?.getAttribute('aria-pressed')

const SCOPE = 'local:record:Person/person:noor'

test('Orphans and Tags are filters, orphans shown and tags not by default, and toggle', async () => {
  const view = await mountAt('/', () => <ObjectGraph scope={SCOPE} />)
  await waitFor(() => view.container.textContent.includes('Kiln Street Studio'))
  expect(pressedState(view.container, 'Orphans')).toBe('true')
  expect(pressedState(view.container, 'Tags')).toBe('false')
  await click(buttonNamed(view.container, 'Orphans')!)
  expect(pressedState(view.container, 'Orphans')).toBe('false')
  await click(buttonNamed(view.container, 'Tags')!)
  expect(pressedState(view.container, 'Tags')).toBe('true')
  // The object the graph is around stays whatever the filters say.
  expect(view.container.textContent).toContain('Noor')
})

test("a node's right-click opens the shared menu at that object, and the graph can be exported", async () => {
  const view = await mountAt('/', () => <ObjectGraph scope={SCOPE} />)
  await waitFor(() => view.container.querySelector('.react-flow__node'))
  expect(
    view.container.querySelector('[aria-label="Export as PNG"]'),
  ).toBeTruthy()
  const node = view.container.querySelector<HTMLElement>('.react-flow__node')!
  act(() => {
    node.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 12,
        clientY: 14,
      }),
    )
  })
  const request = useContextMenu.getState().request
  expect(request?.target.origin).toBe('library')
  expect(request?.target.entry?.ref).toBe(node.dataset.id)
  expect(request?.anchor).toEqual({ x: 12, y: 14 })
  act(() => useContextMenu.getState().close())
})
