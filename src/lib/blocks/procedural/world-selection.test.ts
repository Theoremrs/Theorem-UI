// SOURCING: bun:test over the per-world selection store (world-selection.ts).
import { expect, test } from 'bun:test'
import { selectionOf, setSelection } from './world-selection'

test('a pick made in one view of a world is what every view of it reads', () => {
  const world = {}
  const shadedView = { world }
  const asciiView = { world }
  setSelection(shadedView.world, { nodeId: 'contour', stateDigest: 'd1' })
  expect(selectionOf(asciiView.world)?.nodeId).toBe('contour')
})

test('clearing the selection in any view clears it for the world', () => {
  const world = {}
  setSelection(world, { nodeId: 'relief', stateDigest: 'd1' })
  setSelection(world, null)
  expect(selectionOf(world)).toBeNull()
})

test('two worlds keep their own selections', () => {
  const atlas = {}
  const instrument = {}
  setSelection(atlas, { nodeId: 'trails', stateDigest: 'a' })
  expect(selectionOf(instrument)).toBeNull()
  setSelection(instrument, { nodeId: 'contour', stateDigest: 'b' })
  expect(selectionOf(atlas)?.nodeId).toBe('trails')
})
