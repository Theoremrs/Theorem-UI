import { describe, expect, test } from 'bun:test'
import { applyPresentation, safeInsets } from './presentation'

describe('the safe region an App keeps its furniture in', () => {
  // Expanded over the workspace at 1393 x 894: the glass sidebar down the
  // left, the "Show conversation" chip at the top, the composer at the foot.
  const sidebar = { x: 0, y: 0, width: 232, height: 894 }
  const chip = { x: 262, y: 12, width: 140, height: 26 }
  const composer = { x: 468, y: 637, width: 697, height: 233 }

  test('each edge clears what the host lays over it', () => {
    expect(
      safeInsets({ mode: 'expanded', width: 1393, height: 894, exclusions: [sidebar, chip, composer] }),
    ).toEqual({ top: 38, right: 0, bottom: 257, left: 232 })
  })

  test('a frame nothing covers has no insets', () => {
    expect(safeInsets({ mode: 'inline', width: 640, height: 360 })).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
  })

  test('a tall panel on the right sets the right inset, not the bottom', () => {
    const dossier = { x: 1100, y: 0, width: 293, height: 894 }
    expect(safeInsets({ mode: 'expanded', width: 1393, height: 894, exclusions: [dossier] })).toEqual({
      top: 0,
      right: 293,
      bottom: 0,
      left: 0,
    })
  })

  test('the insets reach CSS on the root, and are cleared when the cover goes', () => {
    applyPresentation({ mode: 'expanded', width: 1393, height: 894, exclusions: [sidebar, chip, composer] })
    const style = document.documentElement.style
    expect(style.getPropertyValue('--theorem-safe-left')).toBe('232px')
    expect(style.getPropertyValue('--theorem-safe-bottom')).toBe('257px')
    expect(style.getPropertyValue('--theorem-safe-top')).toBe('38px')
    applyPresentation({ mode: 'inline', width: 640, height: 360 })
    expect(style.getPropertyValue('--theorem-safe-left')).toBe('0px')
    expect(style.getPropertyValue('--theorem-safe-bottom')).toBe('0px')
  })
})
