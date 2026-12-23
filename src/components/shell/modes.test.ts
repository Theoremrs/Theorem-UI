// SOURCING: bun:test over the modes' own-view rules.
import { expect, test } from 'bun:test'
import { MODES, hasOwnView, navigatorMode } from './modes'

test('the modes with their own view show their own list in the navigator', () => {
  for (const mode of ['index', 'pages', 'spaces', 'notes'] as const) {
    expect(hasOwnView(mode)).toBe(true)
    expect(navigatorMode(mode)).toBe(mode)
  }
})

test('every other mode is not one of them', () => {
  const others = MODES.map((entry) => entry.mode).filter(
    (mode) => !['index', 'pages', 'spaces', 'notes'].includes(mode),
  )
  for (const mode of others) expect(hasOwnView(mode)).toBe(false)
})
