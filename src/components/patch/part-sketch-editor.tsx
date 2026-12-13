// SOURCING: lib/patch/part-sketch, which is cadrs's sketch engine (cadrs_sketch through the
// CADrs WebAssembly module): every edit, snap, hit, solve, drag and dimension layout comes from
// it. Astryx's TextInput and Text for a dimension's value and the tool row. Hand-rolled: the SVG
// the sketch is drawn in, in the canvas's own ink, because cadrs draws its sketches with Bevy.
//
// A drawn sketch of a part, edited where the part's dossier lies. Lines and circles are drawn
// with cadrs's inference (they snap to points, midpoints and the axes, and a line drawn level
// stays level); a dimension is placed on what is picked and may be typed as a formula of the
// part's parameters (`#width / 2`), so the parameter drives it; picked geometry takes the
// constraints that fit it; points are dragged through the solver.
import '@astryxdesign/core/astryx.css'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import type { Part } from '@/lib/patch/part'
import {
  axisConstraints,
  editSketch,
  keyOf,
  loadSketching,
} from '@/lib/patch/part-sketch'
import type { SketchEdit, SketchKey, SketchOp, SketchView, V2 } from '@/lib/patch/part-sketch'
import type { JsonValue } from '@/lib/patch/types'

const WIDTH = 520
const HEIGHT = 300
const MARGIN = 36
/** Half the width of one character of a dimension's text, in the sketch's own units. */
const HALF_CHAR = 3.5

type Tool = 'select' | 'line' | 'circle' | 'dimension'
type Pick = { kind: 'point' | 'curve'; id: SketchKey }

const TOOLS: Array<[Tool, string]> = [
  ['select', 'Select'],
  ['line', 'Line'],
  ['circle', 'Circle'],
  ['dimension', 'Dimension'],
]

const quiet =
  'rounded-sm px-1 text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus aria-pressed:text-ink aria-pressed:underline aria-pressed:underline-offset-4'

/** Where the sketch is drawn: the middle of what is shown, and pixels per millimetre. */
type Frame = { cx: number; cy: number; k: number }

/** A dimension's text: its value, the formula that sets it, or in brackets when it only reports. */
function labelOf(d: SketchView['dimensions'][number]): string {
  const text = d.quantity === 'angle' ? `${Number(d.value.toFixed(2))}°` : `${Number(d.value.toFixed(2))}`
  return d.driven ? `(${text})` : d.expr ? `${d.expr} = ${text}` : text
}

/** Everything the sketch draws, with how far its text runs either side, in screen units. */
function extentOf(view: SketchView | undefined): Array<{ at: V2; half: number }> {
  const out = [{ at: { x: 0, y: 0 }, half: 0 }, ...(view?.points ?? []).map((p) => ({ at: p.pos, half: 0 }))]
  for (const c of view?.curves ?? []) for (const at of c.path) out.push({ at, half: 0 })
  for (const d of view?.dimensions ?? []) out.push({ at: d.label, half: labelOf(d).length * HALF_CHAR })
  return out
}

/** Whether all of the sketch shows in a frame, its text included. */
function shows(frame: Frame, view: SketchView | undefined): boolean {
  return extentOf(view).every(({ at, half }) => {
    const x = WIDTH / 2 + (at.x - frame.cx) * frame.k
    const y = HEIGHT / 2 - (at.y - frame.cy) * frame.k
    return x - half >= 4 && x + half <= WIDTH - 4 && y >= MARGIN / 3 && y <= HEIGHT - MARGIN / 3
  })
}

function frameOf(view: SketchView | undefined): Frame {
  const at = extentOf(view).map((e) => e.at)
  const xs = at.map((p) => p.x)
  const ys = at.map((p) => p.y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const span = Math.max(x1 - x0, y1 - y0, 0)
  if (span < 1e-6) return { cx: 0, cy: 0, k: 4 }
  const k = Math.min((WIDTH - 2 * MARGIN) / Math.max(x1 - x0, 1e-6), (HEIGHT - 2 * MARGIN) / Math.max(y1 - y0, 1e-6))
  let frame = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, k: Math.min(k, 40) }
  // Text runs wider than the drawing: step back until it shows too.
  for (let i = 0; i < 12 && !shows(frame, view); i++) frame = { ...frame, k: frame.k * 0.88 }
  return frame
}

const near = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6

