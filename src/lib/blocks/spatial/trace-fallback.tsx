// SOURCING: lucide-react icons, coss Badge, and semantic theme tokens only.
// Spec §8 #5 fallback surface when WebGL2 and WebGPU are unavailable (e.g., Platinum
// Servo http(s):// tabs): discloses the exact unsupported host capabilities and renders
// a scoped trace table, calibrated stills, residual summary, and keyboard-accessible
// source-span selection wired into the loop-guarded SpatialSelectionBus.
import { AlertTriangle, Camera, RotateCcw, Table as TableIcon } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Button } from '@/components/ui/button'
import type { DepthResidualSummary } from '@/lib/patch/spatial-discovery'
import type { SpatialHostCapabilities } from './host-probe'
import type { TraceFrame } from './trace'

export type EntityMapEntry = {
  entity_path: string
  part_id: string
  subject_id?: string
  instance_id?: string
  expr_id?: string
  source_span?: string
  graph_port?: string
  display_name?: string
}

export type CalibratedStill = {
  id: string
  label: string
  url: string
  cameraLabel?: string
  baselineMm?: number
}

export type FallbackSelectionPayload = {
  cycle: number
  entityPath?: string
  resolved?: EntityMapEntry
}

export type SpatialTraceFallbackProps = {
  capabilities: SpatialHostCapabilities
  frames: ReadonlyArray<TraceFrame>
  selectedCycle?: number
  entityMap?: ReadonlyArray<EntityMapEntry>
  stills?: ReadonlyArray<CalibratedStill>
  residual?: DepthResidualSummary
  /** Optional concise error label when local WASM or segment loading failed. */
  errorMessage?: string
  /** Optional retry action (re-runs manifest/segment/viewer load without hanging). */
  onRetry?: () => void | Promise<void>
  onSelect?: (payload: FallbackSelectionPayload) => void
}

const FALLBACK_HOST_NOTE =
  'No WebGL2 or WebGPU on this host; showing trace table and stills.'

function summarizeValues(frame: TraceFrame): string {
  const parts: Array<string> = []
  for (const [partName, ports] of Object.entries(frame.values)) {
    const entries = Object.entries(ports)
      .slice(0, 3)
      .map(([k, v]) => `${k}=${String(v)}`)
    if (entries.length > 0) parts.push(`${partName}(${entries.join(', ')})`)
  }
  return parts.join(' · ') || '—'
}

function matchEntityForFrame(
  frame: TraceFrame,
  entityMap: ReadonlyArray<EntityMapEntry> | undefined,
): EntityMapEntry | undefined {
  if (!entityMap?.length) return undefined
  const partNames = Object.keys(frame.values)
  for (const entry of entityMap) {
    if (
      partNames.includes(entry.part_id) ||
      (entry.expr_id && frame.cause.includes(entry.expr_id))
    ) {
      return entry
    }
  }
  return entityMap[0]
}

