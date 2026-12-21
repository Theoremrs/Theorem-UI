import { beforeEach, describe, expect, test } from 'bun:test'
import { lodForZoom, useScopedCanvasViews } from './scoped-views'

describe('scoped multi-canvas views (C-06, C-10, C-11, AC-23, AC-26)', () => {
  beforeEach(() => {
    useScopedCanvasViews.getState().reset()
    window.localStorage?.clear()
  })

  test('keeps distinct views usable when the localStorage getter throws', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Storage access denied', 'SecurityError')
      },
    })

    try {
      const store = useScopedCanvasViews.getState()
      const left = store.openView('left', 'space:canvas:alpha')
      const right = store.openView('right', 'space:canvas:alpha')
      expect(left).toMatchObject({ hasViewport: false, lod: 'interactive' })
      expect(left.viewport).toEqual({ x: 0, y: 0, zoom: 1 })

      const viewport = { x: 45, y: -20, zoom: 0.35 }
      store.setViewport('left', viewport)
      const { views } = useScopedCanvasViews.getState()
      expect(views.left).toMatchObject({
        hasViewport: true,
        viewport,
        lod: 'compact',
      })
      expect(views.right).toBe(right)
      expect(right).toMatchObject({
        hasViewport: false,
        viewport: { x: 0, y: 0, zoom: 1 },
        lod: 'interactive',
      })
    } finally {
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor)
      else Reflect.deleteProperty(window, 'localStorage')
    }
  })

  test('two open views of one canvas and a view of another keep independent viewport, selection, and editor focus', () => {
    const store = useScopedCanvasViews.getState()
    store.openView('view-a-left', 'space:canvas:alpha')
    store.openView('view-a-right', 'space:canvas:alpha')
    store.openView('view-b', 'space:canvas:beta')

    store.setViewport('view-a-left', { x: 120, y: -40, zoom: 0.35 })
    store.setSelection('view-a-left', ['node-1'])
    store.setActiveEditorNode('view-a-left', 'node-1')

    store.setViewport('view-a-right', { x: -300, y: 80, zoom: 1.25 })
    store.setSelection('view-a-right', ['node-2'])
    store.setOutlineMode('view-a-right', true)

    const { views } = useScopedCanvasViews.getState()
    expect(views['view-a-left']?.viewport).toEqual({ x: 120, y: -40, zoom: 0.35 })
    expect(views['view-a-left']?.lod).toBe('compact')
    expect(views['view-a-left']?.selection).toEqual(['node-1'])
    expect(views['view-a-left']?.activeEditorNodeId).toBe('node-1')

    expect(views['view-a-right']?.viewport).toEqual({ x: -300, y: 80, zoom: 1.25 })
    expect(views['view-a-right']?.lod).toBe('interactive')
    expect(views['view-a-right']?.selection).toEqual(['node-2'])
    expect(views['view-a-right']?.activeEditorNodeId).toBeNull()
    expect(views['view-a-right']?.outlineMode).toBe(true)

    expect(views['view-b']?.selection).toEqual([])
    expect(useScopedCanvasViews.getState().viewsForCanvas('space:canvas:alpha')).toHaveLength(2)

    // Closing one view drops only its ephemeral state and persists its viewport for later restore.
    store.closeView('view-a-left')
    expect(useScopedCanvasViews.getState().views['view-a-left']).toBeUndefined()
    expect(useScopedCanvasViews.getState().viewsForCanvas('space:canvas:alpha')).toHaveLength(1)

    const reopened = useScopedCanvasViews
      .getState()
      .openView('view-a-left', 'space:canvas:alpha')
    expect(reopened.viewport).toEqual({ x: 120, y: -40, zoom: 0.35 })
    expect(reopened.hasViewport).toBe(true)
    expect(reopened.lod).toBe(lodForZoom(0.35))
  })
})
