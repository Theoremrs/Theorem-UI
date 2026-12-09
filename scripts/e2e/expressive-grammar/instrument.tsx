// SOURCING: none — authored App source for the EPG D6 proof, built only from public @theorem/procedural primitives
/**
 * Living instrument (EPG D6 B). An ordinary App source the scripted model
 * writes through native `write_app`: a Gray-Scott field kept in explicit
 * delayed state evolves tick by tick on the world's one clock. Its mean
 * concentration is a derived signal that brightens the drawing, and two views
 * (shaded and ASCII) read the same committed frame. Step, seek and pause act
 * on the same clock the agent's `world.advance` / `world.seek` use.
 */
import { useMemo, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ProceduralStageView,
  ProceduralWorld,
  materialSha256,
} from '@theorem/procedural'
import type { AuthoredOperatorSpec, OperatorFamily, ProceduralNodeSpec } from '@theorem/procedural'
import { EXTENSIONS } from './extensions'

const CELLS = `function evaluate(inputs, params, ctx) {
  const f = inputs.field
  if (!f || f.kind !== 'field') throw new Error('cells need a field')
  const W = f.width, H = f.height, S = params.extent
  const pulse = Number.isFinite(inputs.pulse) ? inputs.pulse : 1
  const points = [], colors = [], sizes = [], alphas = []
  let peak = 0
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const v = f.values[j * W + i]
    if (!(v > params.floor)) continue
    peak = Math.max(peak, v)
    const t = Math.min(1, v / params.ceiling)
    points.push([(i / (W - 1) - 0.5) * S, t * params.height, (j / (H - 1) - 0.5) * S])
    colors.push([0.35 + 0.6 * t, 0.42 + 0.3 * t, 0.9 - 0.55 * t])
    sizes.push((1 + 3.5 * t) * pulse)
    alphas.push(0.25 + 0.75 * t)
  }
  const ring = []
  for (let k = 0; k <= 96; k++) {
    const a = (k / 96) * 6.283185307179586
    ring.push([Math.cos(a) * S * 0.56, 0, Math.sin(a) * S * 0.56])
  }
  return { geometry: { kind: 'geometry', meshes: [],
    curves: [{ id: ctx.nodeId + ':rim', groupId: 'rim', tags: ['rim'], points: ring, color: [0.55, 0.52, 0.48], alpha: 0.5, closed: true }],
    points: points.length ? [{ id: ctx.nodeId + ':cells', groupId: 'cells', tags: ['cells'], points, colors, sizes, alphas }] : [],
    metadata: { producer: ctx.nodeId, origin: 'simulated', peak } } }
}`

export const CELLS_OP: AuthoredOperatorSpec = {
  id: 'instrument.cells',
  opType: 'instrument.cells',
  family: 'GEOMETRY',
  label: 'Concentration glyphs',
  description: 'Draws each cell above a floor as a glyph whose height, colour and size follow its concentration.',
  contractVersion: 1,
  inputs: [
    { name: 'field', kind: 'field' },
    { name: 'pulse', kind: 'number', optional: true },
  ],
  outputs: [{ name: 'geometry', kind: 'geometry' }],
  defaultParams: { extent: 14, height: 2.4, floor: 0.04, ceiling: 0.4 },
  source: CELLS,
  sourceSha256: materialSha256(CELLS),
}

const node = (
  id: string,
  opType: string,
  family: OperatorFamily,
  params: Record<string, unknown> = {},
): ProceduralNodeSpec => ({ id, opType, family, label: id, params })
const wire = (fromNode: string, fromPort: string, toNode: string, toPort: string) => ({
  id: `${fromNode}.${fromPort}->${toNode}.${toPort}`,
  fromNode,
  fromPort,
  toNode,
  toPort,
})

const SIDE = 48

