import { expect, test } from 'bun:test'
import { CHROMES, newChrome, placeRegion, regionsIn } from './chrome'
import { studioBindings, takesValue } from './contract'
import { shiftLayer } from './design'
import { bindingsOf, removeControl } from './interface'
import { compilePlan, drawnControls } from './plan'

const DIGEST = `sha256:${'0'.repeat(64)}`

test('a graph’s own panel is a design of the app’s parts, and binds nothing of a graph', () => {
  const held = newChrome('program')
  const bindings = studioBindings.parse(bindingsOf(held, DIGEST))
  expect(bindings.program).toBeUndefined()
  expect(bindings.controls.map(({ target }) => target)).toEqual([
    { kind: 'hostRegion', region: 'command.bar' },
    { kind: 'hostRegion', region: 'selection.inspector' },
    { kind: 'hostRegion', region: 'run.history' },
  ])
  expect(bindings.controls.some(takesValue)).toBe(false)
  expect(compilePlan(held.design, bindings).limits).toEqual([])
})

test('a canvas has a panel of its own, with the parts a canvas has', () => {
  expect([...regionsIn(newChrome('patch'))]).toEqual(['command.bar', 'selection.inspector'])
  expect(CHROMES.patch.id).not.toBe(CHROMES.program.id)
})

test('S02: putting parts in another order moves their places and leaves what they are', () => {
  const held = newChrome('program')
  const runs = held.controls.find(({ target }) => target.kind === 'hostRegion' && target.region === 'run.history')!
  const moved = { ...held, design: shiftLayer(shiftLayer(held.design, runs.node, -1), runs.node, -1) }
  expect(drawnControls(compilePlan(moved.design, bindingsOf(moved, DIGEST)).root)[0]).toBe(runs.id)
  expect(moved.controls).toBe(held.controls)
})

test('a part put away can be placed again, once', () => {
  const held = newChrome('program')
  const without = removeControl(held, held.controls[1]!.id)
  expect(regionsIn(without).has('selection.inspector')).toBe(false)
  expect([...regionsIn(placeRegion(without, 'selection.inspector'))]).toHaveLength(3)
})

test('a part the app does not have is not one a design can name', () => {
  const held = newChrome('program')
  const bindings = bindingsOf(held, DIGEST)
  const [first] = bindings.controls
  const forged = { ...bindings, controls: [{ ...first!, target: { kind: 'hostRegion', region: 'approval' } }] }
  expect(studioBindings.safeParse(forged).success).toBe(false)
})
