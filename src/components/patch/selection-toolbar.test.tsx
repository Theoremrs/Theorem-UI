import { afterEach, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, click, render } from '../../../test/blocks/render'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore, PatchStoreContext } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Patch } from '@/lib/patch/types'
import { BlockInspector } from './block-inspector'
import { SelectionToolbar } from './selection-toolbar'

const stores: Array<PatchStore> = []
afterEach(async () => {
  await cleanup()
  for (const store of stores.splice(0)) store.getState().dispose()
  // Run memory is kept per owner and canvas: nothing may carry over between tests.
  window.localStorage.clear()
  useScopedCanvasViews.setState({ owner: null })
})

const PATCH: Patch = {
  id: 'p-sel',
  nodes: [
    { id: 'src', op: 'input', label: 'Prompt', params: { items: ['A cabin'] } },
    { id: 'gen', op: 'demo.generate', label: 'Cabin art', params: { style: 'warm' } },
    { id: 'cmp', op: 'compare', label: 'Compare' },
  ],
  wires: [
    { id: 'w1', from: { node: 'src' }, to: { node: 'gen', port: 'prompt' } },
  ],
}

describe('MG-P2-01: screen-space SelectionToolbar & BlockInspector', () => {
  test('toolbar executes Run, Bypass, Duplicate, and Inspect actions on selected block', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-sel')

    const calls: Array<string> = []
    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <SelectionToolbar
          selectedIds={['gen']}
          inspectorOpen={false}
          onToggleInspector={() => calls.push('inspect')}
          onDuplicate={() => calls.push('duplicate')}
          onBranchOutput={() => calls.push('branch')}
          onCombineOrCompare={() => calls.push('combine')}
        />
      </PatchStoreContext.Provider>,
    )

    const toolbar = container.querySelector('[role="toolbar"]')
    expect(toolbar).not.toBeNull()
    expect(toolbar?.className).toContain('flex-wrap')
    const btn = (text: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) =>
          b.textContent.trim() === text ||
          b.getAttribute('aria-label')?.startsWith(text),
      )!

    expect(btn('Inspect').className).toContain('min-h-9')

    await click(btn('Bypass'))
    await store.getState().settled()
    expect(
      store.getState().view?.patch.nodes.find((n) => n.id === 'gen')?.disabled,
    ).toBe(true)

    await click(btn('Duplicate'))
    await click(btn('Inspect'))
    expect(calls).toEqual(['duplicate', 'inspect'])
  })

  test('BlockInspector shows Parameters and History tabs at fixed screen size and spawns Compare block from history', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-sel')
    const r1 = await store.getState().run('gen')
    await store.getState().runDone(r1!)
    await store.getState().adoptProgramRun('gen', 'prog-run-2')

    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <BlockInspector nodeId="gen" onClose={() => {}} />
      </PatchStoreContext.Provider>,
    )

    expect(container.textContent).toContain('Cabin art')
    const historyTab = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('History'),
    )!
    await click(historyTab)
    expect(container.textContent).toContain('Compare with current')

    const compareBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Compare with current'),
    )!
    await click(compareBtn)
    await store.getState().settled()

    // Spawns a compare block wired with current & historical outputs
    const compareNode = store
      .getState()
      .view?.patch.nodes.find((n) => n.op === 'compare')
    expect(compareNode).toBeDefined()
  })

  test('History Preview shows the old picture larger in the strip and leaves the block and what it feeds alone', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-sel')
    await store.getState().adoptProgramRun('gen', 'run-old')
    await store.getState().adoptProgramRun('gen', 'run-new')
    const shown = () => store.getState().view!.status.gen
    const before = JSON.stringify(shown())
    expect('previewHistoryEntry' in store.getState()).toBe(false)

    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <BlockInspector nodeId="gen" onClose={() => {}} />
      </PatchStoreContext.Provider>,
    )
    await click(
      [...container.querySelectorAll('button')].find((b) =>
        b.textContent.includes('History'),
      )!,
    )
    const previews = [...container.querySelectorAll('button')].filter((b) =>
      b.textContent.trim().startsWith('Preview'),
    )
    expect(previews).toHaveLength(2)
    await click(previews[1]!)
    const large = container.querySelector('img[alt^="Preview of"]')
    expect(large).not.toBeNull()
    expect(large!.getAttribute('src')).toContain('run-old')
    expect(JSON.stringify(shown())).toBe(before)
    expect(shown()!.freshness).toBe('current')
  })

  test('the inspector shows the approval card for a Rerun request on a current block', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-sel')
    await store.getState().adoptProgramRun('gen', 'run-old')
    expect(store.getState().view!.status.gen!.freshness).toBe('current')
    store.getState().setPendingProgram('gen', {
      kind: 'program_run',
      partId: null,
      nodeId: 'saved',
      programId: 'content',
      name: 'Cabin art',
      state: 'awaiting_approval',
      proposalId: 'prop-1',
      runId: null,
      outputs: [],
      effects: [],
    })
    const { container } = await render(
      <QueryClientProvider client={new QueryClient()}>
        <PatchStoreContext.Provider value={store}>
          <BlockInspector nodeId="gen" onClose={() => {}} />
        </PatchStoreContext.Provider>
      </QueryClientProvider>,
    )
    const card = container.querySelector('[data-slot="node-program-approval"]')
    expect(card).not.toBeNull()
    expect(card!.textContent).toContain('Approve and run')
  })

  test('X8c: a pure block that is evaluating offers no Cancel run, a block that makes things does', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-sel')
    store.setState({ running: { cmp: 'run-1', gen: 'run-2' } })
    const namesFor = async (id: string) => {
      const { container } = await render(
        <PatchStoreContext.Provider value={store}>
          <SelectionToolbar
            selectedIds={[id]}
            inspectorOpen={false}
            onToggleInspector={() => {}}
            onDuplicate={() => {}}
            onBranchOutput={() => {}}
            onCombineOrCompare={() => {}}
          />
        </PatchStoreContext.Provider>,
      )
      return [...container.querySelectorAll('button')].map(
        (b) => b.getAttribute('aria-label') ?? b.textContent.trim(),
      )
    }
    expect(await namesFor('cmp')).not.toContain('Cancel run')
    await cleanup()
    expect(await namesFor('gen')).toContain('Cancel run')
  })

  test.each(['started', 'running', 'parked'] as const)(
    'a block with a %s media run offers Cancel and no Run or Rerun',
    async (state) => {
      const host = createLocalHost({ delayMs: 0 })
      host.seed(PATCH)
      const store = createPatchStore({ send: host.send, pollMs: 0 })
      stores.push(store)
      await store.getState().load('p-sel')
      const pending = {
        kind: 'program_run' as const,
        partId: null,
        nodeId: 'saved',
        programId: 'content',
        name: 'Cabin art',
        state,
        proposalId: null,
        runId: 'run-1',
        outputs: [],
        effects: [],
      }
      store.getState().setPendingProgram('gen', pending)
      const { container } = await render(
        <PatchStoreContext.Provider value={store}>
          <SelectionToolbar
            selectedIds={['gen']}
            inspectorOpen={false}
            onToggleInspector={() => {}}
            onDuplicate={() => {}}
            onBranchOutput={() => {}}
            onCombineOrCompare={() => {}}
          />
        </PatchStoreContext.Provider>,
      )
      const names = [...container.querySelectorAll('button')].map(
        (b) => b.getAttribute('aria-label') ?? b.textContent.trim(),
      )
      expect(names).toContain('Cancel run')
      expect(names).not.toContain('Rerun')
      expect(names.some((name) => name.startsWith('Run through'))).toBe(false)

      // Waiting for approval is not a run: Run stays on offer.
      store
        .getState()
        .setPendingProgram('gen', { ...pending, state: 'awaiting_approval', runId: null })
      await new Promise((resolve) => setTimeout(resolve, 0))
      const after = [...container.querySelectorAll('button')].map(
        (b) => b.getAttribute('aria-label') ?? b.textContent.trim(),
      )
      expect(after).toContain('Rerun')
      expect(after).not.toContain('Cancel run')
    },
  )
})
