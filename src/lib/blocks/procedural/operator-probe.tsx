// SOURCING: React for rendering; the probe reads ProceduralWorld traces, edges
// and authored sources directly, a shape no upstream inspector component models.
import type { ProceduralWorld } from './world'
import { useState } from 'react'
import { inspectPointBin } from './point-aggregate'
import type { PointAggregate } from './point-aggregate'
import { pickVisiblePath } from './vector-drawing'
import type { ProjectedPathSet, VisiblePath } from './vector-drawing'
import type { ArtifactThemeTokens } from './interaction-profile'
import type { AuthoredOperatorSpec, GraphEvaluationResult, ProceduralEdgeSpec, SceneGeometryStream, Vec3 } from './types'

type ProbeSource = Pick<AuthoredOperatorSpec, 'source' | 'opType' | 'id' | 'sourceSha256'>

/** Resolve the registered executable body; only cables.signal executes its source parameter. */
export function readProbeSource(world: ProceduralWorld, nodeId: string): ProbeSource | undefined {
  const node = world.getNode(nodeId)
  if (!node) return
  const def = world.listOperatorDefinitions().find(def => def.opType === node.opType)
  if (def?.authored) return world.listAuthoredOperators().find(spec => spec.opType === node.opType && spec.source === def.source)
  if (node.opType === 'cables.signal') {
    const body = node.params.source ?? def?.defaultParams.source
    if (typeof body === 'string') return { id: nodeId + '.source', opType: node.opType, source: body }
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

function geometryParts(value: unknown) {
  const stream = value as SceneGeometryStream | undefined
  if (stream?.kind !== 'geometry' || !Array.isArray(stream.curves) || !Array.isArray(stream.meshes) || !Array.isArray(stream.points)) return []
  return [...stream.meshes, ...stream.curves, ...stream.points]
}

/** An ID alone is insufficient: bind to the object actually carried into this frame. */
export function resolvePickedProducer(frame: GraphEvaluationResult, pickedId: string) {
  const matches = geometryParts(frame.renderScene?.geometry).filter(part => part.id === pickedId)
  if (matches.length !== 1) return null
  const part = matches[0]!
  for (const nodeId of frame.evaluationOrder) {
    for (const [port, output] of Object.entries(frame.nodeOutputs.get(nodeId) ?? {})) {
      if (geometryParts(output).includes(part)) return { nodeId, port, subjectId: pickedId }
    }
  }
  return null
}

/** A frame the stage drew, with the world's tick when it was drawn. */
export type RenderedFrame = { readonly evaluation: GraphEvaluationResult; readonly tick: number | null }

/**
 * What a pick on the stage names: the operator that drew the picked part in the
 * frame the pick is bound to. A pick resolves a frame or more after the press,
 * and a running clock has drawn newer frames by then; time moving does not
 * change which operator drew what the person pressed. An edit to the world
 * does, and so does a frame the stage no longer holds.
 */
export function resolveStagePick(
  hit: { readonly status: string; readonly pickedId: string | null; readonly binding: { readonly sourceFrameToken: string } },
  rendered: ReadonlyMap<string, RenderedFrame>,
  revision: number,
): { frame: RenderedFrame; token: string; producer: NonNullable<ReturnType<typeof resolvePickedProducer>> } | { refused: 'frame-changed' | 'no-producer' } {
  const token = hit.binding.sourceFrameToken
  const frame = token ? rendered.get(token) : undefined
  if (hit.status === 'stale-frame' || !frame || frame.evaluation.revision !== revision) return { refused: 'frame-changed' }
  const producer = hit.pickedId ? resolvePickedProducer(frame.evaluation, hit.pickedId) : null
  return producer ? { frame, token, producer } : { refused: 'no-producer' }
}

/** Highlight only subjects actually shared with the compositor, in its camera coordinates. */
export function probeAnchors(frame: GraphEvaluationResult, nodeId: string): Array<{ id: string; point: Vec3 }> {
  const scene = frame.renderScene?.geometry
  if (!scene) return []
  const selected = new Set(Object.values(frame.nodeOutputs.get(nodeId) ?? {}).flatMap(geometryParts))
  const anchors: Array<{ id: string; point: Vec3 }> = []
  for (const subject of geometryParts(scene)) {
    if (!selected.has(subject)) continue
    const point = 'triangles' in subject ? subject.triangles.find(t => t.alpha >= 0.08)?.a : subject.points[0]
    if (point && point.every(Number.isFinite)) anchors.push({ id: subject.id, point })
    if (anchors.length === 12) break
  }
  return anchors
}

type Field = {
  width: number; height: number; values: ArrayLike<number>; units?: string
}
function scalarField(value: unknown): Field | undefined {
  const v = record(value)
  if (v?.kind !== 'field') return
  const { width, height, values } = v
  if (typeof width !== 'number' || !Number.isSafeInteger(width) || width < 1 ||
      typeof height !== 'number' || !Number.isSafeInteger(height) || height < 1 ||
      !(Array.isArray(values) || values instanceof Float32Array || values instanceof Float64Array ||
        values instanceof Uint8Array || values instanceof Uint32Array) || values.length !== width * height) return
  return { width, height, values, units: typeof v.units === 'string' ? v.units : undefined }
}

function describeValue(value: unknown): string {
  if (value === null || value === undefined) return 'No value'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'No data'
  if (typeof value === 'boolean') return String(value)
  if (typeof value === 'string') return value.slice(0, 120)
  const field = scalarField(value)
  if (field) return `${field.width} × ${field.height} scalar field${field.units ? ' · ' + field.units : ''}`
  if (record(value)?.kind === 'geometry') return 'Generated geometry'
  if (record(value)?.kind === 'signal') {
    const v = record(value)!
    return `Control sample · ${describeValue(v.value)} ${typeof v.units === 'string' ? v.units : ''} · tick ${describeValue(v.tick)}`
  }
  if (record(value)?.kind === 'events' && Array.isArray(record(value)?.events)) {
    const events = record(value)!.events as Array<{ tick: number; value: number }>
    return `${events.length} events${events.length ? ' · ' + events.slice(0, 4).map(e => `${e.value} @ ${e.tick}`).join(', ') : ''}`
  }
  if (Array.isArray(value)) return `${value.length} entr${value.length === 1 ? 'y' : 'ies'}`
  const v = record(value)
  return typeof v?.kind === 'string' ? v.kind : 'Object'
}

export interface FieldCellPick {
  port: string
  x: number
  y: number
  value: number | null
  units?: string
}

function FieldGrid({ field, aggregate, onPick, tokens }: {
  aggregate?: PointAggregate
  field: Field; tokens: ArtifactThemeTokens
  onPick: (x: number, y: number, value: number | null) => void
}) {
  const [inspection, setInspection] = useState<{ aggregate: PointAggregate; report?: ReturnType<typeof inspectPointBin>; error?: string } | null>(null)
  const report = inspection?.aggregate === aggregate ? inspection?.report : undefined
  const [cursor, setCursor] = useState({ x: 0, y: 0 })
  const x = Math.min(cursor.x, field.width - 1)
  const y = Math.min(cursor.y, field.height - 1)
  const cols = Math.min(24, field.width)
  const rows = Math.min(12, field.height)
  const samples: Array<number> = []
  let min = Infinity
  let max = -Infinity
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = Math.floor(row * field.height / rows) * field.width + Math.floor(col * field.width / cols)
      const value = field.values[i]!
      samples.push(value)
      if (Number.isFinite(value)) { min = Math.min(min, value); max = Math.max(max, value) }
    }
  }
  function select(nextX: number, nextY: number) {
    const x = Math.max(0, Math.min(field.width - 1, nextX))
    const y = Math.max(0, Math.min(field.height - 1, nextY))
    setCursor({ x, y })
    if (aggregate) {
      try { setInspection({ aggregate, report: inspectPointBin(aggregate, x, y, 4) }) }
      catch (error) { setInspection({ aggregate, error: error instanceof Error ? error.message : 'Source inspection unavailable' }) }
    }
    const value = field.values[y * field.width + x]!
    onPick(x, y, Number.isFinite(value) ? value : null)
  }
  const value = field.values[y * field.width + x]!
  return <figure style={{ margin: '6px 0' }}>
    <button type="button" aria-label="Inspect field cell. Use arrow keys to move one cell." style={{
      display: 'block', width: '100%', height: 68, padding: 0, border: `1px solid ${tokens.edge}`, background: tokens.solid, cursor: 'crosshair',
    }} onClick={event => {
      if (event.detail === 0) { select(x, y); return }
      const rect = event.currentTarget.getBoundingClientRect()
      if (rect.width && rect.height) select(Math.floor((event.clientX - rect.left) * field.width / rect.width), Math.floor((event.clientY - rect.top) * field.height / rect.height))
    }} onKeyDown={event => {
      const step: Record<string, readonly [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
      const delta = step[event.key]
      if (!delta) return
      event.preventDefault()
      select(x + delta[0], y + delta[1])
    }}>
      <svg aria-hidden="true" width="100%" height="100%" viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" style={{ display: 'block' }}>
        {samples.map((sample, index) => Number.isFinite(sample) && <rect key={index} x={index % cols} y={Math.floor(index / cols)} width={1} height={1}
          fill={tokens.accent} opacity={max === min ? 0.7 : 0.15 + 0.85 * (sample - min) / (max - min)} />)}
        <rect x={Math.floor(x * cols / field.width)} y={Math.floor(y * rows / field.height)} width={1} height={1} fill="none" stroke={tokens.text} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
    </button>
    <figcaption style={{ fontSize: 11, paddingTop: 4 }}>
      Cell ({x}, {y}) · {Number.isFinite(value) ? `${value}${field.units ? ' ' + field.units : ''}` : 'No data'}
      {(cols < field.width || rows < field.height) && ` · preview samples ${cols} × ${rows}`}
      {aggregate && <div>Derived {aggregate.ledger.reduction} · {aggregate.ledger.origin} source · {aggregate.ledger.sourceId} @ {aggregate.ledger.revision}</div>}
      {report && <div>
        <div>{report.count} records · {report.rows.length} shown{report.truncated ? ' (truncated)' : ''} · sum {report.sum} · mean {report.mean ?? 'no data'}</div>
        <div>Range {report.range.join(', ')} {report.ledger.axisUnits} · {report.filter}</div>
        {report.rows.map(row => <div key={row.row}>Row {row.row} · ({row.x}, {row.y}) · {row.value}</div>)}
      </div>}
      {inspection?.aggregate === aggregate && inspection?.error && <span role="status">{inspection.error}</span>}
    </figcaption>
  </figure>
}

function VectorProbe({ set, onPick, tokens }: {
  set: ProjectedPathSet; onPick: (path: VisiblePath) => void; tokens: ArtifactThemeTokens
}) {
  const [id, setId] = useState<string | null>(null)
  // Limit both SVG vertices and elements independently of scene size.
  let vertices = 0
  const preview: VisiblePath[] = []
  for (const path of set.paths) {
    if (preview.length >= 128 || vertices + path.points.length > 2048) break
    preview.push(path)
    vertices += path.points.length
  }
  const selected = preview.find(path => path.id === id)
  function select(path: VisiblePath) { setId(path.id); onPick(path) }
  return <figure style={{ margin: '6px 0' }}>
    <svg role="img" aria-label="Generated visible path preview" viewBox={`0 0 ${set.width} ${set.height}`}
      style={{ display: 'block', width: '100%', height: 92, background: tokens.solid, cursor: 'crosshair' }}
      onClick={event => {
        const matrix = event.currentTarget.getScreenCTM()
        if (!matrix) return
        const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
        const path = pickVisiblePath({ ...set, paths: preview }, [point.x, point.y], 5 / Math.max(0.00001, matrix.a))
        if (path) select(path)
      }}>
      {preview.map(path => <polyline key={path.id} points={path.points.map(p => p.join(',')).join(' ')}
        fill="none" stroke={selected === path ? tokens.text : tokens.accent} vectorEffect="non-scaling-stroke" strokeWidth={selected === path ? 3 : 1} />)}
    </svg>
    <label>Path <select aria-label="Inspect generated path" value={selected?.id ?? ''} onChange={event => {
      const path = preview.find(p => p.id === event.target.value)
      if (path) select(path)
    }} style={{ maxWidth: '100%' }}>
      <option value="">Select path</option>
      {preview.map(path => <option key={path.id} value={path.id}>{path.id}</option>)}
    </select></label>
    <figcaption>Generated · {preview.length} of {set.paths.length} visible paths
      {selected && ` · subject ${selected.subjectId}`}
    </figcaption>
  </figure>
}

interface ProbeProps {
  evaluation: GraphEvaluationResult
  nodeId: string
  edges: ReadonlyArray<ProceduralEdgeSpec>
  authored?: ProbeSource
  tick: number | null
  tokens: ArtifactThemeTokens
  onSelectNode: (id: string) => void
  onPickCell: (pick: FieldCellPick) => void
  onPickPath: (port: string, path: VisiblePath) => void
}

export function OperatorProbe({ evaluation, nodeId, edges, authored, tick, tokens, onSelectNode, onPickCell, onPickPath }: ProbeProps) {
  const trace = evaluation.traces.find(t => t.nodeId === nodeId)
  if (!trace) return <p role="status">This operator is absent from the current evaluation. Select a current node.</p>
  const outputs = evaluation.nodeOutputs.get(nodeId) ?? {}
  const inputs = edges.filter(e => e.toNode === nodeId)
  const source = authored?.opType === trace.opType ? authored : undefined
  return <section aria-label="Live operator probe" data-probe-node={nodeId} data-probe-revision={evaluation.revision} style={{
    background: tokens.control, borderRadius: 10, padding: 10, fontSize: 12, overflowWrap: 'anywhere', display: 'grid', gap: 6,
  }}>
    <strong>{trace.label}</strong>
    <div style={{ color: tokens.muted }} translate="no">
      {trace.opType} · rev {evaluation.revision} · {tick !== null && `tick ${tick} · `}{evaluation.time.toFixed(3)} s
    </div>
    {trace.error ? <div role="alert">{trace.error}</div> : <div>{trace.summary}</div>}
    {trace.resourceId && <code>{trace.resourceId} · {trace.cached ? 'cached' : 'evaluated'}</code>}
    {inputs.map(edge => <div key={edge.id}>
      <code>{edge.toPort}</code>{' ← '}
      <button type="button" onClick={() => onSelectNode(edge.fromNode)} style={{ border: 0, padding: '4px 0', color: tokens.text, background: 'none', textDecoration: 'underline', cursor: 'pointer' }}>{edge.fromNode}.{edge.fromPort}</button>
      {' · '}{describeValue(evaluation.nodeOutputs.get(edge.fromNode)?.[edge.fromPort])}
    </div>)}
    {Object.entries(outputs).map(([port, output]) => {
      const field = scalarField(output)
      const aggregate = field && record(output)?.counts instanceof Uint32Array && typeof record(record(output)?.ledger)?.sourceId === 'string'
        ? output as PointAggregate : undefined
      const paths = record(output)?.schema === 'theorem.projected-paths/1' ? output as ProjectedPathSet : undefined
      return <div key={port}>
        <code>{port}</code>{' · '}{describeValue(output)}
        {paths && <VectorProbe set={paths} tokens={tokens} onPick={path => onPickPath(port, path)} />}
        {field && <FieldGrid field={field} aggregate={aggregate} tokens={tokens} onPick={(x, y, value) => onPickCell({ port, x, y, value, units: field.units })} />}
      </div>
    })}
    {source && <div data-probe-source={source.id}>
      <div style={{ color: tokens.muted }}>Authored operator source · {source.id} · L1–{source.source.split(/\r\n|\r|\n/).length}</div>
      <pre tabIndex={0} aria-label="Authored operator source" style={{ padding: 8, background: tokens.solid, maxHeight: 144, overflow: 'auto', margin: '4px 0' }} translate="no">{source.source}</pre>
    </div>}
  </section>
}
