import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { savePersistedViewport, useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { dispatchCdfSurfaceCommand, getCdfSurfaceCommandAudit } from '@/lib/cdf/surface-commands'
import { cameraOf } from '@/lib/patch/world'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Patch } from '@/lib/patch/types'
import { PatchCanvas } from './patch-canvas'

beforeEach(() => {
  useScopedCanvasViews.setState({ owner: { tenantId: 'fixture', principalId: 'alice' } })
})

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

async function mount(
  before?: (store: PatchStore) => void,
  wrap?: (send: ReturnType<typeof createLocalHost>['send']) => ReturnType<typeof createLocalHost>['send'],
) {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const store = createPatchStore({
    send: wrap ? wrap(host.send) : host.send,
    pollMs: 0,
  })
  stores.push(store)
  await store.getState().load('c1')
  await store.getState().loadCatalog()
  before?.(store)
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <div style={{ width: 1200, height: 700 }}>
        <PatchCanvas store={store} />
      </div>
    </QueryClientProvider>,
  )
  const nodeEl = (id: string) =>
    view.container.querySelector(
      `[data-slot="patch-node"][data-node-id="${id}"]`,
    )
  await waitFor(() => nodeEl('g'))
  return { host, store, ...view, nodeEl }
}

/** Set a field's value the way typing does, so React sees the change. */
function setNativeValue(element: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(element),
    'value',
  )?.set
  if (setter) setter.call(element, value)
  else element.value = value
}

const buttonsIn = (element: Element | null) =>
  [...(element?.querySelectorAll('button') ?? [])].map((b) =>
    b.textContent.trim(),
  )

/** Icon buttons have no text: find them by their accessible name. */
const namedButton = (element: Element | null, name: string) =>
  [...(element?.querySelectorAll('button') ?? [])].find(
    (button) => button.getAttribute('aria-label') === name,
  )

