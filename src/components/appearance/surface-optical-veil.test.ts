import { describe, expect, test } from 'bun:test'
import { parseOuterBoxShadows } from './surface-optical-veil'

describe('parseOuterBoxShadows', () => {
  test('keeps outer shadows in order and skips inset and invisible ones', () => {
    // The dark composer elevation as Chromium and Gecko serialise it, with
    // the glass utility's inset rims and a zero-alpha layer mixed in.
    const shadows = parseOuterBoxShadows(
      'rgba(255, 255, 255, 0.12) 0px 1px 0px 0px inset, rgba(0, 0, 0, 0.55) 0px 0px 0px 1px, rgba(0, 0, 0, 0) 0px 1px 2px 0px, rgba(0, 0, 0, 0.55) 0px 10px 22px -8px',
    )
    expect(shadows).toEqual([
      { x: 0, y: 0, blur: 0, spread: 1, color: 'rgba(0, 0, 0, 0.55)' },
      { x: 0, y: 10, blur: 22, spread: -8, color: 'rgba(0, 0, 0, 0.55)' },
    ])
  })

  test('reads colour functions with nested commas and none', () => {
    expect(parseOuterBoxShadows('none')).toEqual([])
    expect(parseOuterBoxShadows('0 4px 8px -4px rgb(0 0 0 / 0.6)')).toEqual([
      { x: 0, y: 4, blur: 8, spread: -4, color: 'rgb(0 0 0 / 0.6)' },
    ])
  })
})
