// Mounted Programmable Visual Media 1.0 stage & cross-engine inspector inside
// MixedArtifactSurface (`SPEC-THEOREM-PROGRAMMABLE-VISUAL-MEDIA-1.0` SPEC-01..09,
// PV-A11, PV-A12, PV-A17, PV-A25, PV-A27, PV-A29, PV-A42, PV-A44, PV-A58, PV-A59, PV-A61).
//
// Follows Theorem DESIGN.md & accessible tab patterns:
// - Single-row `role="tablist"`, `<button type="button" role="tab">`, `aria-selected`,
//   `role="tabpanel"` with `aria-labelledby` & `hidden`.
// - Crisp 1px `border-border` geometry, zero left-hand accent border rails.
// - Xanadu candidate exploration keeps accepted revision untouched until explicit commit
//   and issues zero paid provider calls on pure parameter/typography edits.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  createTrackerClient,
  type VisualAtlasCompositeWire,
  type VisualCadRebuildWire,
  type VisualDatashaderViewportWire,
  type VisualVegaSignalWire,
} from '@/lib/tracker/api'
import type { DurableMediaSlot } from './mixed-artifact-surface'

const UNAVAILABLE_LOCAL_ENGINES = new Set([
  'mitsuba3',
  'diffvg_remote_unconfigured',
  'slang_remote_unconfigured',
  'omnisvg',
  'ar_visual_worker',
])

export type StructuralOracleStatus =
  | 'valid_native_svg'
  | 'valid_procedural_program'
  | 'failed_embeds_raster'
  | 'denied_external_reference'
  | 'denied_unsafe_script'

export function evaluateSvgAndSourceSafety(source: string): {
  oracle: StructuralOracleStatus
  rendererStatus: 'ready' | 'unavailable' | 'notChecked'
  primitiveCount: number
  detail: string
} {
  const trimmed = source.trim()
  const lower = trimmed.toLowerCase()
  if (
    lower.includes('<script') ||
    lower.includes('javascript:') ||
    /\bon[a-z]+\s*=/.test(lower) ||
    lower.includes('<!entity')
  ) {
    return {
      oracle: 'denied_unsafe_script',
      rendererStatus: 'unavailable',
      primitiveCount: 0,
      detail: 'Unsafe script, event handler, or XML entity expansion denied.',
    }
  }
  if (
    (lower.includes('href="http://') ||
      lower.includes('href="https://') ||
      lower.includes("href='http://") ||
      lower.includes("href='https://") ||
      lower.includes('url(http')) &&
    lower.startsWith('<svg')
  ) {
    return {
      oracle: 'denied_external_reference',
      rendererStatus: 'unavailable',
      primitiveCount: 0,
      detail: 'Unauthorized external SVG asset fetch denied; retained source preserved.',
    }
  }
  if (
    lower.startsWith('<svg') &&
    (lower.includes('<image') || lower.includes('data:image/'))
  ) {
    return {
      oracle: 'failed_embeds_raster',
      rendererStatus: 'notChecked',
      primitiveCount: 0,
      detail: 'Raster-in-SVG shortcut rejected by structural editability oracle (PV-TR27).',
    }
  }
  if (lower.startsWith('<svg')) {
    const matches =
      trimmed.match(/<(path|rect|circle|ellipse|line|polyline|polygon|text)\b/gi) ?? []
    return {
      oracle: 'valid_native_svg',
      rendererStatus: matches.length > 0 ? 'ready' : 'notChecked',
      primitiveCount: matches.length,
      detail: `${matches.length} native editable vector primitive(s) verified.`,
    }
  }
  return {
    oracle: 'valid_procedural_program',
    rendererStatus: 'ready',
    primitiveCount: 1,
    detail: 'Structured native procedural source retained.',
  }
}

type VisualTab = 'stage' | 'cad' | 'data' | 'region' | 'atlas'

export type ProgrammableVisualPanelProps = {
  artifactId: string
  revision?: number
  title: string
  proceduralSource: string
  parameters: Record<string, string | number>
  mediaSlots: DurableMediaSlot[]
  defaultExpanded?: boolean
  evolutionEnabled?: boolean
  activeGenerationRef?: string
  onCommitParameter: (key: string, value: string | number) => void
  onCommitProceduralSource: (nextSource: string) => void
}

