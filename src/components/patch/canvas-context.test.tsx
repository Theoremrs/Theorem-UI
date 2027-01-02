// SOURCING: bun:test over the selection- and run-aware contextual canvas header (MG-P1-04).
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
  window.sessionStorage.clear()
})

const SEED: Patch = {
  id: 'c1',
  title: 'Test canvas',
  nodes: [
    { id: 'a', op: 'input', label: 'Lighthouse', params: { items: ['a lighthouse'] } },
    { id: 't', op: 'text.template', params: { template: 'Paint {{in}}' } },
    { id: 'g', op: 'demo.generate', label: 'Hero render' },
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
  const events: Array<string> = []
  const tools = {
    openNodeList: () => events.push('list'),
    focusNode: (id: string) => events.push(`focus:${id}`),
    openInspector: (id: string) => events.push(`inspect:${id}`),
  }
  announceCanvas(store, tools)
  const view = await render(<CanvasContextHeader store={store} tools={tools} />)
  const card = () =>
    view.container.querySelector('[data-slot="canvas-context-header"]')!
  const buttonNamed = (label: string) =>
    [...view.container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) =>
        button.textContent.trim() === label ||
        button.getAttribute('aria-label') === label,
    )
  return { store, sent, events, card, buttonNamed, ...view }
}

describe('MG-P1-04: contextual CanvasContextHeader', () => {
  test('idle header shows editable name, no static count clutter, + Add block, Run, and More canvas actions menu', async () => {
    const { card, buttonNamed, events, sent, store, container } = await mount()
    expect(container.textContent).not.toContain('Transformers')
    expect(container.textContent).not.toContain('Wires')
    const name = card().querySelector<HTMLInputElement>(
      'input[aria-label="Canvas name"]',
    )!
    expect(name.value).toBe('Test canvas')

    // Rename commits set_title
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

    await click(buttonNamed('Add block')!)
    expect(events).toEqual(['list'])

    await click(buttonNamed('Run')!)
    await waitFor(() =>
      sent.some((request) => request.action === 'run') ? true : undefined,
    )
    const runs = sent.filter((request) => request.action === 'run')
    expect(runs[0]!.target).toEqual({ target: 'node', node_id: 'g' })

    // Overflow menu exposes Package as reusable block and Show as outline
    await act(async () => {
      useScopedCanvasViews.getState().openView('patch-view:c1', 'patch:c1')
    })
    const moreBtn = buttonNamed('More canvas actions')!
    expect(moreBtn).toBeDefined()
    await click(moreBtn)
    await waitFor(() =>
      document.body.textContent.includes('Package as reusable block')
        ? true
        : undefined,
    )
    expect(document.body.textContent).toContain('Show as outline')
  })

  test('selection state shows selected block summary, status badge, and quick actions (Run through block, Inspect, Bypass)', async () => {
    const { container, buttonNamed, events, store } = await mount()
    await act(async () => announceSelection(store, ['g']))

    expect(container.textContent).toContain('Hero render')
    expect(buttonNamed('Run through block')).toBeDefined()
    expect(buttonNamed('Inspect')).toBeDefined()
    expect(buttonNamed('Bypass')).toBeDefined()

    await click(buttonNamed('Inspect')!)
    expect(events).toContain('inspect:g')

    await click(buttonNamed('Bypass')!)
    await store.getState().settled()
    expect(
      store.getState().view?.patch.nodes.find((n) => n.id === 'g')?.disabled,
    ).toBe(true)

    // Multi-selection shows count
    await act(async () => announceSelection(store, ['t', 'g']))
    expect(container.textContent).toContain('2 blocks selected')
  })

  test('active pending approval without selection shows Approval needed and Focus block', async () => {
    const { container, buttonNamed, events, store } = await mount()
    await act(async () => {
      store.getState().setPendingProgram('g', {
        kind: 'program_run',
        partId: null,
        nodeId: 'prog-1',
        programId: 'content-1',
        name: 'Hero render',
        state: 'awaiting_approval',
        proposalId: 'prop-1',
        runId: null,
        outputs: [],
        effects: [],
      })
    })
    expect(container.textContent).toContain('Approval needed')
    const focusBtn = buttonNamed('Focus block')!
    expect(focusBtn).toBeDefined()
    await click(focusBtn)
    expect(events).toContain('focus:g')
  })
})

describe('W4: green means current', () => {
  test('no mark other than done uses the success tone', async () => {
    const { STATUS_BADGE } = await import('./canvas-context')
    const green = Object.entries(STATUS_BADGE)
      .filter(([, badge]) => badge.variant === 'success' || badge.variant === 'secondary')
      .map(([mark]) => mark)
    // `secondary` is the theme's teal: it reads as green, so only Current may use it.
    expect(green).toEqual(['done'])
    expect(STATUS_BADGE.done.variant).toBe('success')
    expect(STATUS_BADGE.stale.variant).not.toBe('success')
    expect(STATUS_BADGE.interrupted.variant).toBe('warning')
  })
})
