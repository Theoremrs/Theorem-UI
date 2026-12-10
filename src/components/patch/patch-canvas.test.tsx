import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Patch } from '@/lib/patch/types'
import { PatchCanvas } from './patch-canvas'

const stores: Array<PatchStore> = []
afterEach(async () => {
  await cleanup()
  for (const store of stores.splice(0)) store.getState().dispose()
  useScopedCanvasViews.getState().reset()
  window.localStorage.clear()
})

const SEED: Patch = {
  id: 'c1',
  title: 'Test canvas',
  nodes: [
    {
      id: 'a',
      op: 'input',
      params: { items: ['a lighthouse'] },
      ui: { x: 0, y: 0 },
    },
    {
      id: 't',
      op: 'text.template',
      params: { template: 'Paint {{in}}' },
      ui: { x: 300, y: 0 },
    },
    { id: 'g', op: 'demo.generate', ui: { x: 600, y: 0 } },
    { id: 'u', op: 'someone.unknown', ui: { x: 900, y: 0 } },
  ],
  wires: [
    {
      id: 'w1',
      from: { node: 'a', port: 'out' },
      to: { node: 't', port: 'in' },
    },
    { id: 'w2', from: { node: 't', port: 'out' }, to: { node: 'g' } },
  ],
}

async function mount() {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const store = createPatchStore({ send: host.send, pollMs: 0 })
  stores.push(store)
  await store.getState().load('c1')
  await store.getState().loadCatalog()
  const view = await render(
    <div style={{ width: 1200, height: 700 }}>
      <PatchCanvas store={store} />
    </div>,
  )
  const nodeEl = (id: string) =>
    view.container.querySelector(
      `[data-slot="patch-node"][data-node-id="${id}"]`,
    )
  await waitFor(() => nodeEl('g'))
  return { host, store, ...view, nodeEl }
}

const buttonsIn = (element: Element | null) =>
  [...(element?.querySelectorAll('button') ?? [])].map((b) =>
    b.textContent.trim(),
  )

describe('patch canvas', () => {
  test('each node is drawn from its spec, with controls from its parameter schema', async () => {
    const { nodeEl } = await mount()
    const generate = nodeEl('g')!
    expect(generate.textContent).toContain('Picture (demo)')
    expect(generate.textContent).toContain('makes something new')
    expect(generate.querySelector('[data-widget="select"] select')).toBeTruthy()
    expect(
      generate.querySelector('[data-widget="slider"] input[type="range"]'),
    ).toBeTruthy()
    expect(generate.querySelector('[role="switch"]')).toBeTruthy()
    expect(
      nodeEl('t')!.querySelector('[data-widget="text"] textarea'),
    ).toBeTruthy()
    expect(nodeEl('a')!.querySelector('[data-slot="item-tray"]')).toBeTruthy()
    // Waiting before any run, in the engine's words.
    expect(generate.textContent).not.toContain('Needs')
    // A node whose operator is not available still draws, and says so plainly.
    expect(nodeEl('u')!.textContent).toContain(
      'This step is not available here',
    )
  })

  test('Run on working nodes, none on a pure holder; a generator offers Another once it has a result', async () => {
    const { store, nodeEl } = await mount()
    expect(buttonsIn(nodeEl('a'))).not.toContain('Run')
    expect(buttonsIn(nodeEl('t'))).toContain('Run')
    expect(buttonsIn(nodeEl('g'))).toContain('Run')
    const runId = await act(() => store.getState().run('g'))
    await act(() => store.getState().runDone(runId!))
    await waitFor(() => buttonsIn(nodeEl('g')).includes('Another'))
    expect(
      nodeEl('g')!.querySelector('[data-slot="node-result"] img'),
    ).toBeTruthy()
    expect(nodeEl('g')!.querySelector('[data-mark="done"]')).toBeTruthy()
  })

  test('Backspace in a field types; on the canvas it removes the selected node', async () => {
    const { store, container, nodeEl } = await mount()
    const section = container.querySelector('[data-slot="shared-canvas-host"]')!
    // Select the template node the way React Flow does: a click on it.
    const flowNode = container.querySelector(
      '.react-flow__node[data-id="t"]',
    ) as HTMLElement
    await act(async () => {
      flowNode.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await waitFor(() => flowNode.classList.contains('selected'))

    // Selected, but the key is typed into its field: the field keeps it.
    const field = nodeEl('t')!.querySelector('textarea')!
    await act(async () => {
      field.focus()
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }),
      )
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }),
      )
    })
    await act(() => store.getState().settled())
    expect(
      store.getState().view!.patch.nodes.some((node) => node.id === 't'),
    ).toBe(true)

    // The same key on the canvas removes it, with its wires.
    await act(async () => {
      section.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }),
      )
    })
    await act(() => store.getState().settled())
    expect(store.getState().view!.patch.nodes.map((node) => node.id)).toEqual([
      'a',
      'g',
      'u',
    ])
    expect(store.getState().view!.patch.wires).toHaveLength(0)
    await act(async () => store.getState().undo())
    await act(() => store.getState().settled())
    expect(
      store
        .getState()
        .view!.patch.nodes.map((node) => node.id)
        .sort(),
    ).toEqual(['a', 'g', 't', 'u'])
  })
})