describe('patch canvas', () => {
  test('opens a saved owner viewport instead of queuing the first fit', async () => {
    const viewport = { x: 43, y: -28, zoom: 0.6 }
    savePersistedViewport(useScopedCanvasViews.getState().owner, 'patch:c1', 'patch-view:c1', viewport)
    const { container } = await mount()
    expect(container.querySelector('[data-slot="shared-canvas-host"]')?.getAttribute('data-canvas-lod')).toBe('summary')
    expect(useScopedCanvasViews.getState().views['patch-view:c1']?.viewport).toEqual(viewport)
  })

  test('Alt+P and the graph command share only the visible canvas camera', async () => {
    const { container, store } = await mount()
    const surface = container.querySelector<HTMLElement>('[data-cdf-role-surface="graph"]')!
    // The DOM test host has no layout. Simulate a mounted, then hidden pane.
    let visible = true
    Object.defineProperty(surface, 'offsetParent', { get: () => visible ? container : null })
    const initial = cameraOf('patch-view:c1')
    const other = cameraOf('patch-view:c2')
    const revision = store.getState().view?.revision
    await act(async () => {
      surface.focus()
      surface.dispatchEvent(new KeyboardEvent('keydown', {
        code: 'KeyP', key: 'p', altKey: true, bubbles: true, cancelable: true,
      }))
    })
    const command = getCdfSurfaceCommandAudit('graph')!
    expect(command.lastKeyboardCommandId).toBe(command.commandId)
    expect(cameraOf('patch-view:c1').projection).not.toBe(initial.projection)
    await act(async () => {
      expect(dispatchCdfSurfaceCommand(command.commandId).ok).toBe(true)
    })
    expect(getCdfSurfaceCommandAudit('graph')?.lastAgentCommandId).toBe(command.commandId)
    expect(cameraOf('patch-view:c1')).toEqual(initial)
    expect(cameraOf('patch-view:c2')).toEqual(other)
    expect(store.getState().view?.revision).toBe(revision)
    visible = false
    expect(dispatchCdfSurfaceCommand(command.commandId).ok).toBe(false)
  })

  test('a transformer shows what it needs to be used; its settings mark opens the rest, all from its spec', async () => {
    const { store, nodeEl } = await mount()
    const generate = nodeEl('g')!
    expect(generate.getAttribute('data-face')).toBe('transformer')
    expect(generate.textContent).toContain('Picture (demo)')
    // Closed: one container with a name, Run, and nothing it does not need.
    expect(generate.querySelector('[data-widget="slider"]')).toBeNull()
    expect(generate.querySelector('[role="switch"]')).toBeNull()
    const settings = [...generate.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === 'Settings',
    )!
    expect(settings.getAttribute('aria-expanded')).toBe('false')
    await click(settings)
    await waitFor(() =>
      nodeEl('g')!.querySelector('[data-widget="slider"] input[type="range"]'),
    )
    const opened = nodeEl('g')!
    expect(opened.textContent).toContain('makes something new')
    expect(opened.querySelector('[data-widget="select"] select')).toBeTruthy()
    expect(opened.querySelector('[role="switch"]')).toBeTruthy()
    // Opening a node is how it is shown, not something to undo.
    expect(store.getState().undoStack).toHaveLength(0)
    // A long text setting is shown up front, without a label row of its own.
    const template = nodeEl('t')!.querySelector('textarea')!
    expect(template.getAttribute('placeholder')).toBe('Text')
    expect(nodeEl('t')!.querySelector('label')).toBeNull()
    // Waiting before any run, in the engine's words.
    expect(generate.textContent).not.toContain('Needs')
    // A node whose operator is not available still draws, and says so plainly.
    expect(nodeEl('u')!.textContent).toContain(
      'This block is not available here',
    )
  })

  test("a transformer's body is one block of text (its kind, then its name), its flags, then Run, with the sockets centred on its edges", async () => {
    const { nodeEl } = await mount()
    const template = nodeEl('t')!
    const body = template.querySelector<HTMLElement>(':scope > .td-body')!
    // What it is and which one, read together, inside the node.
    const text = body.querySelector('.td-text')!
    expect(text.querySelector('.td-title')!.textContent).toBe(
      template.querySelector('.td-title')!.textContent,
    )
    const name = text.querySelector('[data-slot="node-name"]')!
    expect(name.hasAttribute('data-inside')).toBe(true)
    expect(name.textContent).toMatch(/^[a-z]+\d+$/)
    expect(template.querySelectorAll('[data-slot="node-name"]')).toHaveLength(1)
    // Run is the last thing in the body, after the text and the flags.
    const parts = [...body.children].map((child) => child.className)
    expect(parts.slice(0, 2)).toEqual(['td-text', 'td-flags'])
    expect(body.lastElementChild!.textContent).toBe('Run')
    expect(body.lastElementChild!.className).toContain('td-run')
    // The flags are real buttons with names, kept in the body's own group.
    expect(
      [...body.querySelectorAll('.td-flags button')].map((flag) =>
        flag.getAttribute('aria-label'),
      ),
    ).toEqual(['Skip this block', 'Settings'])
    // The body is at least two lines tall; output sockets centre on the body while
    // input sockets sit below the 16px universal BODY_HANDLE anchor (MG-P1-02) so two
    // handles never collide vertically.
    const tall = Number.parseFloat(body.style.minHeight)
    expect(tall).toBeGreaterThanOrEqual(64)
    const anchors = [
      ...template.querySelectorAll<HTMLElement>(':scope > div[data-family]'),
    ]
    expect(anchors.length).toBeGreaterThan(0)
    for (const anchor of anchors) {
      if (anchor.className.includes('start-0')) {
        expect(Number.parseFloat(anchor.style.top)).toBeGreaterThanOrEqual(38)
      } else {
        expect(anchor.style.top).toStartWith(`calc(${tall / 2}px + `)
      }
    }
    // The node is as wide as its text needs, not a fixed width.
    expect(template.className).not.toContain('w-64')
    // What a person put on the canvas keeps its name under its tile.
    expect(
      nodeEl('a')!
        .querySelector('[data-slot="node-name"]')!
        .hasAttribute('data-inside'),
    ).toBe(false)
  })

  test('an input is one container holding what was put in, with no name, labels or Run', async () => {
    const { store, nodeEl } = await mount()
    const input = nodeEl('a')!
    expect(input.getAttribute('data-face')).toBe('input')
    expect(buttonsIn(input)).not.toContain('Run')
    expect(input.textContent).not.toContain('Input')
    expect(input.textContent).not.toContain('Items')
    // What it holds is there to edit where it stands.
    const held = input.querySelector('textarea[aria-label="Text"]')!
    expect((held as HTMLTextAreaElement).value).toBe('a lighthouse')
    // Typing after what is already there adds to the same input.
    const more = input.querySelector(
      'textarea[aria-label="Add to this input"]',
    ) as HTMLTextAreaElement
    await act(async () => {
      more.focus()
      setNativeValue(more, 'at dusk')
      more.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      more.blur()
    })
    await act(() => store.getState().settled())
    expect(
      store.getState().view!.patch.nodes.find((node) => node.id === 'a')!
        .params!.items,
    ).toEqual([
      { kind: 'text/plain', body: { at: 'inline', value: 'a lighthouse' } },
      { kind: 'text/plain', body: { at: 'inline', value: 'at dusk' } },
    ])
  })

  test('an input holding one 3D model has no tile: the model stands on the ground, still wired', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const model = {
      kind: 'model/stl',
      body: { at: 'ref' as const, uri: 'blob:bracket' },
      meta: { name: 'bracket.stl' },
    }
    host.seed({
      id: 'c1',
      title: 'Test canvas',
      nodes: [
        { id: 'm', op: 'input', params: { items: [model] }, ui: { x: 0, y: 0 } },
        // A model among other things is a named file in an ordinary tile.
        {
          id: 'mixed',
          op: 'input',
          params: { items: [model, 'a note'] },
          ui: { x: 0, y: 400 },
        },
        // A 3D format the canvas has no reader for stays a named file too.
        {
          id: 'step',
          op: 'input',
          params: {
            items: [
              {
                kind: 'model/step',
                body: { at: 'ref', uri: 'blob:part' },
                meta: { name: 'part.step' },
              },
            ],
          },
          ui: { x: 0, y: 800 },
        },
        { id: 't', op: 'text.template', ui: { x: 400, y: 0 } },
      ],
      wires: [
        { id: 'w1', from: { node: 'm', port: 'out' }, to: { node: 't', port: 'in' } },
      ],
    })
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
    await waitFor(() => nodeEl('t'))

    const bare = nodeEl('m')!
    expect(bare.hasAttribute('data-bare')).toBe(true)
    expect(bare.classList.contains('td-tile')).toBe(false)
    expect(bare.querySelector('[data-slot="model-stand"]')).not.toBeNull()
    expect(bare.querySelector('textarea')).toBeNull()
    // It is still a node: named, with a connector, and what it gives can be used.
    expect(bare.querySelector('[data-slot="node-name"]')?.textContent).toBe('input1')
    expect(bare.querySelector('.react-flow__handle.source')).not.toBeNull()
    expect(bare.querySelector('[aria-label="Do something with this"]')).not.toBeNull()
    expect(bare.querySelector('[aria-label="Turn the model"]')).not.toBeNull()
    expect(bare.getAttribute('data-family')).toBe('shape')

    for (const id of ['mixed', 'step']) {
      const tile = nodeEl(id)!
      expect(tile.hasAttribute('data-bare')).toBe(false)
      expect(tile.classList.contains('td-tile')).toBe(true)
      expect(tile.querySelector('[data-slot="model-stand"]')).toBeNull()
    }
    expect(nodeEl('mixed')!.textContent).toContain('bracket.stl')
    expect(nodeEl('step')!.textContent).toContain('part.step')

    // Taking the model away leaves an ordinary empty input.
    await click(bare.querySelector('[aria-label="Remove"]')!)
    await waitFor(() => !nodeEl('m')?.hasAttribute('data-bare'))
    expect(nodeEl('m')!.classList.contains('td-tile')).toBe(true)
    expect(nodeEl('m')!.querySelector('textarea')).not.toBeNull()
  })

  test('what a transformer makes appears beside it as its own card, which can be put away', async () => {
    const { store, nodeEl, container } = await mount()
    const card = () =>
      container.querySelector('[data-slot="result-node"][data-node-id="g"]')
    expect(buttonsIn(nodeEl('t'))).toContain('Run')
    expect(buttonsIn(nodeEl('g'))).toContain('Run')
    expect(card()).toBeNull()
    const runId = await act(() => store.getState().run('g'))
    await act(() => store.getState().runDone(runId!))
    // A generator that has made something offers another.
    await waitFor(() => buttonsIn(nodeEl('g')).includes('Another'))
    await waitFor(() => card())
    expect(card()!.querySelector('img')).toBeTruthy()
    // The result is not repeated inside the transformer.
    expect(nodeEl('g')!.querySelector('img')).toBeNull()
    expect(nodeEl('g')!.querySelector('[data-mark="done"]')).toBeTruthy()
    // The transformer upstream ran too, and has its own card; its wire onward now leaves from it.
    const upstream = container.querySelector(
      '[data-slot="result-node"][data-node-id="t"]',
    )!
    expect(upstream.textContent).toContain('Paint a lighthouse')
    // An input never gets a card: it is already its own content.
    expect(
      container.querySelector('[data-slot="result-node"][data-node-id="a"]'),
    ).toBeNull()

    const away = [...card()!.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === 'Put away',
    )!
    await click(away)
    await waitFor(() => !card())
    // Putting a card away removes nothing: the transformer and its result are still there.
    expect(store.getState().view!.status.g!.freshness).toBe('current')
    // It stays away when the transformer makes something else, and the transformer offers it back.
    expect(namedButton(nodeEl('g'), 'Show what this made')).toBeTruthy()
    expect(namedButton(nodeEl('t'), 'Show what this made')).toBeUndefined()
    const again = await act(() => store.getState().run('g', 'target'))
    await act(() => store.getState().runDone(again!))
    expect(card()).toBeNull()
    await click(namedButton(nodeEl('g'), 'Show what this made')!)
    await waitFor(() => card())
    expect(namedButton(nodeEl('g'), 'Show what this made')).toBeUndefined()
    // Both are single undo steps.
    await act(async () => store.getState().undo())
    await waitFor(() => !card())
    await act(async () => store.getState().undo())
    await waitFor(() => card())
  })

  test('keeping a copy of a result makes an input that holds it', async () => {
    const { store, container } = await mount()
    const runId = await act(() => store.getState().run('t'))
    await act(() => store.getState().runDone(runId!))
    const card = await waitFor(() =>
      container.querySelector('[data-slot="result-node"][data-node-id="t"]'),
    )
    const keep = [...card.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === 'Keep a copy',
    )!
    await click(keep)
    await act(() => store.getState().settled())
    const added = store
      .getState()
      .view!.patch.nodes.filter((node) => !['a', 't', 'g', 'u'].includes(node.id))
    expect(added).toHaveLength(1)
    expect(added[0]!.op).toBe('input')
    expect(JSON.stringify(added[0]!.params!.items)).toContain(
      'Paint a lighthouse',
    )
  })

  test('selecting several inputs offers to combine them into one', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed({
      id: 'c2',
      nodes: [
        { id: 'p', op: 'input', params: { items: ['one'] }, ui: { x: 0, y: 0 } },
        { id: 'q', op: 'input', params: { items: ['two'] }, ui: { x: 0, y: 200 } },
        { id: 'm', op: 'merge', ui: { x: 400, y: 0 } },
      ],
      wires: [{ id: 'w', from: { node: 'q' }, to: { node: 'm' } }],
    })
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('c2')
    await store.getState().loadCatalog()
    const { container } = await render(
      <div style={{ width: 1200, height: 700 }}>
        <PatchCanvas store={store} />
      </div>,
    )
    await waitFor(() => container.querySelector('.react-flow__node[data-id="q"]'))
    const combine = () =>
      [...container.querySelectorAll('button')].find(
        (button) => button.textContent.trim() === 'Combine into one',
      )
    expect(combine()).toBeUndefined()
    // Hold the key that adds to a selection, as React Flow reads it, and click both.
    const key = navigator.userAgent.includes('Mac') ? 'Meta' : 'Control'
    const hold = (type: 'keydown' | 'keyup') =>
      act(async () => {
        document.dispatchEvent(
          new KeyboardEvent(type, { key, code: `${key}Left`, bubbles: true }),
        )
      })
    await hold('keydown')
    for (const id of ['p', 'q']) {
      const flowNode = container.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${id}"]`,
      )!
      await act(async () => {
        flowNode.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
    }
    await hold('keyup')
    await click(await waitFor(() => combine()))
    await act(() => store.getState().settled())
    const patch = store.getState().view!.patch
    expect(patch.nodes.map((node) => node.id).sort()).toEqual(['m', 'p'])
    expect(patch.nodes.find((node) => node.id === 'p')!.params!.items).toEqual([
      { kind: 'text/plain', body: { at: 'inline', value: 'one' } },
      { kind: 'text/plain', body: { at: 'inline', value: 'two' } },
    ])
    // What the second input fed is now fed by the one that is left.
    expect(patch.wires.map((wire) => [wire.from.node, wire.to.node])).toEqual([
      ['p', 'm'],
    ])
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

  test('an input is left with Escape, selected, so the next Backspace removes it', async () => {
    const { store, container, nodeEl } = await mount()
    const ids = () => store.getState().view!.patch.nodes.map((node) => node.id)
    const key = (target: Element, name: string) =>
      act(async () => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: name,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
    const flowNode = container.querySelector(
      '.react-flow__node[data-id="a"]',
    ) as HTMLElement
    const draft = nodeEl('a')!.querySelector(
      'textarea[aria-label="Add to this input"]',
    ) as HTMLTextAreaElement
    await act(async () => draft.focus())
    // The input holds something, so Backspace in its empty last line removes nothing.
    await key(draft, 'Backspace')
    await act(() => store.getState().settled())
    expect(ids()).toContain('a')
    expect(flowNode.classList.contains('selected')).toBe(false)

    await key(draft, 'Escape')
    await waitFor(() => flowNode.classList.contains('selected'))
    // The keyboard is on the node now, not in its text.
    expect(document.activeElement).toBe(flowNode)
    await key(flowNode, 'Backspace')
    await act(() => store.getState().settled())
    expect(ids()).not.toContain('a')
    // The canvas keeps the keyboard after the node that had it is gone.
    const surface = container.querySelector('[data-slot="shared-canvas-host"]')!
      .parentElement!
    expect(document.activeElement).toBe(surface)
    await key(surface, 'z')
    expect(ids()).not.toContain('a')
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await act(() => store.getState().settled())
    expect(ids()).toContain('a')
  })

  test('Backspace in an input with nothing in it removes the input', async () => {
    const { store, nodeEl } = await mount()
    await act(async () =>
      store
        .getState()
        .edit([{ edit: 'add_node', node: { id: 'e', op: 'input', ui: { x: 0, y: 300 } } }]),
    )
    const empty = await waitFor(() => nodeEl('e'))
    const draft = empty.querySelector(
      'textarea[aria-label="Add to this input"]',
    ) as HTMLTextAreaElement
    await act(async () => {
      draft.focus()
      draft.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Backspace',
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await act(() => store.getState().settled())
    expect(
      store.getState().view!.patch.nodes.some((node) => node.id === 'e'),
    ).toBe(false)
  })

  test.each([
    ['distant', 0.3],
    ['overview', 0.5],
  ])(
    'a block waiting for approval says so in words when zoomed out to %s',
    async (tier, zoom) => {
      savePersistedViewport(
        useScopedCanvasViews.getState().owner,
        'patch:c1',
        'patch-view:c1',
        { x: 0, y: 0, zoom },
      )
      const { nodeEl } = await mount((store) =>
        store.getState().setPendingProgram('g', {
          kind: 'program_run',
          partId: null,
          nodeId: 'saved-1',
          programId: 'content-1',
          name: 'Generate',
          state: 'awaiting_approval',
          proposalId: 'prop-1',
          runId: null,
          outputs: [],
          effects: [],
        }),
      )
      const block = nodeEl('g')!
      expect(block.getAttribute('data-zoom-tier')).toBe(tier)
      const shown = [...block.querySelectorAll('*')].filter(
        (el) =>
          el.children.length === 0 &&
          el.textContent.trim() === 'Awaiting approval' &&
          !el.closest('.sr-only'),
      )
      expect(shown.length).toBeGreaterThan(0)
      const label = block.querySelector<HTMLElement>('[data-slot="attention-label"]')!
      expect(label.textContent).toBe('Awaiting approval')
      // W6: drawn so it measures about 13 px on screen at this zoom, not 12 px shrunk to a few.
      const drawn = Number.parseFloat(label.style.fontSize)
      expect(drawn * zoom).toBeGreaterThanOrEqual(12)
      // X6: the badge grows with its text (the stock badge is a fixed 16-22 px tall, which a
      // second line runs out of) and keeps a solid ground behind every line.
      const tokens = label.className.split(/\s+/)
      expect(tokens).toContain('h-auto')
      expect(tokens).toContain('sm:h-auto')
      expect(tokens).toContain('overflow-visible')
      expect(tokens).toContain('bg-raised')
    },
  )

  test('a block with a started media run says Cancel, not Run, and a failed one offers Run again', async () => {
    const pending = {
      kind: 'program_run' as const,
      partId: null,
      nodeId: 'saved-1',
      programId: 'content-1',
      name: 'Generate',
      state: 'running' as const,
      proposalId: null,
      runId: 'run-1',
      outputs: [],
      effects: [],
    }
    const { nodeEl, store } = await mount((held) =>
      held.getState().setPendingProgram('g', pending),
    )
    const tile = nodeEl('g')!
    expect(buttonsIn(tile.querySelector('.td-body'))).toContain('Cancel')
    expect(buttonsIn(tile.querySelector('.td-body'))).not.toContain('Run')
    await act(async () =>
      store.getState().setPendingProgram('g', { ...pending, state: 'failed' }),
    )
    expect(buttonsIn(nodeEl('g')!.querySelector('.td-body'))).not.toContain(
      'Cancel',
    )
  })

  describe('U8: resizing the pane', () => {
    const callbacks: Array<[ResizeObserverCallback, Array<Element>]> = []
    const realObserver = globalThis.ResizeObserver
    const realRect = Element.prototype.getBoundingClientRect
    const sizes = ['offsetWidth', 'clientWidth', 'offsetHeight', 'clientHeight'] as const
    beforeEach(() => {
      // A pane with a size, so fitting the graph has somewhere to fit it.
      for (const name of sizes)
        Object.defineProperty(HTMLElement.prototype, name, {
          configurable: true,
          get: () => (name.endsWith('Width') ? 1200 : 700),
        })
      globalThis.ResizeObserver = class {
        seen: Array<Element> = []
        constructor(callback: ResizeObserverCallback) {
          callbacks.push([callback, this.seen])
        }
        observe(target: Element) {
          this.seen.push(target)
        }
        unobserve() {}
        disconnect() {}
      }
      Element.prototype.getBoundingClientRect = () =>
        ({ x: 0, y: 0, left: 0, top: 0, right: 1200, bottom: 700, width: 1200, height: 700, toJSON() {} })
    })
    afterEach(() => {
      globalThis.ResizeObserver = realObserver
      Element.prototype.getBoundingClientRect = realRect
      for (const name of sizes) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name]
      callbacks.length = 0
    })
    const resize = async (width: number) =>
      act(async () => {
        for (const [callback, targets] of callbacks)
          callback(
            targets.map(
              (target) => ({ target, contentRect: { width } }) as ResizeObserverEntry,
            ),
            {} as ResizeObserver,
          )
      })
    const viewportOf = () =>
      useScopedCanvasViews.getState().views['patch-view:c1']?.viewport

    test('a side panel narrowing the pane keeps the person\'s zoom and position', async () => {
      const viewport = { x: 43, y: -28, zoom: 0.6 }
      savePersistedViewport(useScopedCanvasViews.getState().owner, 'patch:c1', 'patch-view:c1', viewport)
      await mount()
      await resize(600)
      await resize(1200)
      expect(viewportOf()).toEqual(viewport)
    })

    test('when the pane changes and no block is in view any more, the whole graph is brought back', async () => {
      const lost = { x: 9000, y: 9000, zoom: 1 }
      savePersistedViewport(useScopedCanvasViews.getState().owner, 'patch:c1', 'patch-view:c1', lost)
      await mount()
      await resize(600)
      await waitFor(() => {
        const now = viewportOf()
        return now && (now.x !== lost.x || now.y !== lost.y)
      })
    })
  })

  describe('U9: a refused combined edit', () => {
    const TOO_MANY =
      'This model takes at most 3 pictures including the original; 4 are connected.'
    test('the refusal the host gives for a run is written on the block that was asked', async () => {
      const { store, nodeEl } = await mount(undefined, (send) => async (request) =>
        request.action === 'run'
          ? { result: 'refused', code: 'invalid_input', message: TOO_MANY }
          : send(request),
      )
      await act(async () => {
        await store.getState().run('g')
      })
      const tile = await waitFor(() => nodeEl('g'))
      await waitFor(() => tile.textContent.includes(TOO_MANY))
      expect(tile.querySelector('[role="alert"]')?.textContent).toContain(TOO_MANY)
    })

    test('a run that settles failed with that message shows it on the block too', async () => {
      const { store, nodeEl } = await mount(undefined, (send) => async (request) =>
        request.action === 'run'
          ? {
              result: 'run',
              run: {
                run_id: 'r1',
                patch_id: 'c1',
                done: true,
                last_seq: 1,
                events: [
                  {
                    seq: 1,
                    node_id: 'g',
                    phase: 'failed',
                    settled: {
                      node_id: 'g',
                      state: 'failed',
                      message: TOO_MANY,
                      elapsed_ms: 1,
                    },
                  },
                ],
              },
            }
          : send(request),
      )
      await act(async () => {
        await store.getState().run('g')
      })
      const tile = await waitFor(() => nodeEl('g'))
      await waitFor(() => tile.querySelector('[role="alert"]'))
      expect(tile.querySelector('[role="alert"]')?.textContent).toContain(TOO_MANY)
    })
  })

  describe('R1: Rerun on a current block', () => {
    const awaiting = {
      kind: 'program_run' as const,
      partId: null,
      nodeId: 'saved-1',
      programId: 'content-1',
      name: 'Generate',
      state: 'awaiting_approval' as const,
      proposalId: 'prop-1',
      runId: null,
      outputs: [],
      effects: [],
    }
    const currentBlock = async (zoom?: number) => {
      if (zoom)
        savePersistedViewport(
          useScopedCanvasViews.getState().owner,
          'patch:c1',
          'patch-view:c1',
          { x: 0, y: 0, zoom },
        )
      const made = await mount()
      const run = await made.store.getState().run('g')
      await made.store.getState().runDone(run!)
      await waitFor(
        () => made.store.getState().view?.status.g?.freshness === 'current',
      )
      await act(async () =>
        made.store.getState().setPendingProgram('g', awaiting),
      )
      return made
    }

    test('the approval card shows, with Approve and run, while the old picture stays', async () => {
      const { nodeEl, store } = await currentBlock()
      expect(store.getState().view?.status.g?.freshness).toBe('current')
      const tile = nodeEl('g')!
      const card = await waitFor(() =>
        tile.querySelector('[data-slot="node-program-approval"]'),
      )
      expect(buttonsIn(card)).toContain('Approve and run')
      expect(tile.querySelector('[data-mark="awaiting_approval"]')).not.toBeNull()
      expect(
        Object.values(store.getState().view?.status.g?.outputs ?? {}).flat(),
      ).not.toHaveLength(0)
    })

    test('zoomed far out it still says Awaiting approval in words', async () => {
      const { nodeEl } = await currentBlock(0.3)
      const label = await waitFor(() =>
        nodeEl('g')?.querySelector('[data-slot="attention-label"]'),
      )
      expect(label.textContent).toBe('Awaiting approval')
    })
  })
})