/** The constraints that fit what is picked, as cadrs writes them. */
function constraintsFor(picks: Array<Pick>, view: SketchView): Array<[string, JsonValue]> {
  const curve = (p: Pick) => view.curves.find((c) => keyOf(c.id) === keyOf(p.id))
  const curves = picks.filter((p) => p.kind === 'curve')
  const points = picks.filter((p) => p.kind === 'point')
  const C = (p: Pick) => ({ Curve: p.id })
  const P = (p: Pick) => ({ Point: p.id })
  const out: Array<[string, JsonValue]> = []
  if (curves.length === 1 && points.length === 0) {
    if (curve(curves[0]!)?.kind === 'line') {
      out.push(['Horizontal', { Horizontal: { Line: C(curves[0]!) } }])
      out.push(['Vertical', { Vertical: { Line: C(curves[0]!) } }])
    }
    out.push(['Fix', { FixCurve: C(curves[0]!) }])
  }
  if (curves.length === 2 && points.length === 0) {
    const [a, b] = curves as [Pick, Pick]
    const lines = curve(a)?.kind === 'line' && curve(b)?.kind === 'line'
    const round = (p: Pick) => ['circle', 'arc'].includes(curve(p)?.kind ?? '')
    if (lines) {
      out.push(['Parallel', { Parallel: [C(a), C(b)] }])
      out.push(['Perpendicular', { Perpendicular: [C(a), C(b)] }])
    }
    if (lines || (round(a) && round(b))) out.push(['Equal', { Equal: [C(a), C(b)] }])
    if (round(a) && round(b)) out.push(['Concentric', { Concentric: [C(a), C(b)] }])
    if (round(a) !== round(b) || (round(a) && round(b)))
      out.push(['Tangent', { Tangent: [C(a), C(b)] }])
  }
  if (points.length === 2 && curves.length === 0) {
    const [a, b] = points as [Pick, Pick]
    out.push(['Coincident', { Coincident: [P(a), P(b)] }])
    out.push(['Horizontal', { Horizontal: { Points: [P(a), P(b)] } }])
    out.push(['Vertical', { Vertical: { Points: [P(a), P(b)] } }])
  }
  if (points.length === 1 && curves.length === 1) {
    out.push(['On curve', { PointOnCurve: [P(points[0]!), C(curves[0]!)] }])
    if (curve(curves[0]!)?.kind === 'line')
      out.push(['Midpoint', { Midpoint: [P(points[0]!), C(curves[0]!)] }])
  }
  if (points.length === 1 && curves.length === 0) out.push(['Fix', { FixPoint: P(points[0]!) }])
  return out
}

const GLYPHS: Record<string, string> = {
  horizontal: 'H',
  vertical: 'V',
  parallel: '∥',
  perpendicular: '⊥',
  tangent: 'T',
  equal: '=',
  coincident: '•',
  concentric: '◎',
  midpoint: 'M',
  'on curve': '∈',
  fix: 'F',
  symmetric: 'S',
  normal: 'N',
}

const strokeOf = (status: string) =>
  status === 'over'
    ? 'var(--color-error-ink)'
    : status === 'full'
      ? 'var(--color-ink)'
      : 'var(--color-focus)'

