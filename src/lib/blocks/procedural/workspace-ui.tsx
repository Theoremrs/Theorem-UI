/**
 * Reusable, domain-independent TouchDesigner-inspired Procedural Stage &
 * Inspector UI (`<ProceduralStageView />`) exported by `@theorem/procedural`.
 *
 * Design rules honored:
 *  - Full-workspace subject-first stage edge-to-edge behind the floating composer.
 *  - Zero visible scalar sliders (`<input type="range">` / `role="slider"`):
 *    time & scene parameters use shot markers, step buttons, exact numeric entry,
 *    and direct on-subject projected 3D handles with keyboard equivalents.
 *  - Zero hardcoded domain/room UI or technical acceptance diagnostics in the
 *    default view; Graph/Source and Intermediate Data viewers open on demand
 *    over the exact same canonical `ProceduralWorld` (`worldId` / `runId`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { ProceduralWebGLRenderer } from './webgl-renderer'
import type { ProceduralWorld } from './world'
import type {
  GraphEvaluationResult,
  NodeEvaluationTrace,
  OperatorFamily,
  Vec3,
} from './types'

export interface StageDirectHandle {
  readonly id: string
  readonly label: string
  readonly worldPoint: Vec3
  readonly valueLabel: string
  readonly value: number
  readonly step: number
  readonly min: number
  readonly max: number
  readonly unit?: string
  readonly onChange: (nextValue: number) => void
}

export interface ProceduralStageViewProps {
  readonly world: ProceduralWorld
  /** Optional direct-manipulation handles projected directly onto 3D scene subjects. */
  readonly resolveHandles?: (evalResult: GraphEvaluationResult, world: ProceduralWorld) => ReadonlyArray<StageDirectHandle>
  /** Reserve extra bottom clearance for Theorem's floating glass composer (default 104px desktop, 96px compact). */
  readonly composerClearancePx?: number
  /** Start playing automatically on mount (default false for deterministic initial frame). */
  readonly autoPlay?: boolean
  /** Initial view drawers state. */
  readonly initialGraphOpen?: boolean
  readonly initialInspectorOpen?: boolean
}

const FAMILY_ACCENT: Record<OperatorFamily, string> = {
  TIMING: '#22d3ee',
  SIGNAL: '#38bdf8',
  GEOMETRY: '#f59e0b',
  CAMERA: '#a78bfa',
  RENDER: '#34d399',
  COMP: '#fb7185',
}

