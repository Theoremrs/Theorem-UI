// SOURCING: bun:test over the region a page uses, mounted with React into happy-dom.
// The document owner is test/studio/graphene.ts, kept to Theorem's contract.
import { act } from 'react'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SHAPE, dune, owner, sha } from '../../../test/studio/graphene'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { NativeRefused } from '@/lib/studio/graphene'
import { addControl, bindingsOf, makeInterface } from '@/lib/studio/interface'
import type { StudioInterface } from '@/lib/studio/interface'
import { compilePlan } from '@/lib/studio/plan'
import { createSession } from '@/lib/studio/session'
import { useStudioSettings } from '@/lib/studio/settings'
import { interfaceStore } from '@/lib/studio/store'
import { useStore } from 'zustand'
import { DrawingTools } from './native-tools'
import { StudioRegion } from './region'
import { studioDrawings, useNatives, useRunner } from './use-studio'

const real = { ...studioDrawings }
let doc: ReturnType<typeof owner>
let heard: ((revision: string) => void) | undefined
beforeEach(() => {
  localStorage.clear()
  doc = owner([dune('17', 500), dune('18', 1744)])
  studioDrawings.current = { ...doc.port, add: async () => ({ revision: doc.head(), changes: [], replayed: false }) }
  studioDrawings.follow = (_, on) => {
    heard = on
    return () => (heard = undefined)
  }
  useStudioSettings.setState({ on: { graph: true, pages: true, canvas: false, native: true } })
})
afterEach(async () => {
  await cleanup()
  localStorage.clear()
  Object.assign(studioDrawings, real)
})

const landscape = () => {
  const held = makeInterface('Landscape', { record: 'program-draft:a', content: 'program:sha256:a' }, [])
  const target = { engine: 'graphene' as const, documentId: 'graphene.dunes' }
  return [
    { label: 'Dune height', kind: 'number' as const, limits: { min: 0, max: 3000 }, target: { ...target, kind: 'nativeInput' as const, nodeId: '18', inputIndex: 2, schema: SHAPE } },
    { label: 'Landscape', kind: 'artwork' as const, target: { ...target, kind: 'nativeRender' as const } },
  ].reduce<StudioInterface>(addControl, held)
}

function Shown({ held }: { held: StudioInterface }) {
  const runner = useRunner(held.controls, undefined)
  const natives = useNatives(held.controls)
  return (
    <StudioRegion title={held.title} plan={compilePlan(held.design, bindingsOf(held, `sha256:${'0'.repeat(64)}`))} controls={held.controls} runner={runner} natives={natives} />
  )
}

const button = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll('button')].find((one) => (one.getAttribute('aria-label') ?? one.textContent) === name)
const press = (container: HTMLElement, name: string) => act(async () => button(container, name)!.click())
const picture = (container: HTMLElement) => container.querySelector('figure')
const type = async (container: HTMLElement, value: string) => {
  const input = container.querySelector<HTMLInputElement>('input[inputmode]')!
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.blur()
  })
}

test('S09: a control on a drawing previews, applies to one input, and is taken back', async () => {
  const { container } = await render(<Shown held={landscape()} />)
  await waitFor(() => picture(container))
  const accepted = picture(container)!.dataset.digest
  await type(container, '1564')
  await waitFor(() => picture(container)!.dataset.look === '')
  expect(picture(container)!.dataset.digest).not.toBe(accepted)
  expect(container.textContent).toContain('Not applied yet')
  expect(container.textContent).toContain('Dune height: 1744 to 1564')
  expect(doc.now().map(({ value }) => value)).toEqual([500, 1744])

  await press(container, 'Apply')
  await waitFor(() => button(container, 'Restore the one before'))
  expect(doc.now().map(({ value }) => value)).toEqual([500, 1564])
  await press(container, 'Restore the one before')
  await waitFor(() => picture(container)!.dataset.digest === accepted)
  expect(doc.now().map(({ value }) => value)).toEqual([500, 1744])
})

test('S23: a caption or a layout change asks the drawing engine for nothing', async () => {
  const held = landscape()
  const view = await render(<Shown held={held} />)
  await waitFor(() => picture(view.container))
  const asked = doc.calls.length
  const shown = view.container.querySelector('img')
  const captioned = structuredClone(held)
  captioned.design.children[0]!.children!.reverse()
  captioned.design.children[0]!.children!.find(({ id }) => id === 'interface-title')!.content = 'A quieter title'
  await view.rerender(<Shown held={captioned} />)
  await act(() => Bun.sleep(300))
  expect(view.container.textContent).toContain('A quieter title')
  expect(doc.calls).toHaveLength(asked)
  // The same picture element: nothing was loaded again.
  expect(view.container.querySelector('img')?.getAttribute('src')).toBe(shown?.getAttribute('src'))
})