export function ProgrammableVisualPanel({
  artifactId,
  revision = 1,
  title,
  proceduralSource,
  parameters,
  mediaSlots,
  defaultExpanded = true,
  evolutionEnabled = false,
  activeGenerationRef = 'gen:incumbent:0',
  onCommitParameter,
  onCommitProceduralSource,
}: ProgrammableVisualPanelProps) {
  const baseId = useId()
  const client = useMemo(() => createTrackerClient(), [])
  const [activeTab, setActiveTab] = useState<VisualTab>('stage')
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [statusNote, setStatusNote] = useState<string>('')

  // Xanadu candidate draft state (PV-A11, PV-A58): isolated from accepted server revision until commit!
  const [candidateParams, setCandidateParams] = useState<Record<string, string | number>>({})
  const hasCandidate = Object.keys(candidateParams).length > 0

  useEffect(() => {
    // Clear committed keys only when upstream parameters advance cleanly
    setCandidateParams((prev) => {
      const next: Record<string, string | number> = {}
      for (const [k, v] of Object.entries(prev)) {
        if (parameters[k] !== v) {
          next[k] = v
        }
      }
      return next
    })
  }, [parameters])

  const effectiveParams = useMemo(
    () => ({ ...parameters, ...candidateParams }),
    [parameters, candidateParams],
  )

  const declaredEngine =
    typeof effectiveParams.engine === 'string' ? effectiveParams.engine.trim() : ''
  const safety = useMemo(
    () => evaluateSvgAndSourceSafety(proceduralSource),
    [proceduralSource],
  )
  const rendererStatus: 'ready' | 'unavailable' | 'notChecked' = UNAVAILABLE_LOCAL_ENGINES.has(
    declaredEngine,
  )
    ? 'unavailable'
    : safety.rendererStatus

  const lastGoodPreviewSvg =
    typeof parameters.lastGoodPreviewSvg === 'string' ? parameters.lastGoodPreviewSvg : null

  // Synthesize live SVG preview reflecting Xanadu candidate parameters without mutating accepted state
  const renderedStageSvg = useMemo(() => {
    if (rendererStatus !== 'ready' || safety.oracle !== 'valid_native_svg') {
      return null
    }
    const cols = Number(effectiveParams.cols ?? effectiveParams.motifCols ?? 0)
    const spacing = Number(effectiveParams.spacingPx ?? effectiveParams.motifSpacing ?? 18)
    if (cols > 0 && Number.isFinite(cols)) {
      const clampedCols = Math.max(1, Math.min(16, Math.round(cols)))
      const step = Math.max(6, Math.min(48, Number.isFinite(spacing) ? spacing : 18))
      const bars: string[] = []
      for (let i = 0; i < clampedCols; i += 1) {
        const x = 14 + i * step
        bars.push(
          `<line x1="${x}" y1="14" x2="${x}" y2="106" stroke="#5B3A25" stroke-width="2.2" data-motif-bar="${i}"/>`,
        )
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120" width="220" height="120" data-xanadu-cols="${clampedCols}"><rect x="2" y="2" width="216" height="116" fill="#F8F2E4" stroke="#B8332A" stroke-width="1.5"/>${bars.join('')}</svg>`
    }
    return proceduralSource
  }, [effectiveParams, proceduralSource, rendererStatus, safety.oracle])

  // --- CADrs shared-owner orthographic drawing state (PV-A17) ---
  const [cadWidthMm, setCadWidthMm] = useState<number>(
    Number(parameters.widthMm ?? 80),
  )
  const [cadPreview, setCadPreview] = useState<VisualCadRebuildWire | null>(null)

  async function runCadRebuild(nextWidthMm: number) {
    const heightMm = Number(effectiveParams.heightMm ?? 40)
    const thicknessMm = Number(effectiveParams.thicknessMm ?? 10)
    const holeDiameterMm = Number(effectiveParams.holeDiameterMm ?? 12)
    try {
      const payload = await client.rebuildVisualCadrs({
        artifactId,
        widthMm: nextWidthMm,
        heightMm,
        thicknessMm,
        holeDiameterMm,
      })
      setCadPreview(payload)
      onCommitParameter('widthMm', nextWidthMm)
      setStatusNote(`CADrs rebuilt bracket: ${nextWidthMm} mm (${payload.volumeMm3.toFixed(1)} mm³)`)
      return
    } catch {
      // Fall through to honest unavailable note if server route unreachable
    }
    setStatusNote('CADrs worker endpoint unreachable; retained source unchanged.')
  }

  // --- Vega signal & Datashader viewport fencing state (PV-A27, PV-A29) ---
  const [vegaCategory, setVegaCategory] = useState<string>('ALL')
  const [vegaPreview, setVegaPreview] = useState<VisualVegaSignalWire | null>(null)

  const latestIssuedSeqRef = useRef<number>(0)
  const latestAcceptedSeqRef = useRef<number>(0)
  const [acceptedViewport, setAcceptedViewport] = useState<VisualDatashaderViewportWire | null>(
    null,
  )
  const [fencedStaleCount, setFencedStaleCount] = useState<number>(0)

  async function runVegaSignal(category: string) {
    setVegaCategory(category)
    try {
      const payload = await client.renderVisualVega({ artifactId, selectedCategory: category })
      setVegaPreview(payload)
      setStatusNote(
        `Vega signal '${category}': live=${payload.filteredTotal}, static=${payload.staticExportTotal}`,
      )
    } catch {
      setStatusNote('Vega signal endpoint unreachable.')
    }
  }

  async function requestDatashaderViewport(zoomFactor: number) {
    latestIssuedSeqRef.current += 1
    const seq = latestIssuedSeqRef.current
    const half = 0.5 / Math.pow(1.4, seq * zoomFactor)
    const bounds: [number, number, number, number] = [
      Number((0.5 - half).toFixed(4)),
      Number((0.5 + half).toFixed(4)),
      Number((0.5 - half).toFixed(4)),
      Number((0.5 + half).toFixed(4)),
    ]
    try {
      const payload = await client.queryVisualDatashaderViewport({
        artifactId,
        viewportSeq: seq,
        bounds,
      })
      if (payload.viewportSeq < latestAcceptedSeqRef.current) {
        setFencedStaleCount((c) => c + 1)
        setStatusNote(
          `Fenced stale Datashader viewport seq ${payload.viewportSeq} (active seq ${latestAcceptedSeqRef.current}).`,
        )
        return
      }
      latestAcceptedSeqRef.current = payload.viewportSeq
      setAcceptedViewport(payload)
    } catch {
      setStatusNote('Datashader viewport request failed.')
    }
  }

  // --- Region correspondence & Evolution-off guard (PV-A42, PV-A61, PV-A65, PV-A66) ---
  const [selectedRegion, setSelectedRegion] = useState<{
    regionId: string
    epistemicLabel: 'inferred'
    maskBoundsPx: [number, number, number, number]
    transform: string
  } | null>(null)
  const [localEvolutionEnabled, setLocalEvolutionEnabled] = useState<boolean>(evolutionEnabled)
  const [cognitionAdviserEnabled, setCognitionAdviserEnabled] = useState<boolean>(false)
  const [hgOrdinal, setHgOrdinal] = useState<number>(1)
  const [hgActiveDigest, setHgActiveDigest] = useState<string>(activeGenerationRef)
  const [hgLastRefusal, setHgLastRefusal] = useState<string>('')
  const [hgExportedPackageId, setHgExportedPackageId] = useState<string>('')
  const [enrollmentStatus, setEnrollmentStatus] = useState<
    'idle' | 'refused_evolution_disabled' | 'enrolled_test_lab'
  >('idle')

  async function handleAdoptGeneration(candidateId: string, qualified: boolean) {
    setHgLastRefusal('')
    try {
      const res = await client.adoptVisualMethodGeneration({
        artifactId,
        candidateId,
        qualified,
      })
      setHgOrdinal(res.ordinal)
      setHgActiveDigest(res.activeDigest)
      setStatusNote(`Adopted visual method generation ${res.ordinal} (${res.activeDigest}).`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setHgLastRefusal(msg)
      setStatusNote(`Adoption refused: ${msg}`)
    }
  }

  async function handleRestoreGeneration() {
    setHgLastRefusal('')
    try {
      const res = await client.restoreVisualMethodGeneration({
        artifactId,
        targetOrdinal: 1,
      })
      setHgOrdinal(res.ordinal)
      setHgActiveDigest(res.activeDigest)
      setStatusNote(`Restored compatible composition at generation ${res.ordinal}; artwork unchanged.`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setHgLastRefusal(msg)
    }
  }

  async function handleExportShareSafe() {
    try {
      const res = await client.exportShareSafeVisualMethod({ artifactId })
      if (res.privateEvidenceStripped && !res.containsPrivateMediaBytes) {
        setHgExportedPackageId(res.packageId)
        setStatusNote(`Exported share-safe visual package ${res.packageId} (${res.license}).`)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setHgLastRefusal(msg)
    }
  }

  // --- Kyoto full poster & cross-engine atlas state (PV-A25, PV-A59) ---
  const [atlasPreview, setAtlasPreview] = useState<VisualAtlasCompositeWire | null>(null)

  async function renderKyotoPosterOrAtlas(opts: {
    roofSpanMm?: number
    overrideTitle?: string
  }) {
    const nextTitle = opts.overrideTitle ?? title
    const roofSpanMm = opts.roofSpanMm ?? Number(effectiveParams.roofSpanMm ?? 4200)
    try {
      const payload = await client.renderVisualPoster({
        artifactId,
        revision,
        title: nextTitle,
        roofSpanMm,
        heroAssetId: mediaSlots[0]?.assetId ?? null,
        previousRoofSpanMm: Number(parameters.roofSpanMm ?? 4200),
      })
      setAtlasPreview(payload)
      if (opts.roofSpanMm !== undefined && opts.roofSpanMm !== parameters.roofSpanMm) {
        onCommitParameter('roofSpanMm', opts.roofSpanMm)
      }
      if (opts.overrideTitle !== undefined && opts.overrideTitle !== title) {
        onCommitParameter('posterTitle', opts.overrideTitle)
      }
    } catch {
      setStatusNote('Poster/atlas compositor endpoint unreachable.')
    }
  }

  function stageCandidateParam(key: string, raw: string, wasNumber: boolean) {
    const parsed: string | number = wasNumber ? Number(raw) : raw
    setCandidateParams((prev) => ({ ...prev, [key]: parsed }))
  }

  function commitAllCandidates() {
    for (const [k, v] of Object.entries(candidateParams)) {
      onCommitParameter(k, v)
    }
    setCandidateParams({})
    setStatusNote('Committed Xanadu candidate parameters with 0 paid provider calls.')
  }

  function discardCandidates() {
    setCandidateParams({})
    setStatusNote('Discarded candidate exploration; accepted revision unchanged.')
  }

  const tabs: Array<{ id: VisualTab; label: string }> = [
    { id: 'stage', label: 'Visual stage & Xanadu' },
    { id: 'cad', label: 'CADrs drawing' },
    { id: 'data', label: 'Vega & Datashader' },
    { id: 'region', label: 'Region & Evolution guard' },
    { id: 'atlas', label: 'Kyoto poster & atlas' },
  ]

  return (
    <section
      data-slot="programmable-visual-panel"
      data-artifact-id={artifactId}
      data-accepted-revision={revision}
      data-active-generation-ref={activeGenerationRef}
      className="@container space-y-3 border-t border-border pt-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-semibold text-ink">Programmable visual engines</h4>
          <span
            data-renderer-status={rendererStatus}
            className="rounded border border-border bg-muted/60 px-2 py-0.5 font-mono text-[10px]"
          >
            renderer: {rendererStatus}
          </span>
          <span
            data-structural-oracle={safety.oracle}
            className="rounded border border-border bg-muted/60 px-2 py-0.5 font-mono text-[10px]"
          >
            oracle: {safety.oracle}
          </span>
          {hasCandidate ? (
            <span
              data-xanadu-candidate-state="staged"
              className="rounded border border-border bg-raised px-2 py-0.5 font-mono text-[10px]"
            >
              candidate staged (accepted rev {revision} untouched)
            </span>
          ) : (
            <span
              data-xanadu-candidate-state="clean"
              className="font-mono text-[10px] text-ink-muted"
            >
              accepted rev {revision}
            </span>
          )}
        </div>
        <button
          type="button"
          data-action="toggle-visual-stage-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="rounded border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium hover:bg-hover"
        >
          {expanded ? 'Close visual inspector' : 'Open visual inspector'}
        </button>
      </div>

      <div aria-live="polite" className="sr-only">
        {statusNote}
      </div>

      {expanded ? (
        <div className="space-y-3">
          <div
            role="tablist"
            aria-label="Programmable visual engine views"
            className="flex gap-1 overflow-x-auto border-b border-border pb-1"
          >
            {tabs.map((tab) => {
              const selected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  id={`${baseId}-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  data-visual-tab={tab.id}
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`shrink-0 rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    selected
                      ? 'border border-border bg-raised text-ink'
                      : 'text-ink-muted hover:bg-hover'
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          {/* TAB 1: Visual Stage, Honest Degradation, Structural Oracle & Xanadu Direct Manipulation */}
          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-stage`}
            hidden={activeTab !== 'stage'}
          >
            <div className="grid gap-3 @2xl:grid-cols-2">
              <div className="space-y-2 rounded-lg border border-border bg-raised/30 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Live native preview</span>
                  <span className="font-mono text-[10px] text-ink-muted">{safety.detail}</span>
                </div>
                {rendererStatus !== 'ready' ? (
                  <div
                    role="status"
                    data-degraded-reason={declaredEngine || safety.oracle}
                    className="space-y-2 rounded border border-border bg-muted/40 p-2.5 text-[11px]"
                  >
                    <p className="font-medium">
                      Runtime {rendererStatus}: {declaredEngine || safety.oracle}
                    </p>
                    <p className="text-ink-muted">
                      No synthetic render claimed and no unauthorized network fetch issued. Retained
                      source remains editable.
                    </p>
                    {lastGoodPreviewSvg ? (
                      <div
                        data-retained-last-good-preview="true"
                        className="rounded border border-border bg-artifact p-2"
                        dangerouslySetInnerHTML={{ __html: lastGoodPreviewSvg }}
                      />
                    ) : null}
                  </div>
                ) : renderedStageSvg ? (
                  <div
                    data-slot="native-svg-stage"
                    className="flex min-h-32 items-center justify-center rounded border border-border bg-artifact p-2"
                    dangerouslySetInnerHTML={{ __html: renderedStageSvg }}
                  />
                ) : (
                  <pre className="max-h-36 overflow-auto rounded border border-border bg-artifact p-2 font-mono text-[10px]">
                    {proceduralSource}
                  </pre>
                )}
              </div>

              <div className="space-y-2.5 rounded-lg border border-border bg-raised/30 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Xanadu direct manipulation handles</span>
                  <span className="font-mono text-[10px] text-ink-muted">0 provider calls</span>
                </div>
                {Object.entries(effectiveParams)
                  .filter(([k]) => k !== 'lastGoodPreviewSvg')
                  .map(([key, val]) => {
                    const isNum = typeof parameters[key] === 'number' || typeof val === 'number'
                    return (
                      <div key={key} className="space-y-1">
                        <div className="flex items-center justify-between font-mono text-[10px]">
                          <span>{key}</span>
                          <span>{String(val)}</span>
                        </div>
                        <input
                          data-xanadu-param={key}
                          aria-label={`Xanadu handle ${key}`}
                          type={isNum ? 'range' : 'text'}
                          min={isNum ? 1 : undefined}
                          max={isNum ? 64 : undefined}
                          step={isNum ? 1 : undefined}
                          value={String(val)}
                          onChange={(e) => stageCandidateParam(key, e.target.value, isNum)}
                          className="w-full"
                        />
                      </div>
                    )
                  })}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    data-action="commit-xanadu-candidate"
                    disabled={!hasCandidate}
                    onClick={commitAllCandidates}
                    className="rounded border border-border bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-hover disabled:opacity-50"
                  >
                    Commit candidate
                  </button>
                  <button
                    type="button"
                    data-action="discard-xanadu-candidate"
                    disabled={!hasCandidate}
                    onClick={discardCandidates}
                    className="rounded border border-border bg-raised px-2.5 py-1 text-[11px] hover:bg-hover disabled:opacity-50"
                  >
                    Discard candidate
                  </button>
                  {safety.oracle === 'valid_native_svg' ? (
                    <button
                      type="button"
                      data-action="apply-native-color-handle"
                      onClick={() => {
                        const updated = proceduralSource.replace(
                          /#[0-9a-fA-F]{6}/,
                          (old) => (old.toUpperCase() === '#0F8A5F' ? '#B8332A' : '#0F8A5F'),
                        )
                        onCommitProceduralSource(updated)
                      }}
                      className="rounded border border-border bg-muted/60 px-2.5 py-1 text-[11px] hover:bg-hover"
                    >
                      Toggle native SVG accent
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          {/* TAB 2: CADrs Parametric Bracket & Orthographic Drawing (PV-A17) */}
          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-cad`}
            hidden={activeTab !== 'cad'}
          >
            <div className="space-y-3 rounded-lg border border-border bg-raised/30 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 font-mono text-[11px]">
                  <span>Bracket width (mm)</span>
                  <input
                    data-cad-input="widthMm"
                    type="number"
                    min={24}
                    max={400}
                    value={cadWidthMm}
                    onChange={(e) => setCadWidthMm(Number(e.target.value))}
                    className="w-24 rounded border border-border bg-muted/50 px-2 py-1"
                  />
                </label>
                <button
                  type="button"
                  data-action="cadrs-rebuild-drawing"
                  onClick={() => void runCadRebuild(cadWidthMm)}
                  className="rounded border border-border bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-hover"
                >
                  Rebuild B-rep &amp; orthographic drawing
                </button>
              </div>
              {cadPreview ? (
                <div
                  data-slot="cadrs-orthographic-preview"
                  data-cad-volume-mm3={cadPreview.volumeMm3}
                  className="space-y-2"
                >
                  <p className="font-mono text-[11px]">
                    Measured: {cadPreview.widthMm} mm × {cadPreview.heightMm} mm ×{' '}
                    {cadPreview.thicknessMm} mm (Ø{cadPreview.holeDiameterMm} mm) · Volume{' '}
                    {cadPreview.volumeMm3.toFixed(2)} mm³ · .ron retained:{' '}
                    {String(cadPreview.ronSourceRetained)}
                  </p>
                  <div
                    className="rounded border border-border bg-artifact p-2"
                    dangerouslySetInnerHTML={{ __html: cadPreview.orthographicSvg }}
                  />
                </div>
              ) : null}
            </div>
          </div>

          {/* TAB 3: Reactive Vega Signal & Datashader Interactive Viewport (PV-A27, PV-A29) */}
          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-data`}
            hidden={activeTab !== 'data'}
          >
            <div className="grid gap-3 @2xl:grid-cols-2">
              <div className="space-y-2 rounded-lg border border-border bg-raised/30 p-3">
                <span className="font-medium">Reactive Vega region filter (PV-A27)</span>
                <div className="flex flex-wrap gap-1.5">
                  {['ALL', 'Gion', 'Arashiyama', 'Fushimi'].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      data-vega-filter={cat}
                      aria-pressed={vegaCategory === cat}
                      onClick={() => void runVegaSignal(cat)}
                      className="rounded border border-border bg-muted/60 px-2 py-0.5 text-[11px] hover:bg-hover"
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                {vegaPreview ? (
                  <div
                    data-vega-filtered-total={vegaPreview.filteredTotal}
                    data-vega-static-total={vegaPreview.staticExportTotal}
                    data-vega-dataset-digest={vegaPreview.datasetDigest}
                    className="space-y-1.5"
                  >
                    <p className="font-mono text-[10px]">
                      signal={vegaPreview.selectedCategory} · live={vegaPreview.filteredTotal} ·
                      staticExport={vegaPreview.staticExportTotal} · sourceDigest=
                      {vegaPreview.datasetDigest.slice(0, 12)}
                    </p>
                    <div
                      className="max-h-36 overflow-auto rounded border border-border bg-artifact p-1.5"
                      dangerouslySetInnerHTML={{ __html: vegaPreview.svg }}
                    />
                  </div>
                ) : null}
              </div>

              <div className="space-y-2 rounded-lg border border-border bg-raised/30 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Datashader viewport (PV-A29)</span>
                  <span className="font-mono text-[10px] text-ink-muted">
                    Aggregate bin inspection only (no individual point claim)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-action="datashader-zoom-in"
                    onClick={() => void requestDatashaderViewport(1)}
                    className="rounded border border-border bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-hover"
                  >
                    Zoom / pan viewport
                  </button>
                  <span
                    data-accepted-viewport-seq={acceptedViewport?.viewportSeq ?? 0}
                    data-fenced-stale-viewports={fencedStaleCount}
                    className="font-mono text-[10px]"
                  >
                    accepted seq: {acceptedViewport?.viewportSeq ?? 0} · fenced stale:{' '}
                    {fencedStaleCount}
                  </span>
                </div>
                {acceptedViewport ? (
                  <div
                    data-slot="datashader-bin-readout"
                    className="space-y-1 rounded border border-border bg-artifact p-2 font-mono text-[10px]"
                  >
                    <div>bounds: [{acceptedViewport.bounds.join(', ')}]</div>
                    <div>
                      totalCount: {acceptedViewport.totalCount} · maxBinWeight:{' '}
                      {acceptedViewport.maxBinWeight}
                    </div>
                    {acceptedViewport.bins[0] ? (
                      <div>
                        inspectedBin(0,0): count={acceptedViewport.bins[0].count}, weight=
                        {acceptedViewport.bins[0].weight}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* TAB 4: Shoji Region Correspondence & Ordinary-Editing vs Evolution Boundary (PV-A42, PV-A61) */}
          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-region`}
            hidden={activeTab !== 'region'}
          >
            <div className="grid gap-3 @2xl:grid-cols-2">
              <div className="space-y-2 rounded-lg border border-border bg-raised/30 p-3">
                <span className="font-medium">Region-to-object correspondence (PV-A42)</span>
                <p
                  data-immutable-source-asset={mediaSlots[0]?.assetId ?? 'none'}
                  className="font-mono text-[10px] text-ink-muted"
                >
                  Immutable R0 source: {mediaSlots[0]?.assetId ?? 'none'}
                </p>
                <button
                  type="button"
                  data-action="select-shoji-region"
                  onClick={() =>
                    setSelectedRegion({
                      regionId: 'region:shoji-lattice',
                      epistemicLabel: 'inferred',
                      maskBoundsPx: [16, 16, 112, 112],
                      transform: 'translate(16,16) scale(1,1)',
                    })
                  }
                  className="rounded border border-border bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-hover"
                >
                  Select shoji lattice region
                </button>
                {selectedRegion ? (
                  <div
                    data-region-correspondence={selectedRegion.regionId}
                    className="rounded border border-border bg-artifact p-2 font-mono text-[10px]"
                  >
                    <div>id: {selectedRegion.regionId}</div>
                    <div>epistemic: {selectedRegion.epistemicLabel}</div>
                    <div>maskPx: [{selectedRegion.maskBoundsPx.join(', ')}]</div>
                    <div>transform: {selectedRegion.transform}</div>
                  </div>
                ) : null}
              </div>

              <div className="space-y-2 rounded-lg border border-border bg-raised/30 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">Evolution &amp; optional cognition (PV-A61..A66)</span>
                  <button
                    type="button"
                    data-action="toggle-local-evolution"
                    onClick={() => setLocalEvolutionEnabled((v) => !v)}
                    className="rounded border border-border bg-muted/60 px-2 py-0.5 text-[10px]"
                  >
                    {localEvolutionEnabled ? 'Disable evolution' : 'Enable evolution'}
                  </button>
                </div>
                <p
                  data-hg-ordinal={hgOrdinal}
                  data-hg-active-digest={hgActiveDigest}
                  data-cognition-adviser-enabled={String(cognitionAdviserEnabled)}
                  className="text-[11px] text-ink-muted"
                >
                  Evolution active: {localEvolutionEnabled ? 'yes' : 'off (default)'} · ordinal:{' '}
                  <span className="font-mono">{hgOrdinal}</span> · digest:{' '}
                  <span className="font-mono">{hgActiveDigest}</span> · adviser:{' '}
                  <span className="font-mono">{cognitionAdviserEnabled ? 'on' : 'off'}</span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    data-action="attempt-experiment-enroll"
                    onClick={() => {
                      if (!localEvolutionEnabled) {
                        setEnrollmentStatus('refused_evolution_disabled')
                      } else {
                        setEnrollmentStatus('enrolled_test_lab')
                      }
                    }}
                    className="rounded border border-border bg-muted px-2 py-1 text-[11px] font-medium hover:bg-hover"
                  >
                    Enroll feedback in experiment
                  </button>
                  <button
                    type="button"
                    data-action="toggle-cognition-adviser"
                    onClick={() => setCognitionAdviserEnabled((v) => !v)}
                    className="rounded border border-border bg-muted/60 px-2 py-1 text-[11px] hover:bg-hover"
                  >
                    Toggle optional adviser
                  </button>
                  <button
                    type="button"
                    data-action="hg-adopt-qualified"
                    onClick={() => void handleAdoptGeneration('visual-shoji-v2', true)}
                    className="rounded border border-border bg-muted px-2 py-1 text-[11px] font-medium hover:bg-hover"
                  >
                    Adopt qualified method
                  </button>
                  <button
                    type="button"
                    data-action="hg-restore-prior"
                    onClick={() => void handleRestoreGeneration()}
                    className="rounded border border-border bg-muted/60 px-2 py-1 text-[11px] hover:bg-hover"
                  >
                    Restore prior generation
                  </button>
                  <button
                    type="button"
                    data-action="hg-attempt-unqualified"
                    onClick={() => void handleAdoptGeneration('unqualified-draft', false)}
                    className="rounded border border-border bg-raised px-2 py-1 text-[11px] hover:bg-hover"
                  >
                    Try unqualified candidate
                  </button>
                  <button
                    type="button"
                    data-action="hg-export-share-safe"
                    onClick={() => void handleExportShareSafe()}
                    className="rounded border border-border bg-muted/60 px-2 py-1 text-[11px] hover:bg-hover"
                  >
                    Export share-safe package
                  </button>
                </div>
                <p
                  data-evolution-enrollment-status={enrollmentStatus}
                  data-hg-last-refusal={hgLastRefusal}
                  data-hg-share-safe-package={hgExportedPackageId}
                  className="font-mono text-[10px]"
                >
                  status: {enrollmentStatus}
                  {hgExportedPackageId ? ` · exported: ${hgExportedPackageId}` : ''}
                  {hgLastRefusal ? ` · refused: ${hgLastRefusal}` : ''}
                </p>
              </div>
            </div>
          </div>

          {/* TAB 5: Kyoto Full Poster & Cross-Engine Atlas (PV-A25, PV-A59) */}
          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-atlas`}
            hidden={activeTab !== 'atlas'}
          >
            <div className="space-y-2.5 rounded-lg border border-border bg-raised/30 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-action="render-kyoto-poster"
                  onClick={() => void renderKyotoPosterOrAtlas({})}
                  className="rounded border border-border bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-hover"
                >
                  Render full Kyoto poster / atlas
                </button>
                <button
                  type="button"
                  data-action="atlas-update-roof-span"
                  onClick={() => void renderKyotoPosterOrAtlas({ roofSpanMm: 4850 })}
                  className="rounded border border-border bg-muted/60 px-2.5 py-1 text-[11px] hover:bg-hover"
                >
                  Update CAD roof span → 4850 mm
                </button>
                <button
                  type="button"
                  data-action="atlas-update-title-only"
                  onClick={() =>
                    void renderKyotoPosterOrAtlas({
                      overrideTitle: `${title} — Autumn Edition`,
                    })
                  }
                  className="rounded border border-border bg-muted/60 px-2.5 py-1 text-[11px] hover:bg-hover"
                >
                  Edit poster title (0 provider calls)
                </button>
              </div>
              {atlasPreview ? (
                <div
                  data-slot="kyoto-atlas-preview"
                  data-rendered-revision={atlasPreview.renderedRevision}
                  data-fictional-labeled={String(atlasPreview.fictionalCopyLabeled)}
                  data-neural-hero-stale={String(atlasPreview.neuralHeroStale)}
                  data-provider-calls={atlasPreview.providerCallsIssued}
                  className="space-y-2"
                >
                  <p className="font-mono text-[10px]">
                    receiptRev={atlasPreview.renderedRevision} · cad={atlasPreview.cadProjectionLabelMm}{' '}
                    · fictionalLabeled={String(atlasPreview.fictionalCopyLabeled)} · neuralHeroStale=
                    {String(atlasPreview.neuralHeroStale)} · providerCalls=
                    {atlasPreview.providerCallsIssued}
                  </p>
                  <div
                    className="rounded border border-border bg-artifact p-2"
                    dangerouslySetInnerHTML={{ __html: atlasPreview.posterSvg }}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
