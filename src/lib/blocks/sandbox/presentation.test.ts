import { describe, expect, test } from 'bun:test'
import {
  applyPresentation,
  chromeInsetsNow,
  computeChromeInsets,
  onChromeInsets,
} from './presentation'
import { detectSurfaceDarkTheme, isDarkCssColor } from '../scenery/layout'

describe('host chrome safe-area insets & backdrop luminance detection', () => {
  test('computeChromeInsets derives sidebar, top pill, and composer safe areas without wasting center space', () => {
    const insets = computeChromeInsets(
      { width: 1440, height: 900 },
      [
        // Desktop floated liquid-glass sidebar on left
        { x: 0, y: 0, width: 268, height: 896 },
        // Top-left Show conversation pill
        { x: 280, y: 8, width: 148, height: 34 },
        // Centered floating composer at bottom
        { x: 420, y: 744, width: 640, height: 136 },
      ],
    )
    expect(insets.left).toBe(278)
    expect(insets.top).toBe(52)
    expect(insets.bottom).toBe(166)
    expect(insets.right).toBe(12)
    expect(insets.clearRect.x).toBe(278)
    expect(insets.clearRect.y).toBe(52)
    expect(insets.clearRect.width).toBe(1440 - 278 - 12)
    expect(insets.clearRect.height).toBe(900 - 52 - 166)
  })

  test('applyPresentation sets CSS custom properties --theorem-chrome-* and notifies subscribers', () => {
    const seen: Array<{ left: number; bottom: number }> = []
    const stop = onChromeInsets((v) => seen.push({ left: v.left, bottom: v.bottom }))
    applyPresentation({
      mode: 'expanded',
      width: 1440,
      height: 900,
      exclusions: [
        { x: 0, y: 0, width: 256, height: 900 },
        { x: 400, y: 760, width: 640, height: 120 },
      ],
    })
    stop()
    const root = document.documentElement
    expect(root.style.getPropertyValue('--theorem-chrome-left')).toBe('266px')
    expect(root.style.getPropertyValue('--theorem-chrome-bottom')).toBe('150px')
    expect(chromeInsetsNow().left).toBe(266)
    expect(seen.at(-1)).toEqual({ left: 266, bottom: 150 })
  })

  test('isDarkCssColor & detectSurfaceDarkTheme adapt to dark underwater backdrops even in a light shell', () => {
    expect(isDarkCssColor('#0a2a38')).toBe(true)
    expect(isDarkCssColor('rgb(10, 42, 56)')).toBe(true)
    expect(isDarkCssColor('#dce6ec')).toBe(false)
    expect(isDarkCssColor('transparent')).toBeNull()

    const darkHost = document.createElement('div')
    darkHost.style.backgroundColor = 'rgb(10, 42, 56)'
    expect(detectSurfaceDarkTheme(darkHost)).toBe(true)

    const lightHost = document.createElement('div')
    lightHost.style.backgroundColor = 'rgb(220, 230, 236)'
    expect(detectSurfaceDarkTheme(lightHost)).toBe(false)
  })
})