test('S10: with no engine the last picture stays, marked, with a way on', async () => {
  const { container } = await render(<Shown held={landscape()} />)
  await waitFor(() => picture(container))
  const accepted = picture(container)!.dataset.digest
  doc.fail(new NativeRefused('graphene_worker_unavailable', 503))
  await type(container, '900')
  await waitFor(() => container.querySelector('[role=alert]'))
  expect(container.querySelector('[role=alert]')!.textContent).toBe('The drawing engine is not running. Your values are kept here.')
  expect(picture(container)!.dataset).toMatchObject({ digest: accepted, stale: '' })
  doc.fail()
  await press(container, 'Try again')
  await waitFor(() => picture(container)!.dataset.look === '')
  expect(picture(container)!.dataset.stale).toBeUndefined()
})

test('S10: a change made elsewhere is not written over, and is shown when asked for', async () => {
  const { container } = await render(<Shown held={landscape()} />)
  await waitFor(() => picture(container))
  await type(container, '900')
  await waitFor(() => picture(container)!.dataset.look === '')
  doc.move([dune('17', 500), dune('18', 2000)])
  await act(async () => heard!(doc.head()))
  expect(button(container, 'Apply')).toBeUndefined()
  await press(container, 'Show it as it is now')
  await waitFor(() => container.textContent.includes('Dune height: 2000 to 900'))
  expect(doc.now()[1]!.value).toBe(2000)
})

test('S01: with artwork controls off nothing is asked of the engine', async () => {
  useStudioSettings.setState({ on: { graph: true, pages: true, canvas: false, native: false } })
  const { container } = await render(<Shown held={landscape()} />)
  await act(() => Bun.sleep(20))
  expect(doc.calls).toEqual([])
  expect(container.textContent).toContain('Artwork controls are off in Settings.')
})

test('an input is bound by its own address, told apart from others of its name', async () => {
  const held = landscape()
  const session = createSession('one', { held: { ...held, controls: held.controls.filter(({ kind }) => kind === 'artwork') } }, interfaceStore())
  function Tools() {
    return <DrawingTools held={useStore(session.store).held} session={session} />
  }
  const { container } = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Tools />
    </QueryClientProvider>,
  )
  await waitFor(() => button(container, 'Expose Dune 2 Y'))
  expect(button(container, 'Expose Dune 1 Y')).toBeDefined()
  await press(container, 'Expose Dune 2 Y')
  expect(session.store.getState().held.controls.at(-1)).toMatchObject({
    kind: 'number',
    limits: { min: 0, max: 3488 },
    target: { kind: 'nativeInput', documentId: 'graphene.dunes', nodeId: '18', inputIndex: 2, schema: SHAPE },
  })
})

test('S09: an input that changed shape is out of use until the person binds it again, as the same control', async () => {
  const session = createSession('one', { held: landscape() }, interfaceStore())
  // The same address now takes a point.
  const reshaped = sha('point')
  doc.move([dune('17', 500), dune('18', [3, 4], { kind: 'dvec2', schema: reshaped })])
  function Both() {
    const held = useStore(session.store).held
    return (
      <>
        <Shown held={held} />
        <DrawingTools held={held} session={session} />
      </>
    )
  }
  const { container } = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Both />
    </QueryClientProvider>,
  )
  await waitFor(() => button(container, 'Bind again Dune 2 Y'))
  expect(container.textContent).toContain('This input changed shape since it was bound. Bind it again to use it.')
  expect(doc.calls).not.toContain('preview')
  const before = session.store.getState().held
  await press(container, 'Bind again Dune 2 Y')
  const after = session.store.getState().held
  expect(after.controls.map(({ id }) => id)).toEqual(before.controls.map(({ id }) => id))
  expect(after.design).toEqual(before.design)
  const bound = (held: StudioInterface) => held.controls.find(({ target }) => target.kind === 'nativeInput')
  expect(bound(after)).toMatchObject({ kind: 'point', target: { nodeId: '18', inputIndex: 2, schema: reshaped } })
  await waitFor(() => container.querySelector('[aria-label="Dune height X"]') ?? container.querySelectorAll('input[inputmode]').length === 2)
  expect(container.textContent).not.toContain('Bind it again to use it.')
  // One step, which one undo takes back.
  await act(async () => session.undo())
  expect(bound(session.store.getState().held)).toEqual(bound(before))
})
