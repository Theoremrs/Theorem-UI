import { describe, expect, test } from 'bun:test'
import { fitPadding, legibleFontPx, revealCenterY, revealZoom } from './fit'

describe('W6: fit and reveal leave room for the message box, far-out words stay readable', () => {
  test('with no message box the fit keeps its even margin', () => {
    expect(fitPadding(0)).toEqual({ top: 0.2, right: 0.2, bottom: 0.2, left: 0.2 })
  })

  test('with a message box the foot of the fit stands clear of it', () => {
    const padding = fitPadding(140)
    expect(padding.bottom).toBe('164px')
    expect(padding.top).toBe(0.2)
  })

  test('reveal centres a block in the space above the message box, at any zoom', () => {
    expect(revealCenterY(500, 0, 1)).toBe(500)
    // The view centre moves down by half the box, so the block rises by as much.
    expect(revealCenterY(500, 160, 1)).toBe(580)
    expect(revealCenterY(500, 160, 2)).toBe(540)
  })

  test('reveal brings a block taller than the room above the message box down to fit it, no lower than the working tier', () => {
    // 900 px window, 135 px box, 48 px air: 717 px of room.
    expect(revealZoom(1, 600, 900, 135)).toBe(1)
    expect(revealZoom(1, 800, 900, 135)).toBeCloseTo(717 / 800, 5)
    // A block taller still stops at the floor, where its controls still show.
    expect(revealZoom(1, 3000, 900, 135)).toBe(0.72)
    // Zoomed in already: it is never zoomed in further than it was.
    expect(revealZoom(2, 300, 900, 135)).toBe(2)
    // Unknown sizes leave the old behaviour.
    expect(revealZoom(0.5, 0, 900, 135)).toBe(1)
  })

  test('words far out are drawn at a size a person can read, not smaller than that, nor huge', () => {
    // 13 px on screen whatever the zoom: 13 / 0.3 canvas px, rounded.
    expect(legibleFontPx(1)).toBe(13)
    expect(legibleFontPx(0.5)).toBe(26)
    expect(legibleFontPx(0.3)).toBe(43)
    // At a very far zoom the label would outgrow its block: it stops at a ceiling.
    expect(legibleFontPx(0.05)).toBe(72)
    // Never smaller than its own size at full zoom.
    expect(legibleFontPx(3)).toBe(13)
    // A label wraps between words, so what stops it growing is its longest word across a block.
    expect(legibleFontPx(0.3, 'Awaiting approval')).toBe(43)
    expect(legibleFontPx(0.1, 'Awaiting approval')).toBe(56)
    expect(legibleFontPx(0.1, 'Failed')).toBe(72)
  })
})
