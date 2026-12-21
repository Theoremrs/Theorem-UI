import { afterEach, describe, expect, test } from 'bun:test'
import { useStore } from '@xyflow/react'
import { act } from 'react'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import {
  SharedCanvasHost,
  SharedCanvasProvider,
  isEditableFocusTarget,
  styleForCanvasEdge,
} from './shared-canvas-host'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'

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
    window.localStorage.setItem(
      'theorem:canvas-view:v1:program%3Aheterogeneous-1:program-view%3Aprogram%3Aheterogeneous-1',
      JSON.stringify({ x: 120, y: 45, zoom: 0.75 }),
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

  test('isEditableFocusTarget yields canvas shortcuts to Milkdown, CodeMirror, and form inputs', () => {
    const input = document.createElement('input')
    expect(isEditableFocusTarget(input)).toBe(true)

    const milkdown = document.createElement('div')
    milkdown.className = 'milkdown'
    const child = document.createElement('p')
    milkdown.appendChild(child)
    expect(isEditableFocusTarget(child)).toBe(true)

    const plain = document.createElement('button')
    expect(isEditableFocusTarget(plain)).toBe(false)
  })
})
