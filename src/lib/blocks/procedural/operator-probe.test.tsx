import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ProceduralWorld } from './world'
import { OperatorProbe, readProbeSource, resolvePickedProducer } from './operator-probe'
import { resolveThemeTokens } from './interaction-profile'
import type { AuthoredOperatorSpec } from './types'

const source = 'const n = inputs.n;\nreturn { field: { kind: "field", id: "f", width: 2, height: 2, values: [n, n+1, n+2, n+3], units: "m" } };'
const op: AuthoredOperatorSpec = {
  id: 'ramp-source', opType: 'user.ramp', label: 'Ramp', family: 'FIELD', description: '',
  inputs: [{ name: 'n', kind: 'number' }], outputs: [{ name: 'field', kind: 'field' }], source, defaultParams: {},
}
function makeWorld() {
  return new ProceduralWorld({
    id: 'probe', title: 'Probe', outputNodeId: 'render', authoredOperators: [op],
    nodes: [
      { id: 'clock', opType: 'time.clock', label: 'Clock', family: 'TIMING', params: {} },
      { id: 'ramp', opType: op.opType, label: 'Ramp', family: 'FIELD', params: { source: 'unregistered text' } },
      { id: 'box', opType: 'geom.box', label: 'Box', family: 'GEOMETRY', params: {} },
      { id: 'render', opType: 'render.lineScene', label: 'Render', family: 'RENDER', params: {} },
    ],
    edges: [
      { id: 'n', fromNode: 'clock', fromPort: 'time', toNode: 'ramp', toPort: 'n' },
      { id: 'g', fromNode: 'box', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' },
    ],
  })
}
describe('EPG-A14 current evaluation probes', () => {
  test('source, edge, cache and field sample are read from the selected runtime node', () => {
    const world = makeWorld()
    const ev = world.evaluateAt(3, 9)
    const html = renderToStaticMarkup(<OperatorProbe evaluation={ev} nodeId="ramp" edges={world.listEdges()} authored={readProbeSource(world, "ramp")}
      tick={null} tokens={resolveThemeTokens({ theme: 'dusk', reducedMotion: true, reducedTransparency: true })} onSelectNode={() => {}} onPickCell={() => {}} onPickPath={() => {}} />)
    expect(html).toContain('clock.time')
    expect(html).toContain('ramp-source')
    expect(html).toContain('L1–2')
    expect(html).toContain('const n = inputs.n;')
    expect(html).toContain('2 × 2')
    expect(html).toContain('3 m')
    expect(html).toContain(ev.traces.find(t => t.nodeId === 'ramp')!.resourceId!)
    expect(html).not.toContain('unregistered text')
  })

  test('only a current, uniquely owned object in the rendered scene resolves', () => {
    const world = makeWorld()
    const ev = world.evaluateAt(2)
    const mesh = ev.renderScene!.geometry.meshes[0]!
    expect(resolvePickedProducer(ev, mesh.id)?.nodeId).toBe('box')
    expect(resolvePickedProducer(ev, 'other')).toBeNull()
    const duplicate = { ...ev, renderScene: { ...ev.renderScene!, geometry: { ...ev.renderScene!.geometry, meshes: [mesh, { ...mesh }] } } }
    expect(resolvePickedProducer(duplicate, mesh.id)).toBeNull()
    const detached = { ...ev, renderScene: { ...ev.renderScene!, geometry: { ...ev.renderScene!.geometry, meshes: [{ ...mesh }] } } }
    expect(resolvePickedProducer(detached, mesh.id)).toBeNull()
  })
})

test('EPG-A14/A16 keyboard inspection reports original in-scope rows and active values without advancing time', async () => {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const tableSource = 'return { table: { kind: "table", origin: "simulated", sourceId: "tracks", revision: "r1", frame: "plane", axisUnits: "m", valueUnits: "Hz", chunks: [{x:[0,1,1], y:[0,0,0], value:[2,4,8]}] } };'
  const source: AuthoredOperatorSpec = { ...op, opType: 'user.points', id: 'points-source', inputs: [], outputs: [{ name: 'table', kind: 'table' }], source: tableSource }
  const world = new ProceduralWorld({ id: 'tracks', title: 'Tracks', outputNodeId: 'bin', authoredOperators: [source],
    nodes: [
      { id: 'points', opType: source.opType, family: 'DATA', label: 'Tracks', params: {} },
      { id: 'bin', opType: 'data.pointAggregate', family: 'DATA', label: 'Aggregate', params: { width:2,height:1,bounds:[0,0,2,1],reduction:'mean',frame:'plane',axisUnits:'m' } },
    ],
    edges: [{ id:'points:bin',fromNode:'points',fromPort:'table',toNode:'bin',toPort:'table' }],
  })
  const ev = world.evaluateAt(0)
  const selected: unknown[] = []
  const container = document.createElement('div')
  const root = createRoot(container)
  const previous = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  try {
    await act(() => root.render(<OperatorProbe nodeId="bin" evaluation={ev} edges={world.listEdges()} tick={null}
      tokens={resolveThemeTokens({ theme: 'pearl', reducedMotion: true, reducedTransparency: true })}
      onSelectNode={id => selected.push(id)} onPickCell={cell => selected.push(cell)} onPickPath={() => {}} />))
    const button = container.querySelector('button[aria-label^="Inspect field cell"]')!
    await act(() => { button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(selected).toEqual([{ port:'field',x:1,y:0,value:6,units:'Hz' }])
    expect(container.textContent).toContain('Row 2 · (1, 0) · 8')
    expect(container.textContent).not.toContain('Row 0 ·')
    expect(container.textContent).toContain('simulated source · tracks @ r1')
    expect(container.textContent).toContain('2 records · 2 shown · sum 12 · mean 6')
    const edge = [...container.querySelectorAll('button')].find(b => b.textContent === 'points.table')!
    await act(() => { edge.click() })
    expect(selected.at(-1)).toBe('points')
    expect(world.totalCoordinatorTicks).toBe(0)
  } finally {
    await act(() => root.unmount())
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previous)
    world.dispose()
  }
})
