import { pageForCredential } from '../../../test/session-page'
import { beforeEach, describe, expect, test } from 'bun:test'
import {
  invalidateCanvasViewportOwner,
  startCanvasViewportOwner,
  lodForZoom,
  useScopedCanvasViews,
} from './scoped-views'

describe('scoped multi-canvas views (C-06, C-10, C-11, AC-23, AC-26)', () => {
  beforeEach(() => {
    invalidateCanvasViewportOwner()
    useScopedCanvasViews.setState({ owner: { tenantId: 'fixture', principalId: 'alice' } })
    window.localStorage.clear()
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

describe('persisted participant viewport isolation', () => {
  const canvasId = 'shared-space'
  const viewId = 'space:shared-space'
  const viewport = { x: 22, y: 33, zoom: 1.5 }
  const store = useScopedCanvasViews.getState
  const reply = (tenantId: string, principalId: string) => Response.json({
    schema: 'theorem.chat.bootstrap.v1',
    tenantId,
    principalId,
    csrfToken: 'fixture-csrf',
    projects: { items: [] },
    uploadLimits: { maxCount: 1, maxTotalBytes: 1024 },
  })

  function fakeBootstrap(handler: () => Response | Promise<Response>) {
    const originalFetch = window.fetch
    const originalUrl = window.location.href
    const { happyDOM } = window as unknown as {
      happyDOM: { setURL: (url: string) => void }
    }
    happyDOM.setURL('https://viewport.test/')
    window.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(new URL(new Request(input, init).url).pathname).toBe('/api/chat/v1/bootstrap')
      return handler()
    }, { preconnect: originalFetch.preconnect })
    return () => {
      window.fetch = originalFetch
      happyDOM.setURL(originalUrl)
      invalidateCanvasViewportOwner()
      window.localStorage.clear()
    }
  }

  test('same owner restores across mounts and reload, different principal and tenant start fresh', async () => {
    let tenant = 'tenant-one'
    let principal = 'alice'
    const visit = pageForCredential()
    const restore = fakeBootstrap(() => {
      visit(JSON.stringify([tenant, principal]))
      return reply(tenant, principal)
    })
    const oldKey = 'theorem:canvas-view:v1:shared-space:space%3Ashared-space'
    try {
      invalidateCanvasViewportOwner()
      window.localStorage.setItem(oldKey, JSON.stringify({ x: 900, y: 800, zoom: 0.4 }))
      await startCanvasViewportOwner()
      expect(store().openView(viewId, canvasId).hasViewport).toBeFalse()
      store().setViewport(viewId, viewport)
      store().setSelection(viewId, ['note'])
      store().closeView(viewId)
      expect(store().openView(viewId, canvasId)).toMatchObject({ viewport, selection: [] })

      const oldEpoch = store().epoch
      principal = 'bob'
      invalidateCanvasViewportOwner()
      expect(store().views[viewId]).toBeUndefined()
      await startCanvasViewportOwner()
      const bob = store().openView(viewId, canvasId)
      expect(bob).toMatchObject({ hasViewport: false, selection: [] })
      store().setViewport(viewId, viewport, oldEpoch)
      store().closeView(viewId, oldEpoch)
      expect(store().views[viewId]).toBe(bob)

      principal = 'alice'
      tenant = 'tenant-two'
      invalidateCanvasViewportOwner()
      await startCanvasViewportOwner()
      expect(store().openView(viewId, canvasId).hasViewport).toBeFalse()

      tenant = 'tenant-one'
      invalidateCanvasViewportOwner()
      await startCanvasViewportOwner()
      expect(store().openView(viewId, canvasId)).toMatchObject({ viewport, selection: [] })
      expect(window.localStorage.getItem(oldKey)).toContain('900')
    } finally {
      restore()
    }
  })

  test('obsolete bootstrap cannot attach and unknown identity writes only to memory', async () => {
    let enter!: () => void
    let finish!: (value: Response) => void
    const requested = new Promise<void>((resolve) => { enter = resolve })
    const delayed = new Promise<Response>((resolve) => { finish = resolve })
    let response: () => Response | Promise<Response> = () => {
      enter()
      return delayed
    }
    const restore = fakeBootstrap(() => response())
    try {
      invalidateCanvasViewportOwner()
      const obsolete = startCanvasViewportOwner()
      await requested
      invalidateCanvasViewportOwner()
      response = () => reply('tenant-one', '')
      await startCanvasViewportOwner()
      finish(reply('tenant-one', 'alice'))
      await obsolete
      expect(store().owner).toBeNull()
      expect(store().openView(viewId, canvasId).hasViewport).toBeFalse()
      store().setViewport(viewId, viewport)
      expect(store().views[viewId]?.viewport).toEqual(viewport)
      expect(window.localStorage.length).toBe(0)
      store().closeView(viewId)
      expect(store().openView(viewId, canvasId).hasViewport).toBeFalse()
    } finally {
      restore()
    }
  })
})
