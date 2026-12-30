import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { useStore } from '@xyflow/react'
import { act } from 'react'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import {
  SharedCanvasHost,
  SharedCanvasProvider,
  isEditableFocusTarget,
  styleForCanvasEdge,
} from './shared-canvas-host'
import { savePersistedViewport, useScopedCanvasViews } from '@/lib/canvas/scoped-views'

beforeEach(() => {
  useScopedCanvasViews.setState({ owner: { tenantId: 'fixture', principalId: 'alice' } })
})

afterEach(() => {
  cleanup()
  useScopedCanvasViews.getState().reset()
  window.localStorage.clear()
})

describe('SharedCanvasHost operational consolidation', () => {
  test('styleForCanvasEdge uses semantic CSS token fallback and distinguishes proposed vs committed', () => {
    const committed = styleForCanvasEdge({})
    expect(committed.stroke).toContain('--line-control')
    expect(committed.strokeDasharray).toBeUndefined()

    const proposed = styleForCanvasEdge({ proposed: true, userColor: '#f59e0b' })
    expect(proposed.stroke).toBe('#f59e0b')
    expect(proposed.strokeDasharray).toBe('6 4')
  })

  test('mounts inside SharedCanvasProvider without duplicate providers, persists viewport, and toggles accessible outline', async () => {
    savePersistedViewport(
      useScopedCanvasViews.getState().owner,
      'program:heterogeneous-1',
      'program-view:program:heterogeneous-1',
      { x: 120, y: 45, zoom: 0.75 },
    )

    const { container } = await render(
      <SharedCanvasProvider>
        <div style={{ width: 960, height: 600 }}>
          <SharedCanvasHost
            canvasId="program:heterogeneous-1"
            canvasViewId="program-view:program:heterogeneous-1"
            title="Heterogeneous Artifact Graph"
            showHeader={false}
            nodes={[
              {
                id: 'compute',
                position: { x: 0, y: 0 },
                data: { label: 'Compute Metrics' },
              },
              {
                id: 'artifact',
                position: { x: 300, y: 0 },
                data: { label: 'Mixed Poster' },
              },
            ]}
            edges={[{ id: 'e1', source: 'compute', target: 'artifact' }]}
          />
        </div>
      </SharedCanvasProvider>,
    )

    const host = container.querySelector('[data-slot="shared-canvas-host"]')
    expect(host?.getAttribute('data-canvas-id')).toBe('program:heterogeneous-1')
    expect(host?.getAttribute('data-canvas-lod')).toBe('summary')

    // Toggle accessible Outline view from the floating host control bar.
    const outlineBtn = buttonNamed(container, 'Outline')
    expect(outlineBtn).toBeDefined()
    await click(outlineBtn!)
    expect(container.textContent).toContain('Compute Metrics')
    expect(container.textContent).toContain('Mixed Poster')
    expect(container.textContent).toContain('compute → artifact')

    // Return to spatial canvas.
    const backBtn = buttonNamed(container, 'Back to spatial canvas')
    expect(backBtn).toBeDefined()
    await act(async () => {
      backBtn!.click()
    })
    expect(container.querySelector('[data-slot="shared-canvas-host"]')).not.toBeNull()
  })

  test('keeps the first fit queued until a viewport is received and does not refit on node updates', async () => {
    function FitState() {
      const queued = useStore((state) => state.fitViewQueued)
      return <output data-fit-queued={queued} />
    }

    const canvas = (x: number) => (
      <SharedCanvasProvider>
        <SharedCanvasHost
          canvasId="space:canvas:board"
          canvasViewId="board-view"
          title="Board"
          nodes={[{ id: 'note', position: { x, y: 30 }, data: {} }]}
          edges={[]}
        >
          <FitState />
        </SharedCanvasHost>
      </SharedCanvasProvider>
    )

    const { container, rerender } = await render(canvas(80))
    const isFitQueued = () =>
      container.querySelector('output')?.getAttribute('data-fit-queued')
    expect(isFitQueued()).toBe('true')

    const viewport = { x: 96, y: 117, zoom: 0.83 }
    await act(async () => {
      useScopedCanvasViews.getState().setViewport('board-view', viewport)
    })
    await rerender(canvas(170))
    expect(isFitQueued()).toBe('false')
    expect(useScopedCanvasViews.getState().views['board-view']?.viewport).toEqual(
      viewport,
    )

    await rerender(null)
    await rerender(canvas(170))
    expect(isFitQueued()).toBe('false')
    expect(useScopedCanvasViews.getState().views['board-view']?.viewport).toEqual(
      viewport,
    )
  })

  test('recreates ReactFlow with the new owner after a cached document returns', async () => {
    const originalFetch = window.fetch
    const originalUrl = window.location.href
    const { happyDOM } = window as unknown as {
      happyDOM: { setURL: (url: string) => void }
    }
    happyDOM.setURL('https://viewport.test/')
    useScopedCanvasViews.setState({ owner: { tenantId: 'fixture', principalId: 'alice' } })
    window.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(new URL(new Request(input, init).url).pathname).toBe('/api/chat/v1/bootstrap')
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        tenantId: 'fixture',
        principalId: 'bob',
        csrfToken: 'fixture-csrf',
        projects: { items: [] },
        uploadLimits: { maxCount: 1, maxTotalBytes: 1024 },
      })
    }, { preconnect: originalFetch.preconnect })

    function Transform() {
      const transform = useStore((state) => state.transform)
      return <output>{transform.join(',')}</output>
    }

    try {
      const { container } = await render(
        <SharedCanvasProvider>
          <SharedCanvasHost canvasId="shared" canvasViewId="space:shared" title="Shared" nodes={[]} edges={[]}>
            <Transform />
          </SharedCanvasHost>
        </SharedCanvasProvider>,
      )
      const oldView = container.querySelector('output')
      expect(oldView).not.toBeNull()
      expect(useScopedCanvasViews.getState().owner?.principalId).toBe('alice')
      await act(async () => {
        useScopedCanvasViews.getState().setViewport('space:shared', { x: 24, y: 35, zoom: 1.5 })
      })
      await act(async () => {
        window.dispatchEvent(new Event('pagehide'))
      })
      expect(container.querySelector('output')).toBeNull()
      const returned = Object.assign(new Event('pageshow'), { persisted: true })
      await act(async () => {
        window.dispatchEvent(returned)
      })
      const newView = container.querySelector('output')
      expect(newView).not.toBeNull()
      expect(newView).not.toBe(oldView)
      expect(newView?.textContent).toBe('0,0,1')
      expect(useScopedCanvasViews.getState().owner?.principalId).toBe('bob')
      expect(useScopedCanvasViews.getState().views['space:shared']?.viewport).toEqual({ x: 0, y: 0, zoom: 1 })
    } finally {
      cleanup()
      window.fetch = originalFetch
      happyDOM.setURL(originalUrl)
    }
  })

  test('isEditableFocusTarget yields canvas shortcuts to Editor.js, CodeMirror, and form inputs', () => {
    const input = document.createElement('input')
    expect(isEditableFocusTarget(input)).toBe(true)

    for (const className of ['codex-editor', 'cm-editor']) {
      const editor = document.createElement('div')
      editor.className = className
      const child = document.createElement('p')
      editor.appendChild(child)
      expect(isEditableFocusTarget(child)).toBe(true)
    }

    const plain = document.createElement('button')
    expect(isEditableFocusTarget(plain)).toBe(false)
  })
})