export function PartSketchEditor({
  part,
  name,
  onLive,
  onCommit,
}: {
  part: Part
  name: string
  /** The sketch while a point is being dragged, or null when let go. */
  onLive: (sketch: JsonValue | null) => void
  onCommit: (sketch: JsonValue) => void
}) {
  const stored = part.sketches?.find((s) => s.name === name)?.sketch
  const [ready, setReady] = useState(false)
  const [view, setView] = useState<SketchView>()
  const [tool, setTool] = useState<Tool>('line')
  const [draft, setDraft] = useState<Array<V2>>([])
  const [cursor, setCursor] = useState<V2 | null>(null)
  const [hover, setHover] = useState<Pick | null>(null)
  const [picks, setPicks] = useState<Array<Pick>>([])
  const [editing, setEditing] = useState<{ id: SketchKey; text: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [frame, setFrame] = useState<Frame>({ cx: 0, cy: 0, k: 4 })
  const held = useRef<{ point?: SketchKey; rim?: SketchKey; moved: boolean } | null>(null)
  const svg = useRef<SVGSVGElement>(null)

  useEffect(() => {
    let live = true
    void loadSketching().then((ok) => live && setReady(ok))
    return () => {
      live = false
    }
  }, [])
  // The stored sketch, solved with the part's parameters, whenever it or they change.
  const parameters = JSON.stringify(part.parameters)
  useEffect(() => {
    if (!ready || !stored) return
    const solved = editSketch(part, { sketch: stored, pxPerMm: frame.k })
    setView(solved)
    setFrame((was) => (was.k === 4 && was.cx === 0 && was.cy === 0 ? frameOf(solved) : was))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, stored, parameters])

  const toScreen = (p: V2) => ({
    x: WIDTH / 2 + (p.x - frame.cx) * frame.k,
    y: HEIGHT / 2 - (p.y - frame.cy) * frame.k,
  })
  const toSketch = (event: { clientX: number; clientY: number }): V2 => {
    const box = svg.current!.getBoundingClientRect()
    const sx = ((event.clientX - box.left) / box.width) * WIDTH
    const sy = ((event.clientY - box.top) / box.height) * HEIGHT
    return { x: frame.cx + (sx - WIDTH / 2) / frame.k, y: frame.cy - (sy - HEIGHT / 2) / frame.k }
  }

  const ask = (edit: SketchEdit) => editSketch(part, { sketch: view?.sketch, pxPerMm: frame.k, ...edit })
  /** Applies an edit; kept, the part hears of it. */
  const apply = (edit: SketchEdit): SketchView | undefined => {
    const next = ask(edit)
    setProblem(next.problem)
    if (next.problem) return undefined
    setView(next)
    // The frame holds still while drawing; a change that runs out of it reframes.
    setFrame((was) => (shows(was, next) ? was : frameOf(next)))
    onCommit(next.sketch)
    return next
  }

  const finishLine = (closed: boolean) => {
    const points = closed ? draft : draft
    setDraft([])
    if (points.length < 2) return
    const before = view
    const drawn = apply({
      ops: [{ type: 'add_polyline', points, closed, construction: false } as SketchOp],
    })
    const square = drawn && axisConstraints(before, drawn)
    if (drawn && square) {
      const next = editSketch(part, { sketch: drawn.sketch, pxPerMm: frame.k, ops: [square] })
      if (!next.problem) {
        setView(next)
        onCommit(next.sketch)
      }
    }
  }

  const pickAt = (at: V2): Pick | null => {
    const hit = ask({ hit: at }).hit
    return hit && hit.kind !== 'origin' ? { kind: hit.kind, id: hit.id } : null
  }

  const down = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || !view) return
    // The sketch takes the keys; a value box opened by this press keeps the focus it takes.
    event.preventDefault()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    const at = toSketch(event)
    const snapped = ask({ snap: [at, draft[draft.length - 1] ?? null] }).snapped ?? at
    if (tool === 'line') {
      if (draft.length >= 2 && near(snapped, draft[0]!)) return finishLine(true)
      if (draft.length && near(snapped, draft[draft.length - 1]!)) return finishLine(false)
      setDraft([...draft, snapped])
      return
    }
    if (tool === 'circle') {
      if (!draft.length) return setDraft([snapped])
      const center = draft[0]!
      setDraft([])
      const radius = Math.hypot(snapped.x - center.x, snapped.y - center.y)
      if (radius > 1e-6) apply({ ops: [{ type: 'add_circle', center, radius, construction: false } as SketchOp] })
      return
    }
    const picked = pickAt(at)
    if (tool === 'dimension') {
      if (picked) {
        setPicks((was) => (was.some((p) => keyOf(p.id) === keyOf(picked.id)) ? was : [...was, picked]))
        return
      }
      if (!picks.length) return
      const before = new Set(view.dimensions.map((d) => keyOf(d.id)))
      const next = apply({
        dimension: {
          points: picks.filter((p) => p.kind === 'point').map((p) => p.id),
          curves: picks.filter((p) => p.kind === 'curve').map((p) => p.id),
          origin: false,
          cursor: at,
        },
      })
      setPicks([])
      const made = next?.dimensions.find((d) => !before.has(keyOf(d.id)))
      if (made) setEditing({ id: made.id, text: made.expr ?? String(Number(made.value.toFixed(3))) })
      return
    }
    // Select: press a point to drag it, a circle's rim to size it, anything to pick it.
    if (!picked) {
      if (!event.shiftKey) setPicks([])
      return
    }
    setPicks((was) =>
      event.shiftKey
        ? was.some((p) => keyOf(p.id) === keyOf(picked.id))
          ? was.filter((p) => keyOf(p.id) !== keyOf(picked.id))
          : [...was, picked]
        : [picked],
    )
    const curve = picked.kind === 'curve' ? view.curves.find((c) => keyOf(c.id) === keyOf(picked.id)) : undefined
    held.current =
      picked.kind === 'point'
        ? { point: picked.id, moved: false }
        : curve && (curve.kind === 'circle' || curve.kind === 'arc')
          ? { rim: picked.id, moved: false }
          : null
  }

  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (!view) return
    const at = toSketch(event)
    const grip = held.current
    if (grip) {
      grip.moved = true
      const next = ask({
        drag: grip.point ? { points: [[grip.point, at]] } : { rim: [grip.rim!, at] },
      })
      setView(next)
      onLive(next.sketch)
      return
    }
    if (tool === 'line' || tool === 'circle') {
      setCursor(ask({ snap: [at, draft[draft.length - 1] ?? null] }).snapped ?? at)
      return
    }
    setHover(pickAt(at))
  }

  const up = () => {
    const grip = held.current
    held.current = null
    if (grip?.moved && view) {
      onLive(null)
      onCommit(view.sketch)
    }
  }

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement) return
    if (event.key === 'Escape' && (draft.length || picks.length)) {
      event.stopPropagation()
      if (tool === 'line') finishLine(false)
      else setDraft([])
      setPicks([])
    } else if (event.key === 'Enter' && tool === 'line') {
      finishLine(false)
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && picks.length) {
      event.stopPropagation()
      event.preventDefault()
      apply({
        ops: [{
          type: 'delete',
          curves: picks.filter((p) => p.kind === 'curve').map((p) => p.id),
          points: picks.filter((p) => p.kind === 'point').map((p) => p.id),
          dimensions: [],
          constraints: [],
        } as SketchOp],
      })
      setPicks([])
    }
  }

  const fits = useMemo(() => (view && picks.length ? constraintsFor(picks, view) : []), [picks, view])
  const picked = new Set(picks.map((p) => keyOf(p.id)))
  const hovered = hover ? keyOf(hover.id) : null
  const path = (points: Array<V2>) =>
    points.map((p, i) => `${i ? 'L' : 'M'}${toScreen(p).x.toFixed(2)},${toScreen(p).y.toFixed(2)}`).join('')
  const origin = toScreen({ x: 0, y: 0 })
  const last = draft[draft.length - 1]

  return (
    <div
      data-slot="part-sketch"
      className="nowheel col-span-2 mt-1 flex flex-col gap-1"
      onKeyDown={key}
    >
      <div className="-mx-1 flex flex-wrap items-center gap-1">
        {TOOLS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={tool === id}
            className={quiet}
            onClick={() => {
              if (tool === 'line') finishLine(false)
              setDraft([])
              setPicks([])
              setTool(id)
            }}
          >
            <Text size="xsm" color="inherit">{label}</Text>
          </button>
        ))}
        {fits.length > 0 && <span aria-hidden className="mx-1 h-3 border-s border-separator" />}
        {fits.map(([label, constraint]) => (
          <button
            key={label}
            type="button"
            className={quiet}
            onClick={() => {
              apply({ ops: [{ type: 'add_constraint', constraints: [constraint] } as SketchOp] })
              setPicks([])
            }}
          >
            <Text size="xsm" color="inherit">{label}</Text>
          </button>
        ))}
        {view && (
          <span className="ms-auto">
            <Text size="xsm" color="secondary" hasTabularNumbers>
              {view.dof === 0 ? 'Fully defined' : `${view.dof} free`}
            </Text>
          </span>
        )}
      </div>
      <div className="relative">
        <svg
          ref={svg}
          role="application"
          aria-label={`Sketch ${name}`}
          tabIndex={0}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block w-full rounded-sm border border-separator bg-ink/[0.02] focus-visible:outline-2 focus-visible:outline-focus"
          style={{ touchAction: 'none', cursor: tool === 'select' ? 'default' : 'crosshair' }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={() => {
            setCursor(null)
            setHover(null)
          }}
          onDoubleClick={() => tool === 'line' && finishLine(false)}
        >
          <g stroke="var(--color-separator)" strokeWidth={1}>
            <line x1={0} x2={WIDTH} y1={origin.y} y2={origin.y} />
            <line x1={origin.x} x2={origin.x} y1={0} y2={HEIGHT} />
          </g>
          {view?.regions.map((region, i) => (
            <path key={i} d={`${path(region)}Z`} fill="var(--color-focus)" fillOpacity={0.07} stroke="none" />
          ))}
          {view?.curves.map((c) => {
            const k = keyOf(c.id)
            const lit = picked.has(k) || hovered === k
            return (
              <path
                key={k}
                d={path(c.path)}
                fill="none"
                stroke={strokeOf(c.status)}
                strokeWidth={lit ? 3 : 1.5}
                strokeDasharray={c.construction ? '6 4' : undefined}
                strokeLinejoin="round"
              />
            )
          })}
          {view?.dimensions.map((d) => {
            const k = keyOf(d.id)
            const label = toScreen(d.label)
            return (
              <g key={k} stroke="var(--color-ink-muted)" fill="var(--color-ink-muted)" strokeWidth={0.75}>
                {d.lines.map(([a, b], i) => (
                  <line key={i} x1={toScreen(a).x} y1={toScreen(a).y} x2={toScreen(b).x} y2={toScreen(b).y} />
                ))}
                {d.arcs.map((arc, i) => (
                  <path key={i} d={path(arc)} fill="none" />
                ))}
                {d.arrows.map(([tip, dir], i) => {
                  const t = toScreen(tip)
                  const ux = dir.x
                  const uy = -dir.y
                  const back = { x: t.x - ux * 7, y: t.y - uy * 7 }
                  return (
                    <path
                      key={i}
                      stroke="none"
                      d={`M${t.x},${t.y}L${back.x - uy * 2.5},${back.y + ux * 2.5}L${back.x + uy * 2.5},${back.y - ux * 2.5}Z`}
                    />
                  )
                })}
                <text
                  x={label.x}
                  y={label.y}
                  dominantBaseline="middle"
                  textAnchor="middle"
                  stroke="none"
                  fill={d.expr ? 'var(--color-focus)' : 'var(--color-ink)'}
                  className="cursor-text select-none text-[11px] tabular-nums"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    event.preventDefault()
                    setEditing({ id: d.id, text: d.expr ?? String(Number(d.value.toFixed(3))) })
                  }}
                >
                  {labelOf(d)}
                </text>
              </g>
            )
          })}
          {view?.constraints.map((c) => {
            const at = toScreen(c.at)
            return (
              <g key={keyOf(c.id)} transform={`translate(${at.x + 7},${at.y - 7})`}>
                <rect x={-6} y={-6} width={12} height={12} rx={1.5} fill="var(--color-surface, var(--td-tile))" stroke="var(--color-separator)" strokeWidth={0.75} />
                <text dominantBaseline="central" textAnchor="middle" fill="var(--color-ink-muted)" className="select-none text-[8px]">
                  {GLYPHS[c.kind] ?? '·'}
                </text>
              </g>
            )
          })}
          {view?.points.map((p) => {
            const k = keyOf(p.id)
            const at = toScreen(p.pos)
            return (
              <circle
                key={k}
                cx={at.x}
                cy={at.y}
                r={picked.has(k) || hovered === k ? 4 : 2.5}
                fill={strokeOf(p.status)}
              />
            )
          })}
          {tool === 'line' && last && cursor && (
            <path d={path([...draft, cursor])} fill="none" stroke="var(--color-focus)" strokeWidth={1.25} strokeDasharray="4 3" />
          )}
          {tool === 'line' && draft.length > 1 && (
            <path d={path(draft)} fill="none" stroke="var(--color-focus)" strokeWidth={1.5} />
          )}
          {tool === 'circle' && draft[0] && cursor && (
            <circle
              cx={toScreen(draft[0]).x}
              cy={toScreen(draft[0]).y}
              r={Math.hypot(cursor.x - draft[0].x, cursor.y - draft[0].y) * frame.k}
              fill="none"
              stroke="var(--color-focus)"
              strokeWidth={1.25}
              strokeDasharray="4 3"
            />
          )}
          {(tool === 'line' || tool === 'circle') && cursor && (
            <circle cx={toScreen(cursor).x} cy={toScreen(cursor).y} r={3} fill="none" stroke="var(--color-focus)" />
          )}
        </svg>
        {editing && view && (() => {
          const d = view.dimensions.find((x) => keyOf(x.id) === keyOf(editing.id))
          if (!d) return null
          const at = toScreen(d.label)
          const set = () => {
            const text = editing.text.trim()
            setEditing(null)
            if (text) apply({ setValue: [d.id, text] })
          }
          return (
            <div
              className="absolute w-36 -translate-x-1/2 -translate-y-1/2 tabular-nums"
              style={{ left: `${(at.x / WIDTH) * 100}%`, top: `${(at.y / HEIGHT) * 100}%` }}
              onBlur={set}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setEditing(null)
                }
              }}
            >
              <TextInput
                label="Dimension"
                isLabelHidden
                size="sm"
                width="100%"
                hasAutoFocus
                value={editing.text}
                onChange={(text: string) => setEditing({ ...editing, text })}
                onEnter={set}
              />
            </div>
          )
        })()}
      </div>
      {problem && (
        <p role="alert" className="m-0" style={{ color: 'var(--color-error-ink)' }}>
          <Text size="xsm" color="inherit">{problem}</Text>
        </p>
      )}
    </div>
  )
}
