import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  CanvasEmbedDepthContext,
  MAX_CANVAS_EMBED_DEPTH,
  PROJECTION_RENDERERS,
  projectionRendererFor,
} from './projection-renderers'

describe('PROJECTION_RENDERERS embedded object projections (B-05 / B-06 / N-01)', () => {
  test('registers canvas, thread, metric, and record-table renderers while keeping transclusion unassigned', () => {
    expect(projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.canvas')).toBeDefined()
    expect(projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.thread')).toBeDefined()
    expect(projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.metric')).toBeDefined()
    expect(projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.record-table')).toBeDefined()
    expect(projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.transclusion')).toBeUndefined()
  })

  test('canvas embed guards cycles and excessive nesting depth without throwing', () => {
    const CanvasRenderer = projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.canvas')!
    const normal = renderToStaticMarkup(
      <CanvasRenderer reference={{ id: 'space-a', type: 'view' }} />,
    )
    expect(normal).toContain('data-canvas-id="space-a"')
    expect(normal).toContain('Live canvas reference')

    const cycle = renderToStaticMarkup(
      <CanvasEmbedDepthContext.Provider value={{ depth: 1, ancestors: ['space-a'] }}>
        <CanvasRenderer reference={{ id: 'space-a', type: 'view' }} />
      </CanvasEmbedDepthContext.Provider>,
    )
    expect(cycle).toContain('data-recursion-guarded="true"')
    expect(cycle).toContain('cycle prevented')

    const tooDeep = renderToStaticMarkup(
      <CanvasEmbedDepthContext.Provider
        value={{ depth: MAX_CANVAS_EMBED_DEPTH, ancestors: ['s1', 's2', 's3', 's4'] }}
      >
        <CanvasRenderer reference={{ id: 'space-5', type: 'view' }} />
      </CanvasEmbedDepthContext.Provider>,
    )
    expect(tooDeep).toContain('data-recursion-guarded="true"')
    expect(tooDeep).toContain('depth limit')
  })

  test('metric embed differentiates pinned revision snapshots from live references', () => {
    const MetricRenderer = projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.metric')!
    const pinned = renderToStaticMarkup(
      <MetricRenderer
        reference={{ id: 'metric-word-count', type: 'view', pinnedRevision: '42' }}
      />,
    )
    expect(pinned).toContain('Pinned metric snapshot (42)')
  })
})
