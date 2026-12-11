// SOURCING: bun:test over the open canvas as the sidebar's header shows it, against the
// in-memory canvas host.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { createLocalHost } from '@/lib/patch/local-host'
import {
  announceCanvas,
  announceSelection,
  useOpenCanvas,
} from '@/lib/patch/open-canvas'
import { createPatchStore } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Patch } from '@/lib/patch/types'
import { CanvasContextHeader } from './canvas-context'

const stores: Array<PatchStore> = []
afterEach(async () => {
  await cleanup()
  for (const store of stores.splice(0)) store.getState().dispose()
  useOpenCanvas.setState({ store: undefined, tools: undefined, selected: [] })
  useScopedCanvasViews.getState().reset()
})

const SEED: Patch = {
  id: 'c1',
  title: 'Test canvas',
  nodes: [
    { id: 'a', op: 'input', params: { items: ['a lighthouse'] } },
    { id: 't', op: 'text.template', params: { template: 'Paint {{in}}' } },
    { id: 'g', op: 'demo.generate' },
  ],
  wires: [
    { id: 'w1', from: { node: 'a', port: 'out' }, to: { node: 't', port: 'in' } },
    { id: 'w2', from: { node: 't', port: 'out' }, to: { node: 'g' } },
  ],
}

async function mount(seed: Patch = SEED) {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(seed)
  const sent: Array<Record<string, unknown>> = []
  const store = createPatchStore({
    send: (request) => {
      sent.push(request)
      return host.send(request)
    },
    pollMs: 0,
  })
  stores.push(store)
  await store.getState().load(seed.id)
  await store.getState().loadCatalog()
  const opened: Array<string> = []
  const tools = { openNodeList: () => opened.push('list') }
  announceCanvas(store, tools)
  const view = await render(<CanvasContextHeader store={store} tools={tools} />)
  const card = () =>
    view.container.querySelector('[data-slot="context-header"]')!
  const facts = () =>
    [...card().querySelectorAll('dl > div')].map(
      (pair) =>
        `${pair.querySelector('dt')!.textContent}=${pair.querySelector('dd')!.textContent}`,
    )
  const action = (label: string) =>
    [...card().querySelectorAll<HTMLButtonElement>('footer button')].find(
      (button) => button.textContent === label,
    )
  const row = (label: string) =>
    [...card().querySelectorAll<HTMLButtonElement>('ul button')].find(
      (button) => button.textContent.startsWith(label),
    ) as HTMLButtonElement
  return { store, sent, opened, card, facts, action, row, ...view }
}

describe('the open canvas in the context header', () => {
  test('it shows the canvas: its name to change, where it stands, and what is on it', async () => {
    const { card, facts, store, sent } = await mount()
    expect(card().getAttribute('data-kind')).toBe('Canvas')
    const name = card().querySelector<HTMLInputElement>(
      'input[aria-label="Canvas name"]',
    )!
    expect(name.value).toBe('Test canvas')
    expect(facts()).toEqual(['Inputs=1', 'Transformers=2', 'Wires=2'])
    expect(card().querySelector('[role="status"]')!.textContent).toBe(
      'Not run yet',
    )
    // Renaming here is the canvas's own rename.
    await act(async () => {
      name.focus()
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(name, 'Lighthouses')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => name.blur())
    await act(() => store.getState().settled())
    expect(store.getState().view?.patch.title).toBe('Lighthouses')
    expect(
      sent.some(
        (request) =>
          request.action === 'edit' &&
          JSON.stringify(request).includes('"set_title"'),
      ),
    ).toBe(true)
  })

  test('+ Node opens the canvas\'s node list, and Run runs the canvas from its end', async () => {
    const { action, opened, sent, store, card } = await mount()
    expect(
      [...card().querySelectorAll('footer button')].map((b) => b.textContent),
    ).toEqual(['+ Node', 'Run'])
    await click(action('+ Node')!)
    expect(opened).toEqual(['list'])

    await click(action('Run')!)
    await waitFor(() =>
      sent.some((request) => request.action === 'run') ? true : undefined,
    )
    // One run, of the node everything else feeds: it runs what it needs.
    const runs = sent.filter((request) => request.action === 'run')
    expect(runs).toHaveLength(1)
    expect(runs[0]!.target).toEqual({ target: 'node', node_id: 'g' })
    await waitFor(() =>
      Object.keys(store.getState().running).length === 0 ? true : undefined,
    )
    await waitFor(() =>
      card().querySelector('[role="status"]')?.textContent === 'Up to date'
        ? true
        : undefined,
    )
  })

  test('Run is off while nothing on the canvas has work to do', async () => {
    const { action } = await mount({
      id: 'c2',
      title: 'Only an input',
      nodes: [{ id: 'a', op: 'input', params: { items: ['hello'] } }],
      wires: [],
    })
    expect(action('Run')!.disabled).toBe(true)
    expect(action('+ Node')!.disabled).toBe(false)
  })

  test('it does not change when nodes are selected', async () => {
    const { card, store } = await mount()
    const before = card().outerHTML
    await act(async () => announceSelection(store, ['t']))
    expect(useOpenCanvas.getState().selected).toEqual(['t'])
    expect(card().outerHTML).toBe(before)
    await act(async () => announceSelection(store, ['t', 'g']))
    expect(card().outerHTML).toBe(before)
    // The positive half: something about the canvas itself does change it.
    await act(async () => {
      store.getState().edit([{ edit: 'remove_node', node_id: 'g' }])
    })
    await waitFor(() => (card().outerHTML !== before ? true : undefined))
  })

  test('the rows are the canvas\'s own switches: use as a node, and show as a list', async () => {
    const { row, store } = await mount()
    // The list is the drawn canvas's own view: with no canvas drawn there is none to show.
    expect(row('Show as a list')).toBeUndefined()
    await act(async () => {
      useScopedCanvasViews.getState().openView('patch-view:c1', 'patch:c1')
    })
    const list = row('Show as a list')
    expect(list.getAttribute('aria-pressed')).toBe('false')
    await click(list)
    expect(
      useScopedCanvasViews.getState().views['patch-view:c1']?.outlineMode,
    ).toBe(true)
    expect(row('Show as a list').getAttribute('aria-pressed')).toBe('true')

    const share = row('Use as a node')
    expect(share.getAttribute('aria-pressed')).toBe('false')
    await click(share)
    await waitFor(() =>
      store.getState().view?.published === true ? true : undefined,
    )
    expect(row('Use as a node').getAttribute('aria-pressed')).toBe('true')
  })
})
