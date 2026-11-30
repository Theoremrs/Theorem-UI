// SOURCING: none — bun:test over ./workbench-seams, rendered into happy-dom through test/blocks/render; a stub stands in for the wasm workbench's layout geometry and pointer entry points
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import type { Box, LayoutGeometry } from './layout-geometry'
import { SEAM, WorkbenchSeams, handleBox, paneBox } from './workbench-seams'

afterEach(cleanup)

const cell = { width: 9, height: 18 }

/** Two panes side by side, the right one split into two stacked panes, as the core reports them. */
const geometry: LayoutGeometry = {
  area: { x: 1, y: 0, width: 98, height: 40 },
  presentation: 'tiled',
  immersive: true,
  gutterCols: 2,
  marginCols: 1,
  panes: [
    {
      group: 1,
      rect: { x: 1, y: 0, width: 48, height: 40 },
      strip: { x: 1, y: 0, width: 48, height: 1 },
      body: { x: 1, y: 1, width: 48, height: 39 },
      focused: true,
      overlay: false,
      panel: { id: 'p1', kind: 'shell', title: 'Shell' },
    },
    {
      group: 2,
      rect: { x: 51, y: 0, width: 48, height: 20 },
      strip: { x: 51, y: 0, width: 48, height: 1 },
      body: { x: 51, y: 1, width: 48, height: 19 },
      focused: false,
      overlay: false,
      panel: null,
    },
    {
      group: 3,
      rect: { x: 51, y: 20, width: 48, height: 20 },
      strip: { x: 51, y: 20, width: 48, height: 1 },
      body: { x: 51, y: 21, width: 48, height: 19 },
      focused: false,
      overlay: false,
      panel: null,
    },
  ],
  splitters: [
    {
      path: '',
      axis: 'columns',
      rect: { x: 49, y: 0, width: 2, height: 40 },
      area: { x: 1, y: 0, width: 98, height: 40 },
    },
    {
      path: '1',
      axis: 'rows',
      rect: { x: 51, y: 20, width: 48, height: 0 },
      area: { x: 51, y: 0, width: 48, height: 40 },
    },
  ],
}

describe('the seams between immersive panes', () => {
  test('every seam is SEAM wide, whichever way the panes meet', () => {
    const [left, top, bottom] = geometry.panes.map((pane) =>
      paneBox(pane, geometry, cell),
    ) as [Box, Box, Box]
    // Side by side, across the two-column gutter.
    expect(top.left - left.right).toBeCloseTo(SEAM)
    expect(bottom.left - left.right).toBeCloseTo(SEAM)
    // Stacked, with no row between them.
    expect(bottom.top - top.bottom).toBeCloseTo(SEAM)
    // At the workspace's edges, across the margin column: the same seam from the window.
    expect(left.left).toBeCloseTo(SEAM)
    expect(top.right).toBeCloseTo(100 * cell.width - SEAM)
    expect(left.top).toBeCloseTo(SEAM)
    expect(left.bottom).toBeCloseTo(40 * cell.height - SEAM)
  })

  test('a pane frame leaves room inside it before the first column of text', () => {
    const [left, top] = geometry.panes.map((pane) =>
      paneBox(pane, geometry, cell),
    ) as [Box, Box]
    expect(top.left).toBeLessThan(51 * cell.width - cell.width / 2)
    expect(left.right).toBeGreaterThan(49 * cell.width + cell.width / 2)
  })

  test('a handle spans its split and is centred on the seam', () => {
    const columns = handleBox(geometry.splitters[0]!, cell)
    expect((columns.left + columns.right) / 2).toBeCloseTo(50 * cell.width)
    expect([columns.top, columns.bottom]).toEqual([0, 40 * cell.height])
    const rows = handleBox(geometry.splitters[1]!, cell)
    expect((rows.top + rows.bottom) / 2).toBeCloseTo(20 * cell.height)
    expect([rows.left, rows.right]).toEqual([51 * cell.width, 99 * cell.width])
  })
})

/** The handle's parts of the wasm workbench: a recorded frame and what the page sent it. */
function stubHost(frame: LayoutGeometry) {
  const sent: string[] = []
  let epoch = 0
  return {
    sent,
    host: {
      layout_geometry: (since: number) =>
        since === 1
          ? undefined
          : JSON.stringify({ epoch: (epoch = 1), geometry: frame }),
      cell_size: () => JSON.stringify(cell),
      grab_splitter: (path: string) => void sent.push(`grab ${path}`),
      pointer: (json: string) =>
        void sent.push(`pointer ${(JSON.parse(json) as { type: string }).type}`),
    },
    epoch: () => epoch,
  }
}

const frames = (n: number) =>
  act(async () => {
    for (let i = 0; i < n; i++)
      await new Promise((done) => requestAnimationFrame(() => done(null)))
  })

describe('WorkbenchSeams', () => {
  test('draws a frame per pane, the focused one marked, and a handle per seam', async () => {
    const { host } = stubHost(geometry)
    const { container } = await render(<WorkbenchSeams host={host} />)
    await frames(2)
    expect(container.querySelector('[data-workbench-seams]')).not.toBeNull()
    expect(container.querySelectorAll('[data-pane-frame]')).toHaveLength(3)
    expect(
      container.querySelector('[data-focused]')?.getAttribute('data-pane-frame'),
    ).toBe('1')
    const handles = [...container.querySelectorAll('[data-seam-handle]')]
    expect(handles.map((h) => h.getAttribute('data-axis'))).toEqual([
      'columns',
      'rows',
    ])
    // The seams never take the pointer from the panes; only the handles do.
    expect(
      container.querySelector('[data-workbench-seams]')!.getAttribute('class'),
    ).toContain('pointer-events-none')
  })

  test('draws nothing while the immersive chrome is off', async () => {
    const { host } = stubHost({ ...geometry, immersive: false })
    const { container } = await render(<WorkbenchSeams host={host} />)
    await frames(2)
    expect(container.querySelector('[data-workbench-seams]')).toBeNull()
    expect(container.querySelector('[data-seam-handle]')).toBeNull()
  })

  test('a maximized pane has no seams to drag', async () => {
    const { host } = stubHost({ ...geometry, presentation: 'maximized' })
    const { container } = await render(<WorkbenchSeams host={host} />)
    await frames(2)
    expect(container.querySelector('[data-seam-handle]')).toBeNull()
  })

  test('a press on a handle takes hold of its splitter and the drag goes to the core', async () => {
    const { host, sent } = stubHost(geometry)
    const { container } = await render(<WorkbenchSeams host={host} />)
    await frames(2)
    const handle = container.querySelector<HTMLElement>(
      '[data-seam-handle="1"]',
    )!
    // happy-dom's pointer capture is a no-op stand-in.
    handle.setPointerCapture = () => {}
    handle.hasPointerCapture = () => false
    const fire = (type: string, init: PointerEventInit = {}) =>
      act(async () => {
        handle.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            button: 0,
            pointerId: 1,
            ...init,
          }),
        )
      })
    await fire('pointermove')
    expect(sent).toEqual([])
    await fire('pointerdown')
    await fire('pointermove', { clientY: 400 })
    await fire('pointerup', { clientY: 400 })
    await fire('pointermove', { clientY: 420 })
    expect(sent).toEqual(['grab 1', 'pointer move', 'pointer up'])
  })
})
