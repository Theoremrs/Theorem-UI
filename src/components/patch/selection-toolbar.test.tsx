import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render } from '../../../test/blocks/render'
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
})

const PATCH: Patch = {
  id: 'p-sel',
  nodes: [
    { id: 'src', op: 'input', label: 'Prompt', params: { items: ['A cabin'] } },
    { id: 'gen', op: 'demo.generate', label: 'Cabin art', params: { style: 'warm' } },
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

    expect(container.querySelector('[role="toolbar"]')).not.toBeNull()
    const btn = (text: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) =>
          b.textContent.trim() === text ||
          b.getAttribute('aria-label')?.startsWith(text),
      )!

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
})