/** React Spec §8 #5 fallback for hosts without WebGL2/WebGPU. */
export function SpatialTraceFallback({
  capabilities,
  frames,
  selectedCycle,
  entityMap,
  stills,
  residual,
  errorMessage,
  onRetry,
  onSelect,
}: SpatialTraceFallbackProps) {
  const [retrying, setRetrying] = useState(false)

  const handleRetry = () => {
    if (!onRetry || retrying) return
    setRetrying(true)
    void Promise.resolve(onRetry()).finally(() => setRetrying(false))
  }

  return (
    <section
      data-slot="spatial-trace-fallback"
      aria-label="Spatial trace fallback viewer"
      className="flex flex-col gap-3 rounded-lg border border-separator bg-raised p-3 text-xs text-ink"
    >
      {/* Explicit unsupported host capability disclosure */}
      <div
        role="status"
        data-slot="host-capability-disclosure"
        className="flex items-start gap-2 rounded-md border border-separator bg-sheet p-2.5"
      >
        <AlertTriangle
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-warning-foreground"
        />
        <div className="flex flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-semibold text-ink">
              Rerun viewer unavailable
            </span>
            <Badge size="sm" variant="warning" className="text-xs">
              Unsupported:{' '}
              {capabilities.unsupportedCapabilities.join(', ') || 'none'}
            </Badge>
          </div>
          <p className="text-xs leading-snug text-ink-muted">
            {errorMessage ?? FALLBACK_HOST_NOTE}
          </p>
          {onRetry && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-slot="fallback-retry-button"
              disabled={retrying}
              className="mt-1 min-h-9 self-start gap-1.5 px-2.5 text-xs"
              onClick={handleRetry}
            >
              <RotateCcw aria-hidden="true" className="size-3" />
              {retrying ? 'Retrying…' : 'Retry replay'}
            </Button>
          )}
        </div>
      </div>

      {/* Residual summary */}
      {residual && (
        <div
          data-slot="fallback-residual-summary"
          data-status={residual.status}
          className="flex flex-col gap-1 rounded-md border border-separator bg-sheet p-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-medium text-ink">Depth residual</span>
            <Badge
              size="sm"
              variant={
                residual.status === 'consistent'
                  ? 'success'
                  : residual.status === 'drift'
                    ? 'error'
                    : 'warning'
              }
              className="text-xs"
            >
              {residual.status}
            </Badge>
          </div>
          <p className="font-mono text-xs text-ink-muted tabular-nums">
            Valid coverage {(residual.coverageFraction * 100).toFixed(1)}% (
            {residual.validPixels}/{residual.totalPixels} px) · p95{' '}
            {residual.p95AbsErrorMm.toFixed(2)} mm
          </p>
        </div>
      )}

      {/* Calibrated stills */}
      {stills && stills.length > 0 && (
        <div
          data-slot="fallback-calibrated-stills"
          className="flex flex-col gap-1.5"
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
            <Camera aria-hidden="true" className="size-3.5 text-ink-muted" />
            Calibrated stills ({stills.length})
          </span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {stills.map((still) => (
              <figure
                key={still.id}
                className="m-0 flex flex-col gap-1 overflow-hidden rounded-md border border-separator bg-sheet p-1.5"
              >
                <img
                  src={still.url}
                  alt={still.label}
                  className="aspect-video w-full rounded-sm object-cover"
                />
                <figcaption className="truncate text-xs text-ink-muted tabular-nums">
                  {still.label}
                  {typeof still.baselineMm === 'number'
                    ? ` · +${still.baselineMm} mm`
                    : ''}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      )}

      {/* Scoped trace table with source-span selection */}
      <div
        role="region"
        tabIndex={0}
        aria-label="Scoped trace table"
        className="overflow-x-auto rounded-md border border-separator bg-sheet"
      >
        <div className="flex items-center gap-1.5 border-b border-separator px-2.5 py-1.5 text-xs font-medium text-ink">
          <TableIcon aria-hidden="true" className="size-3.5 text-ink-muted" />
          Scoped trace ({frames.length} entries)
        </div>
        <table className="w-full border-collapse text-xs tabular-nums">
          <caption className="sr-only">
            Scoped spatial trace entries with mapped part, expression, source span, and graph port
          </caption>
          <thead>
            <tr className="border-b border-separator text-ink-muted">
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                Cycle
              </th>
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                Cause
              </th>
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                Values
              </th>
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                Source / Part
              </th>
            </tr>
          </thead>
          <tbody>
            {frames.map((frame) => {
              const matched = matchEntityForFrame(frame, entityMap)
              const active = selectedCycle === frame.cycle
              return (
                <tr
                  key={frame.cycle}
                  data-selected={active || undefined}
                  className="border-b border-separator last:border-b-0 data-[selected]:bg-raised"
                >
                  <th scope="row" className="px-2 py-1.5 text-left font-mono">
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onSelect?.({
                          cycle: frame.cycle,
                          entityPath: matched?.entity_path,
                          resolved: matched,
                        })
                      }
                      className="min-h-9 rounded-sm px-2 text-left font-mono text-ink hover:bg-raised focus-visible:outline-2 focus-visible:outline-focus"
                    >
                      #{frame.cycle}
                    </button>
                  </th>
                  <td className="px-2 py-1.5 text-ink">{frame.cause}</td>
                  <td className="px-2 py-1.5 font-mono text-ink-muted">
                    {summarizeValues(frame)}
                  </td>
                  <td className="px-2 py-1.5 font-mono text-ink-muted">
                    {matched
                      ? [
                          matched.part_id,
                          matched.source_span,
                          matched.graph_port,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/**
 * Imperative DOM renderer for `mountTimeline` so non-React `@theorem/spatial` callers
 * get the exact same Spec §8 #5 fallback without crashes when WebGL2/WebGPU are absent.
 */
export function mountTraceFallback(
  host: HTMLElement,
  args: SpatialTraceFallbackProps,
): { update: (next: SpatialTraceFallbackProps) => void; dispose: () => void } {
  const root = document.createElement('section')
  root.className = 'theorem-timeline-fallback'
  root.setAttribute('data-slot', 'spatial-trace-fallback')
  root.setAttribute('aria-label', 'Spatial trace fallback viewer')
  root.style.cssText =
    'display:flex;flex-direction:column;gap:0.625rem;padding:0.75rem;height:100%;overflow:auto;font:0.75rem/1.45 system-ui,sans-serif;color:inherit;box-sizing:border-box'

  const renderState = (state: SpatialTraceFallbackProps) => {
    root.replaceChildren()

    const banner = document.createElement('div')
    banner.setAttribute('role', 'status')
    banner.setAttribute('data-slot', 'host-capability-disclosure')
    banner.style.cssText =
      'padding:0.5rem 0.625rem;border:1px solid currentColor;border-radius:0.375rem;opacity:0.92'
    const title = document.createElement('strong')
    title.textContent = `Rerun viewer unavailable (unsupported: ${state.capabilities.unsupportedCapabilities.join(', ') || 'none'})`
    const detail = document.createElement('p')
    detail.style.cssText = 'margin:0.25rem 0 0;opacity:0.85'
    detail.textContent = state.errorMessage ?? FALLBACK_HOST_NOTE
    banner.append(title, detail)
    if (state.onRetry) {
      let busy = false
      const retryBtn = document.createElement('button')
      retryBtn.type = 'button'
      retryBtn.setAttribute('data-slot', 'fallback-retry-button')
      retryBtn.textContent = 'Retry replay'
      retryBtn.style.cssText =
        'margin-top:0.375rem;min-height:2.25rem;padding:0.25rem 0.625rem;cursor:pointer'
      retryBtn.addEventListener('click', () => {
        if (busy || !state.onRetry) return
        busy = true
        retryBtn.disabled = true
        retryBtn.textContent = 'Retrying…'
        void Promise.resolve(state.onRetry()).finally(() => {
          busy = false
          retryBtn.disabled = false
          retryBtn.textContent = 'Retry replay'
        })
      })
      banner.append(retryBtn)
    }
    root.append(banner)

    if (state.residual) {
      const resBox = document.createElement('div')
      resBox.setAttribute('data-slot', 'fallback-residual-summary')
      resBox.setAttribute('data-status', state.residual.status)
      resBox.style.cssText =
        'padding:0.375rem 0.625rem;border:1px solid currentColor;border-radius:0.375rem'
      resBox.textContent = `Depth residual: ${state.residual.status} · valid coverage ${(state.residual.coverageFraction * 100).toFixed(1)}% · p95 ${state.residual.p95AbsErrorMm.toFixed(2)} mm`
      root.append(resBox)
    }

    if (state.stills?.length) {
      const stillsRow = document.createElement('div')
      stillsRow.setAttribute('data-slot', 'fallback-calibrated-stills')
      stillsRow.style.cssText = 'display:flex;gap:0.5rem;flex-wrap:wrap'
      for (const still of state.stills) {
        const fig = document.createElement('figure')
        fig.style.cssText = 'margin:0;max-width:10rem'
        const img = document.createElement('img')
        img.src = still.url
        img.alt = still.label
        img.style.cssText = 'display:block;width:100%;border-radius:0.25rem'
        const cap = document.createElement('figcaption')
        cap.style.cssText = 'font-size:0.75rem;margin-top:0.125rem'
        cap.textContent = still.label
        fig.append(img, cap)
        stillsRow.append(fig)
      }
      root.append(stillsRow)
    }

    const table = document.createElement('table')
    table.style.cssText =
      'width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums'
    const caption = document.createElement('caption')
    caption.textContent = 'Scoped trace entries and source-span selection'
    caption.style.cssText = 'text-align:left;font-weight:600;margin-bottom:0.25rem'
    table.append(caption)

    const thead = document.createElement('thead')
    const headRow = document.createElement('tr')
    for (const col of ['Cycle', 'Cause', 'Values', 'Source / Part']) {
      const th = document.createElement('th')
      th.setAttribute('scope', 'col')
      th.style.cssText =
        'text-align:left;padding:0.25rem 0.375rem;border-bottom:1px solid currentColor'
      th.textContent = col
      headRow.append(th)
    }
    thead.append(headRow)
    table.append(thead)

    const tbody = document.createElement('tbody')
    for (const frame of state.frames) {
      const matched = matchEntityForFrame(frame, state.entityMap)
      const tr = document.createElement('tr')
      if (state.selectedCycle === frame.cycle) {
        tr.setAttribute('data-selected', 'true')
      }

      const cycleCell = document.createElement('th')
      cycleCell.setAttribute('scope', 'row')
      cycleCell.style.cssText = 'text-align:left;padding:0.25rem 0.375rem'
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = `#${frame.cycle}`
      btn.setAttribute('aria-pressed', String(state.selectedCycle === frame.cycle))
      btn.style.cssText = 'min-height:2.25rem;padding:0.125rem 0.5rem;cursor:pointer'
      btn.addEventListener('click', () => {
        state.onSelect?.({
          cycle: frame.cycle,
          entityPath: matched?.entity_path,
          resolved: matched,
        })
      })
      cycleCell.append(btn)

      const causeCell = document.createElement('td')
      causeCell.style.cssText = 'padding:0.25rem 0.375rem'
      causeCell.textContent = frame.cause

      const valuesCell = document.createElement('td')
      valuesCell.style.cssText = 'padding:0.25rem 0.375rem;font-family:monospace'
      valuesCell.textContent = summarizeValues(frame)

      const sourceCell = document.createElement('td')
      sourceCell.style.cssText = 'padding:0.25rem 0.375rem;font-family:monospace'
      sourceCell.textContent = matched
        ? [matched.part_id, matched.source_span, matched.graph_port]
            .filter(Boolean)
            .join(' · ')
        : '—'

      tr.append(cycleCell, causeCell, valuesCell, sourceCell)
      tbody.append(tr)
    }
    table.append(tbody)
    root.append(table)
  }

  host.replaceChildren(root)
  renderState(args)

  return {
    update: renderState,
    dispose: () => root.remove(),
  }
}