export function buildInstrumentWorld(): ProceduralWorld {
  return new ProceduralWorld({
    id: 'living-instrument',
    title: 'Living instrument',
    outputNodeId: 'render',
    timeline: { fps: 12, duration: 60, seed: 11, continuous: true },
    authoredOperators: [CELLS_OP],
    nodes: [
      node('u', 'state.fieldDelay', 'FIELD', {
        initial: { width: SIDE, height: SIDE, fill: 1 },
      }),
      node('v', 'state.fieldDelay', 'FIELD', {
        initial: {
          width: SIDE,
          height: SIDE,
          fill: 0,
          patch: { x: 20, y: 20, w: 8, h: 8, value: 0.5 },
        },
      }),
      node('rd', 'field.grayScott', 'FIELD', {
        feed: 0.037,
        kill: 0.06,
        du: 1,
        dv: 0.5,
        dt: 1,
        steps: 4,
      }),
      node('pulse', 'signal.affine', 'SIGNAL', { gain: 6, offset: 0.7 }),
      node('cells', 'instrument.cells', 'GEOMETRY'),
      node('scene', 'geom.merge', 'GEOMETRY'),
      node('camera', 'camera.orbit', 'CAMERA', {
        target: [0, 0.6, 0],
        radius: 22,
        elevation: 14,
        angularSpeedDeg: 4,
        startAngleDeg: 30,
        fovDeg: 44,
      }),
      node('render', 'render.lineScene', 'RENDER', {
        backgroundColor: '#0a0b0d',
        showHiddenLines: false,
        focalWorldPoint: [0, 0.6, 0],
      }),
    ],
    edges: [
      wire('u', 'value', 'rd', 'u'),
      wire('v', 'value', 'rd', 'v'),
      wire('rd', 'u', 'u', 'next'),
      wire('rd', 'v', 'v', 'next'),
      wire('rd', 'mean', 'pulse', 'value'),
      wire('rd', 'v', 'cells', 'field'),
      wire('pulse', 'value', 'cells', 'pulse'),
      wire('cells', 'geometry', 'scene', 'g0'),
      wire('scene', 'geometry', 'render', 'geometry'),
      wire('camera', 'camera', 'render', 'camera'),
      wire('pulse', 'value', 'render', 'lineBrightness'),
    ],
  })
}

const subscribe = (world: ProceduralWorld) => (listener: () => void) =>
  world.subscribe(listener)

/** Step, seek and the tick readout: the same clock both views and the agent use. */
function Transport({ world }: { world: ProceduralWorld }) {
  const tick = useSyncExternalStore(subscribe(world), () => world.currentTick ?? 0)
  const [error, setError] = useState<string | null>(null)
  const act = (fn: () => void) => () => {
    try {
      fn()
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <div
      role="group"
      aria-label="Instrument clock"
      data-epg-transport=""
      style={{
        gridColumn: '1 / -1',
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        justifyContent: 'center',
        padding: '8px 12px',
        font: '12px ui-monospace, SFMono-Regular, Menlo, monospace',
        color: 'var(--theorem-text, #d8d2c6)',
      }}
    >
      <button type="button" data-epg-step="" onClick={act(() => world.advanceTick())}>
        Step
      </button>
      <button type="button" data-epg-seek-start="" onClick={act(() => world.seekTick(0))}>
        Seek 0
      </button>
      <output data-epg-tick={tick} aria-live="off">
        tick {tick}
      </output>
      {error && <span role="alert">{error}</span>}
    </div>
  )
}

function InstrumentApp() {
  const world = useMemo(() => {
    const w = buildInstrumentWorld()
    for (const extend of EXTENSIONS) extend(w)
    w.seekTick(0)
    return w
  }, [])
  return (
    <div
      data-epg-construction="instrument"
      style={{
        // The stage runs beneath the host's sidebar and composer; its views
        // and clock keep to the safe region the host publishes.
        boxSizing: 'border-box',
        padding:
          'var(--theorem-safe-top, 0px) var(--theorem-safe-right, 0px) var(--theorem-safe-bottom, 0px) var(--theorem-safe-left, 0px)',
        width: '100%',
        height: '100vh',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
        gridAutoRows: 'minmax(240px, 1fr)',
        gridTemplateRows: 'auto',
      }}
    >
      {/* The clock row sits in the layout, never over a stage or the host's chrome. */}
      <Transport world={world} />
      <div data-epg-view="shaded" style={{ position: 'relative', minHeight: 240 }}>
        <ProceduralStageView
          world={world}
          autoPlay
          subjectHint="A Gray-Scott field in explicit state. Pause, step or seek; both views share one clock."
        />
      </div>
      <div data-epg-view="ascii" style={{ position: 'relative', minHeight: 240 }}>
        <ProceduralStageView world={world} initialPresentationMode="raster-ascii" />
      </div>
    </div>
  )
}

const mount = typeof document === 'undefined' ? null : document.getElementById('root')
if (mount) createRoot(mount).render(<InstrumentApp />)