export function ProceduralStageView({
  world,
  resolveHandles,
  composerClearancePx,
  autoPlay = false,
  initialGraphOpen = false,
  initialInspectorOpen = false,
}: ProceduralStageViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rendererRef = useRef<ProceduralWebGLRenderer | null>(null)

  const [, setVersion] = useState(0)
  const [graphOpen, setGraphOpen] = useState(initialGraphOpen)
  const [inspectorOpen, setInspectorOpen] = useState(initialInspectorOpen)
  const [selectedNodeId, setSelectedNodeId] = useState<string>(() => world.listNodes()[0]?.id ?? '')
  const [selectedHandleId, setSelectedHandleId] = useState<string | null>(null)
  const [timeInput, setTimeInput] = useState(() => world.getTimeline().currentTime.toFixed(2))
  const [viewport, setViewport] = useState({ width: 1280, height: 720 })
  const [liveStatus, setLiveStatus] = useState('')
  const [dragState, setDragState] = useState<{
    handleId: string
    startX: number
    startVal: number
    step: number
    min: number
    max: number
  } | null>(null)

  const timeline = world.getTimeline()
  const shots = world.getShots()
  const nodes = world.listNodes()
  const edges = world.listEdges()
  const evaluation = world.getLatestEvaluation()

  // Register views on the single canonical world (never multiplying clock ticks)
  useEffect(() => {
    const unmountStage = world.mountView('stage-3d')
    return () => unmountStage()
  }, [world])

  useEffect(() => {
    if (!graphOpen) return
    const unmount = world.mountView('operator-graph')
    return () => unmount()
  }, [world, graphOpen])

  useEffect(() => {
    if (!inspectorOpen) return
    const unmount = world.mountView('data-inspector')
    return () => unmount()
  }, [world, inspectorOpen])

  // Subscribe to canonical world mutations
  useEffect(() => {
    return world.subscribe(() => {
      setVersion((v) => v + 1)
      setTimeInput(world.getTimeline().currentTime.toFixed(2))
    })
  }, [world])

  // Initialize hardware WebGL2 renderer & preload image assets
  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    const renderer = new ProceduralWebGLRenderer(canvas)
    rendererRef.current = renderer

    const syncSize = () => {
      const rect = container.getBoundingClientRect()
      const w = Math.max(320, Math.round(rect.width))
      const h = Math.max(240, Math.round(rect.height))
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      renderer.resize(w, h, dpr)
      setViewport({ width: w, height: h })
      renderer.render(world.getLatestEvaluation().composite, (id) => world.getAsset(id)?.dataUrl)
    }

    syncSize()
    const ro = new ResizeObserver(syncSize)
    ro.observe(container)

    // Preload any referenced image plates cleanly
    for (const asset of world.listAssets()) {
      if (asset.dataUrl) {
        void renderer.preloadAsset(asset.id, asset.dataUrl).then(() => {
          renderer.render(world.getLatestEvaluation().composite, (id) => world.getAsset(id)?.dataUrl)
        })
      }
    }

    return () => {
      ro.disconnect()
      renderer.dispose()
      rendererRef.current = null
    }
  }, [world])

  // Re-render WebGL2 scene whenever evaluated composite updates
  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    renderer.render(evaluation.composite, (id) => world.getAsset(id)?.dataUrl)
  }, [evaluation, world, viewport])

  // Single shared playback loop (never advances per view; honors prefers-reduced-motion)
  useEffect(() => {
    if (autoPlay && !world.getTimeline().playing) {
      world.setPlaying(true)
    }
  }, [autoPlay, world])

  useEffect(() => {
    if (!timeline.playing) return
    let rafId = 0
    let lastTs = performance.now()
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const speedScale = reduced ? 0.5 : 1.0

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000)) * speedScale
      lastTs = now
      world.advanceClock(dt, true)
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [timeline.playing, world])

  // Expose live deterministic inspection & export handle for ordinary App verification & video capture
  useEffect(() => {
    const win = window as unknown as Record<string, unknown>
    win.__THEOREM_PROCEDURAL_APP__ = {
      world,
      getRenderer: () => rendererRef.current,
      getEvaluation: () => world.getLatestEvaluation(),
      seekAndRender: async (t: number) => {
        const renderer = rendererRef.current
        if (renderer) {
          for (const asset of world.listAssets()) {
            if (asset.dataUrl) await renderer.preloadAsset(asset.id, asset.dataUrl)
          }
        }
        const ev = world.seek(t)
        if (renderer) {
          renderer.render(ev.composite, (id) => world.getAsset(id)?.dataUrl)
        }
        return {
          time: ev.time,
          revision: ev.revision,
          activeBindingRevision: ev.activeBindingRevision,
          stateDigest: ev.stateDigest,
          worldId: ev.worldId,
          runId: ev.runId,
          mountedViews: world.mountedViewCount(),
          traces: ev.traces,
          frameDataUrl: renderer ? renderer.capturePngDataUrl() : null,
        }
      },
      setPanels: (opts: { graph?: boolean; inspector?: boolean; selectedNodeId?: string }) => {
        if (typeof opts.graph === 'boolean') setGraphOpen(opts.graph)
        if (typeof opts.inspector === 'boolean') setInspectorOpen(opts.inspector)
        if (typeof opts.selectedNodeId === 'string') setSelectedNodeId(opts.selectedNodeId)
      },
    }
    return () => {
      delete win.__THEOREM_PROCEDURAL_APP__
    }
  }, [world])

  // Escape closes focused overlays cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setGraphOpen(false)
        setInspectorOpen(false)
        setSelectedHandleId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const handles = useMemo(
    () => (resolveHandles ? resolveHandles(evaluation, world) : []),
    [resolveHandles, evaluation, world],
  )

  const projectedHandles = useMemo(() => {
    const renderer = rendererRef.current
    if (!renderer || handles.length === 0) return []
    return handles
      .map((h) => ({
        handle: h,
        screen: renderer.projectWorldToScreen(h.worldPoint),
      }))
      .filter(
        (item) =>
          item.screen.visible &&
          item.screen.x >= 24 &&
          item.screen.x <= viewport.width - 24 &&
          item.screen.y >= 64 &&
          item.screen.y <= viewport.height - 150,
      )
  }, [handles, viewport, evaluation])

  const onHandlePointerDown = useCallback(
    (h: StageDirectHandle, e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      setSelectedHandleId(h.id)
      setDragState({
        handleId: h.id,
        startX: e.clientX,
        startVal: h.value,
        step: h.step,
        min: h.min,
        max: h.max,
      })
    },
    [],
  )

  const onHandlePointerMove = useCallback(
    (h: StageDirectHandle, e: ReactPointerEvent<HTMLButtonElement>) => {
      if (!dragState || dragState.handleId !== h.id) return
      const dx = e.clientX - dragState.startX
      const deltaSteps = Math.round(dx / 18)
      const next = Math.max(
        dragState.min,
        Math.min(dragState.max, Number((dragState.startVal + deltaSteps * dragState.step).toFixed(3))),
      )
      if (next !== h.value) {
        h.onChange(next)
        setLiveStatus(`${h.label} set to ${next}${h.unit ? ` ${h.unit}` : ''}.`)
      }
    },
    [dragState],
  )

  const onHandlePointerUp = useCallback(() => {
    setDragState(null)
  }, [])

  const onHandleKeyDown = useCallback(
    (h: StageDirectHandle, e: ReactKeyboardEvent<HTMLButtonElement>) => {
      const mult = e.shiftKey ? 0.5 : 1
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault()
        const next = Math.min(h.max, Number((h.value + h.step * mult).toFixed(3)))
        h.onChange(next)
        setLiveStatus(`${h.label} increased to ${next}.`)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault()
        const next = Math.max(h.min, Number((h.value - h.step * mult).toFixed(3)))
        h.onChange(next)
        setLiveStatus(`${h.label} decreased to ${next}.`)
      }
    },
    [],
  )

  const selectedTrace: NodeEvaluationTrace | undefined = useMemo(
    () => evaluation.traces.find((tr) => tr.nodeId === selectedNodeId) ?? evaluation.traces[0],
    [evaluation.traces, selectedNodeId],
  )

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === (selectedTrace?.nodeId ?? selectedNodeId)),
    [nodes, selectedTrace, selectedNodeId],
  )

  const authoredSource = useMemo(() => {
    if (!selectedNode) return null
    const authored = world.listAuthoredOperators().find((a) => a.opType === selectedNode.opType)
    if (authored) return authored.source
    if (typeof selectedNode.params.source === 'string') return selectedNode.params.source
    return null
  }, [selectedNode, world])

  const compact = viewport.width < 640
  const bottomOffset = composerClearancePx ?? (compact ? 192 : 148)

  const commitTimeInput = () => {
    const parsed = Number.parseFloat(timeInput)
    if (Number.isFinite(parsed)) {
      world.setPlaying(false)
      world.seek(parsed)
      setLiveStatus(`Seeked to ${parsed.toFixed(2)}s.`)
    } else {
      setTimeInput(timeline.currentTime.toFixed(2))
    }
  }

  return (
    <div
      ref={containerRef}
      data-procedural-stage="ready"
      data-world-id={world.worldId}
      data-run-id={world.runId}
      data-revision={world.revision}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: '100vh',
        overflow: 'hidden',
        background: '#050507',
        color: '#f4f4f5',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        userSelect: dragState ? 'none' : 'auto',
      }}
    >
      {/* Hardware WebGL2 + Image Compositor full-bleed stage */}
      <canvas
        ref={canvasRef}
        aria-label={world.title}
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
        }}
      />

      {/* Screen-reader polite status announcements */}
      <div
        role="status"
        aria-live="polite"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clip: 'rect(0,0,0,0)',
          whiteSpace: 'nowrap',
        }}
      >
        {liveStatus}
      </div>

      {/* Direct on-subject projected 3D manipulation handles (pointer drag + keyboard arrows; zero sliders) */}
      {projectedHandles.map(({ handle, screen }) => {
        const active = selectedHandleId === handle.id
        return (
          <div
            key={handle.id}
            style={{
              position: 'absolute',
              left: `${screen.x}px`,
              top: `${screen.y}px`,
              transform: 'translate(-50%, -50%)',
              zIndex: 12,
              pointerEvents: 'auto',
            }}
          >
            <button
              type="button"
              data-stage-handle={handle.id}
              aria-label={`${handle.label}: ${handle.valueLabel}. Drag horizontally or use arrow keys to adjust.`}
              onPointerDown={(e) => onHandlePointerDown(handle, e)}
              onPointerMove={(e) => onHandlePointerMove(handle, e)}
              onPointerUp={onHandlePointerUp}
              onKeyDown={(e) => onHandleKeyDown(handle, e)}
              onClick={() => setSelectedHandleId(active ? null : handle.id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 999,
                border: active ? '1.5px solid #fbbf24' : '1px solid rgba(251,191,36,0.55)',
                background: active ? 'rgba(245,158,11,0.28)' : 'rgba(9,9,12,0.78)',
                color: '#fef3c7',
                fontSize: 11,
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
                cursor: 'ew-resize',
                touchAction: 'none',
                backdropFilter: 'blur(8px)',
                boxShadow: '0 2px 12px rgba(0,0,0,0.45)',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: '#fbbf24',
                }}
              />
              <span>{handle.label}</span>
              <span style={{ opacity: 0.85 }}>{handle.valueLabel}</span>
            </button>
          </div>
        )
      })}

      {/* Minimal top-left shot & timecode bar */}
      <div
        style={{
          position: 'absolute',
          top: compact ? 12 : 16,
          left: compact ? 12 : 18,
          right: compact ? 12 : 'auto',
          zIndex: 20,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 6,
          pointerEvents: 'auto',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 12px',
            borderRadius: 999,
            border: '1px solid rgba(255,255,255,0.14)',
            background: 'rgba(10,10,14,0.76)',
            backdropFilter: 'blur(12px)',
            fontSize: 12,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: timeline.playing ? '#34d399' : '#f59e0b',
            }}
          />
          <span style={{ fontWeight: 600, letterSpacing: '-0.01em' }}>{world.title}</span>
          <span style={{ opacity: 0.65 }}>
            {timeline.currentTime.toFixed(2)}s / {timeline.duration.toFixed(0)}s
          </span>
        </div>

        {shots.length > 0 && (
          <div
            role="group"
            aria-label="Sequence shots"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              padding: 3,
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(10,10,14,0.72)',
              backdropFilter: 'blur(12px)',
            }}
          >
            {shots.map((shot) => {
              const isNear = Math.abs(timeline.currentTime - shot.time) < 1.2
              return (
                <button
                  key={shot.id}
                  type="button"
                  data-shot-id={shot.id}
                  onClick={() => {
                    world.setPlaying(false)
                    world.seek(shot.time)
                    setLiveStatus(`Jumped to shot ${shot.label} (${shot.time.toFixed(1)}s).`)
                  }}
                  style={{
                    padding: compact ? '4px 8px' : '4px 10px',
                    borderRadius: 999,
                    border: 'none',
                    background: isNear ? 'rgba(245,158,11,0.28)' : 'transparent',
                    color: isNear ? '#fde68a' : '#d4d4d8',
                    fontSize: 11,
                    fontWeight: isNear ? 600 : 500,
                    cursor: 'pointer',
                    touchAction: 'manipulation',
                  }}
                >
                  {shot.label}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Primary subject-first control bar anchored cleanly ABOVE the floating glass composer */}
      <div
        role="toolbar"
        aria-label="Sequence controls"
        style={{
          position: 'absolute',
          left: '50%',
          bottom: `${bottomOffset}px`,
          transform: 'translateX(-50%)',
          zIndex: 20,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 6,
          maxWidth: 'calc(100vw - 24px)',
          padding: '6px 8px',
          borderRadius: 14,
          border: '1px solid rgba(255,255,255,0.14)',
          background: 'rgba(12,12,16,0.82)',
          backdropFilter: 'blur(14px)',
          boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <button
          type="button"
          data-control="play-pause"
          onClick={() => {
            const next = !timeline.playing
            world.setPlaying(next)
            setLiveStatus(next ? 'Playback started.' : 'Playback paused.')
          }}
          style={{
            padding: '7px 14px',
            borderRadius: 9,
            border: 'none',
            background: '#d97706',
            color: '#ffffff',
            fontSize: 12,
            fontWeight: 600,
            cursor: 'pointer',
            touchAction: 'manipulation',
          }}
        >
          {timeline.playing ? 'Pause' : 'Play'}
        </button>

        <button
          type="button"
          aria-label="Step back 0.5 seconds"
          onClick={() => {
            world.setPlaying(false)
            world.seek(Math.max(0, timeline.currentTime - 0.5))
          }}
          style={secondaryBtnStyle}
        >
          −0.5s
        </button>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 11,
            color: '#a1a1aa',
          }}
        >
          <span className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>
            Timecode seconds
          </span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Timecode in seconds"
            value={timeInput}
            onChange={(e) => setTimeInput(e.target.value)}
            onBlur={commitTimeInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitTimeInput()
            }}
            style={{
              width: 54,
              padding: '5px 6px',
              borderRadius: 7,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'rgba(255,255,255,0.06)',
              color: '#f4f4f5',
              fontSize: 12,
              textAlign: 'center',
              fontVariantNumeric: 'tabular-nums',
            }}
          />
          <span>s</span>
        </label>

        <button
          type="button"
          aria-label="Step forward 0.5 seconds"
          onClick={() => {
            world.setPlaying(false)
            world.seek(Math.min(timeline.duration, timeline.currentTime + 0.5))
          }}
          style={secondaryBtnStyle}
        >
          +0.5s
        </button>

        <button
          type="button"
          data-control="toggle-graph"
          aria-expanded={graphOpen}
          onClick={() => setGraphOpen((o) => !o)}
          style={{
            ...secondaryBtnStyle,
            background: graphOpen ? 'rgba(245,158,11,0.24)' : 'rgba(255,255,255,0.07)',
            borderColor: graphOpen ? 'rgba(245,158,11,0.6)' : 'rgba(255,255,255,0.14)',
            color: graphOpen ? '#fde68a' : '#e4e4e7',
          }}
        >
          Graph
        </button>

        <button
          type="button"
          data-control="toggle-inspector"
          aria-expanded={inspectorOpen}
          onClick={() => setInspectorOpen((o) => !o)}
          style={{
            ...secondaryBtnStyle,
            background: inspectorOpen ? 'rgba(56,189,248,0.22)' : 'rgba(255,255,255,0.07)',
            borderColor: inspectorOpen ? 'rgba(56,189,248,0.55)' : 'rgba(255,255,255,0.14)',
            color: inspectorOpen ? '#bae6fd' : '#e4e4e7',
          }}
        >
          Inspect
        </button>

        <button
          type="button"
          data-control="undo"
          disabled={!world.canUndo}
          onClick={() => {
            if (world.undo()) setLiveStatus('Undid last construction edit.')
          }}
          style={{
            ...secondaryBtnStyle,
            opacity: world.canUndo ? 1 : 0.4,
            cursor: world.canUndo ? 'pointer' : 'not-allowed',
          }}
        >
          Undo{world.undoDepth > 0 ? ` (${world.undoDepth})` : ''}
        </button>
      </div>

      {/* Focused TouchDesigner-style Operator Graph & Authored Source Drawer (LCR-02, LCR-05) */}
      {graphOpen && (
        <aside
          aria-label="Procedural Operator Graph"
          data-panel="operator-graph"
          style={{
            position: 'absolute',
            top: compact ? 58 : 62,
            left: compact ? 10 : 18,
            width: compact ? 'calc(100vw - 20px)' : 340,
            maxHeight: `calc(100vh - ${bottomOffset + 128}px)`,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            zIndex: 25,
            borderRadius: 16,
            border: '1px solid rgba(255,255,255,0.15)',
            background: 'rgba(10,10,14,0.90)',
            backdropFilter: 'blur(16px)',
            padding: 14,
            fontSize: 12,
            fontVariantNumeric: 'tabular-nums',
            boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Operator Network</div>
              <div style={{ fontSize: 11, opacity: 0.65 }} translate="no">
                rev {world.revision} · {nodes.length} ops · {edges.length} links
              </div>
            </div>
            <button
              type="button"
              aria-label="Close Operator Network"
              onClick={() => setGraphOpen(false)}
              style={tinyBtnStyle}
            >
              Close
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {evaluation.traces.map((tr) => {
              const node = nodes.find((n) => n.id === tr.nodeId)
              const active = selectedTrace?.nodeId === tr.nodeId
              const accent = FAMILY_ACCENT[tr.family]
              const inEdges = edges.filter((e) => e.toNode === tr.nodeId)
              return (
                <div
                  key={tr.nodeId}
                  data-graph-node={tr.nodeId}
                  style={{
                    borderRadius: 10,
                    border: active ? `1px solid ${accent}` : '1px solid rgba(255,255,255,0.10)',
                    background: active ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.03)',
                    padding: '8px 10px',
                    opacity: tr.bypassed ? 0.55 : 1,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedNodeId(tr.nodeId)
                        setInspectorOpen(true)
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        background: 'none',
                        border: 'none',
                        color: '#f4f4f5',
                        padding: 0,
                        cursor: 'pointer',
                        textAlign: 'left',
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 9,
                          fontWeight: 700,
                          padding: '1px 5px',
                          borderRadius: 4,
                          background: `${accent}26`,
                          color: accent,
                          flexShrink: 0,
                        }}
                        translate="no"
                      >
                        {tr.family}
                      </span>
                      <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {tr.label}
                      </span>
                    </button>
                    {node && (
                      <button
                        type="button"
                        data-bypass-node={tr.nodeId}
                        onClick={() => {
                          world.setNodeBypass(tr.nodeId, !tr.bypassed)
                          setLiveStatus(`${tr.label} ${tr.bypassed ? 'enabled' : 'bypassed'}.`)
                        }}
                        style={{
                          ...tinyBtnStyle,
                          color: tr.bypassed ? '#fbbf24' : '#a1a1aa',
                        }}
                      >
                        {tr.bypassed ? 'Enable' : 'Bypass'}
                      </button>
                    )}
                  </div>
                  <div style={{ marginTop: 4, fontSize: 11, opacity: 0.72 }} translate="no">
                    {tr.summary}
                  </div>
                  {inEdges.length > 0 && (
                    <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {inEdges.map((edge) => (
                        <button
                          key={edge.id}
                          type="button"
                          title={`Disconnect ${edge.fromNode}.${edge.fromPort} → ${edge.toPort}`}
                          onClick={() => {
                            world.disconnect(edge.id)
                            setLiveStatus(`Disconnected ${edge.fromNode} from ${tr.label}.`)
                          }}
                          style={{
                            fontSize: 10,
                            padding: '1px 6px',
                            borderRadius: 999,
                            border: '1px solid rgba(255,255,255,0.14)',
                            background: 'rgba(255,255,255,0.04)',
                            color: '#d4d4d8',
                            cursor: 'pointer',
                          }}
                          translate="no"
                        >
                          ← {edge.fromNode}.{edge.fromPort} ×
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </aside>
      )}

      {/* Focused TouchDesigner-style Intermediate Data & Source Inspector (LCR-05) */}
      {inspectorOpen && selectedTrace && (
        <aside
          aria-label="Intermediate Operator Viewer"
          data-panel="data-inspector"
          style={{
            position: 'absolute',
            top: compact ? 58 : 62,
            right: compact ? 10 : 18,
            width: compact ? 'calc(100vw - 20px)' : 328,
            maxHeight: `calc(100vh - ${bottomOffset + 128}px)`,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            zIndex: 25,
            borderRadius: 16,
            border: '1px solid rgba(255,255,255,0.15)',
            background: 'rgba(10,10,14,0.90)',
            backdropFilter: 'blur(16px)',
            padding: 14,
            fontSize: 12,
            fontVariantNumeric: 'tabular-nums',
            boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{selectedTrace.label}</div>
              <div style={{ fontSize: 11, opacity: 0.65 }} translate="no">
                {selectedTrace.opType} · {world.worldId}
              </div>
            </div>
            <button
              type="button"
              aria-label="Close Intermediate Viewer"
              onClick={() => setInspectorOpen(false)}
              style={tinyBtnStyle}
            >
              Close
            </button>
          </div>

          <div
            style={{
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.10)',
              background: 'rgba(255,255,255,0.03)',
              padding: 10,
              marginBottom: 10,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.8, marginBottom: 6 }}>
              Live Output Data (t = {evaluation.time.toFixed(2)}s)
            </div>
            <pre
              translate="no"
              style={{
                margin: 0,
                fontSize: 11,
                lineHeight: 1.45,
                color: '#fde68a',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {JSON.stringify(selectedTrace.preview, null, 2)}
            </pre>
          </div>

          {/* Direct numeric parameter editors for the selected node (contextual exact entry — zero sliders) */}
          {selectedNode &&
            Object.values(selectedNode.params).some((val) => typeof val === 'number') && (
            <div
              style={{
                borderRadius: 10,
                border: '1px solid rgba(255,255,255,0.10)',
                background: 'rgba(255,255,255,0.03)',
                padding: 10,
                marginBottom: authoredSource ? 10 : 0,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.8, marginBottom: 6 }}>
                Parameters
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {Object.entries(selectedNode.params)
                  .filter(([, val]) => typeof val === 'number')
                  .map(([key, val]) => (
                    <label
                      key={key}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 11,
                      }}
                    >
                      <span translate="no" style={{ opacity: 0.8 }}>{key}</span>
                      <input
                        type="number"
                        step="any"
                        aria-label={`${selectedNode.label} ${key}`}
                        value={Number(val)}
                        onChange={(e) => {
                          const n = Number(e.target.value)
                          if (Number.isFinite(n)) {
                            world.setNodeParams(selectedNode.id, { [key]: n }, `Set ${selectedNode.id}.${key}`)
                          }
                        }}
                        style={{
                          width: 84,
                          padding: '3px 6px',
                          borderRadius: 6,
                          border: '1px solid rgba(255,255,255,0.16)',
                          background: 'rgba(255,255,255,0.06)',
                          color: '#f4f4f5',
                          fontSize: 11,
                          textAlign: 'right',
                        }}
                      />
                    </label>
                  ))}
              </div>
            </div>
          )}

          {/* Exact authored operator or cables.gl source code viewer */}
          {authoredSource && (
            <div
              style={{
                borderRadius: 10,
                border: '1px solid rgba(255,255,255,0.10)',
                background: 'rgba(0,0,0,0.45)',
                padding: 10,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.8, marginBottom: 6 }}>
                Authored Operator Source
              </div>
              <pre
                translate="no"
                style={{
                  margin: 0,
                  fontSize: 10.5,
                  lineHeight: 1.4,
                  color: '#bae6fd',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  maxHeight: 200,
                  overflowY: 'auto',
                }}
              >
                {authoredSource}
              </pre>
            </div>
          )}
        </aside>
      )}
    </div>
  )
}

const secondaryBtnStyle = {
  padding: '6px 10px',
  borderRadius: 9,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(255,255,255,0.07)',
  color: '#e4e4e7',
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
  touchAction: 'manipulation' as const,
}

const tinyBtnStyle = {
  padding: '3px 8px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(255,255,255,0.06)',
  color: '#d4d4d8',
  fontSize: 10.5,
  cursor: 'pointer',
  touchAction: 'manipulation' as const,
}
