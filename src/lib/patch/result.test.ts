import { describe, expect, test } from 'bun:test'
import {
  freeResultOffset,
  keptResultOffset,
  ownerOfResult,
  resultIdFor,
  resultItems,
  resultIsUnder,
  resultPutAway,
  uiPuttingResultAway,
  uiShowingResult,
  uiWithResultOffset,
  wiringNodeOf,
} from './result'
import type { Node } from './types'

const text = { kind: 'text/plain', body: { at: 'inline' as const, value: 'hi' } }

describe('result cards', () => {
  test('a card stands for its transformer when wiring', () => {
    const card = resultIdFor('n_abc')
    expect(ownerOfResult(card)).toBe('n_abc')
    expect(wiringNodeOf(card)).toBe('n_abc')
    expect(ownerOfResult('n_abc')).toBeUndefined()
    expect(wiringNodeOf('n_abc')).toBe('n_abc')
  })

  test('only a result with something in it is worth a card', () => {
    expect(resultItems(undefined)).toBeUndefined()
    expect(resultItems({ freshness: 'empty' })).toBeUndefined()
    expect(
      resultItems({ freshness: 'current', outputs: { out: [] } }),
    ).toBeUndefined()
    expect(
      resultItems({ freshness: 'stale', outputs: { out: [text] } }),
    ).toEqual({ out: [text] })
  })

  test('it sits beside its transformer when there is room', () => {
    const owner = { x: 100, y: 50, w: 256, h: 90 }
    expect(freeResultOffset(owner, { w: 288, h: 160 }, [])).toEqual({
      x: 312,
      y: 0,
    })
    // Something far away is not in the way.
    expect(
      freeResultOffset(owner, { w: 288, h: 160 }, [
        { x: 2000, y: 50, w: 256, h: 90 },
      ]),
    ).toEqual({ x: 312, y: 0 })
  })

  test('it goes under its transformer when the next transformer is already beside it', () => {
    const owner = { x: 0, y: 0, w: 256, h: 90 }
    const next = { x: 320, y: 0, w: 256, h: 90 }
    const under = freeResultOffset(owner, { w: 288, h: 160 }, [next])
    expect(under.x).toBe(0)
    expect(under.y).toBeGreaterThan(owner.h)
    expect(resultIsUnder(under, owner.w)).toBe(true)
    expect(resultIsUnder({ x: 312, y: 0 }, owner.w)).toBe(false)
  })

  test('under the transformer it keeps going down until nothing is in the way', () => {
    const owner = { x: 0, y: 0, w: 256, h: 90 }
    const beside = { x: 320, y: 0, w: 256, h: 90 }
    const below = { x: 0, y: 130, w: 256, h: 120 }
    const spot = freeResultOffset(owner, { w: 288, h: 160 }, [beside, below])
    expect(spot.x).toBe(0)
    // Clear of the node that was under the transformer.
    expect(spot.y).toBeGreaterThanOrEqual(below.y + below.h)
  })

  test('once a person moves it, it stays where they left it relative to the transformer', () => {
    const node: Node = { id: 'n', op: 'x', ui: { x: 10, y: 20 } }
    expect(keptResultOffset(node)).toBeUndefined()
    const moved: Node = { ...node, ui: uiWithResultOffset(node, { x: 40.4, y: 300.6 }) }
    expect(moved.ui).toEqual({ x: 10, y: 20, result: { dx: 40, dy: 301 } })
    expect(keptResultOffset(moved)).toEqual({ x: 40, y: 301 })
  })

  test('a card put away stays away until it is asked for again', () => {
    const node: Node = { id: 'n', op: 'x', ui: { x: 0, y: 0 } }
    expect(resultPutAway(node)).toBe(false)
    const away: Node = { ...node, ui: uiPuttingResultAway(node) }
    expect(resultPutAway(away)).toBe(true)
    const back: Node = { ...away, ui: uiShowingResult(away) }
    expect(resultPutAway(back)).toBe(false)
    expect(back.ui).toEqual({ x: 0, y: 0 })
  })
})
