// SOURCING: @nteract/sift@0.8.0 and @nteract/sift-csv@0.4.0 (BSD-3-Clause,
// upstream https://github.com/nteract/nteract). Loaded lazily so small tables
// and non-explorer routes never pull the ~12.5 MiB WASM assets.
import { Component, useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  SiftTable,
  loadTableFile,
  setWasmUrl as setSiftWasmUrl,
} from '@nteract/sift'
import type { SiftSource, TableEngineState } from '@nteract/sift'
import '@nteract/sift/style.css'
import siftWasmUrl from '@nteract/sift/sift.wasm?url'
import {
  csvToArrowIpc,
  setWasmUrl as setCsvWasmUrl,
} from '@nteract/sift-csv'
import csvWasmUrl from '@nteract/sift-csv/wasm?url'
import {
  SIFT_LIMITS,
  structuredTableToCsv,
} from '@/lib/sift/limits'
import type {
  SiftLimits,
  StructuredTableCell,
  StructuredTableColumn,
} from '@/lib/sift/limits'
import { summarizeSiftState } from '@/lib/sift/state'
import type { SiftStateSummary } from '@/lib/sift/state'
import { cn } from '@/lib/utils'

export type SiftExplorerInput =
  | { kind: 'csv'; text: string; delimiter: ',' | '\t' }
  | { kind: 'parquet'; bytes: Uint8Array }
  | {
      kind: 'structured'
      columns: ReadonlyArray<StructuredTableColumn>
      rows: ReadonlyArray<ReadonlyArray<StructuredTableCell>>
    }

export type SiftExplorerProps = {
  input: SiftExplorerInput
  limits?: SiftLimits
  height?: number | string
  className?: string
  onStateSummary?: (summary: SiftStateSummary) => void
  onFallback?: () => void
  fallbackLabel?: string
}

let wasmConfigured = false

function resolveWasmUrl(raw: string): string {
  if (!raw) return raw
  const isNodeLike =
    typeof process !== 'undefined' && Boolean(process.versions.node)
  const hasOrigin =
    typeof window !== 'undefined' && window.location.origin !== 'null'
  if (isNodeLike && !hasOrigin && raw.startsWith('/')) {
    return `file://${raw}`
  }
  return raw
}

function ensureSiftWasmConfigured(): void {
  if (wasmConfigured) return
  wasmConfigured = true
  if (siftWasmUrl) setSiftWasmUrl(resolveWasmUrl(siftWasmUrl))
  if (csvWasmUrl) setCsvWasmUrl(resolveWasmUrl(csvWasmUrl))
}

class SiftErrorBoundary extends Component<
  {
    children: ReactNode
    onFallback?: () => void
    fallbackLabel?: string
  },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  override render() {
    if (!this.state.error) return this.props.children
    return (
      <SiftErrorNotice
        message={this.state.error.message || 'Data explorer failed to render.'}
        onFallback={this.props.onFallback}
        fallbackLabel={this.props.fallbackLabel}
      />
    )
  }
}

function SiftErrorNotice({
  message,
  onFallback,
  fallbackLabel = 'Return to table',
}: {
  message: string
  onFallback?: () => void
  fallbackLabel?: string
}) {
  return (
    <div
      data-slot="sift-explorer-error"
      role="alert"
      className="flex flex-col items-start gap-2 rounded-md border border-separator bg-raised p-4 text-sm text-ink"
    >
      <p className="font-medium text-error-ink">Unable to open data explorer</p>
      <p className="text-xs text-ink-muted">{message}</p>
      {onFallback && (
        <button
          type="button"
          onClick={onFallback}
          className="rounded-sm border border-separator bg-neutral px-2.5 py-1 text-xs font-medium text-ink hover:bg-hover"
        >
          {fallbackLabel}
        </button>
      )}
    </div>
  )
}

export function SiftExplorer({
  input,
  limits = SIFT_LIMITS,
  height = '100%',
  className,
  onStateSummary,
  onFallback,
  fallbackLabel,
}: SiftExplorerProps) {
  ensureSiftWasmConfigured()

  const [loadError, setLoadError] = useState<string | null>(null)
  const [summary, setSummary] = useState<SiftStateSummary | null>(null)

  const preflightError = useMemo(() => {
    if (input.kind === 'csv') {
      const byteLength = new TextEncoder().encode(input.text).byteLength
      if (byteLength > limits.maxBytes) {
        return `Dataset exceeds the ${limits.maxBytes.toLocaleString()} bytes exploration limit (${byteLength.toLocaleString()} bytes).`
      }
      return null
    }
    if (input.kind === 'parquet') {
      if (input.bytes.byteLength > limits.maxBytes) {
        return `Parquet file exceeds the ${limits.maxBytes.toLocaleString()} bytes exploration limit (${input.bytes.byteLength.toLocaleString()} bytes).`
      }
      return null
    }
    const encoded = structuredTableToCsv(input.columns, input.rows, limits)
    return encoded.ok ? null : encoded.reason
  }, [input, limits])

  const load = useCallback(async () => {
    setLoadError(null)
    if (input.kind === 'parquet') {
      return loadTableFile(input.bytes, {
        format: 'parquet',
        maxBytes: limits.maxBytes,
        maxRows: limits.maxRows,
        maxColumns: limits.maxColumns,
        maxDecodedBytes: limits.maxDecodedBytes,
      })
    }

    let csvText: string
    let delimiter: ',' | '\t' = ','
    if (input.kind === 'csv') {
      csvText = input.text
      delimiter = input.delimiter
    } else {
      const encoded = structuredTableToCsv(input.columns, input.rows, limits)
      if (!encoded.ok) {
        throw new Error(encoded.reason)
      }
      csvText = encoded.csv
    }

    const ipc = await csvToArrowIpc(csvText, {
      delimiter,
      hasHeader: true,
      maxBytes: limits.maxBytes,
      maxRows: limits.maxRows,
      maxColumns: limits.maxColumns,
      maxOutputBytes: limits.maxOutputBytes,
    })
    return loadTableFile(ipc, {
      format: 'arrow-ipc',
      maxBytes: limits.maxOutputBytes,
      maxRows: limits.maxRows,
      maxColumns: limits.maxColumns,
      maxDecodedBytes: limits.maxDecodedBytes,
    })
  }, [input, limits])

  const source = useMemo<SiftSource>(
    () => ({ kind: 'loader', load }),
    [load],
  )

  const handleChange = useCallback(
    (engineState: TableEngineState) => {
      const next = summarizeSiftState(engineState)
      setSummary(next)
      onStateSummary?.(next)
    },
    [onStateSummary],
  )

  const handleLoadError = useCallback((error: Error) => {
    setLoadError(error.message || 'Dataset could not be decoded.')
  }, [])

  if (preflightError) {
    return (
      <SiftErrorNotice
        message={preflightError}
        onFallback={onFallback}
        fallbackLabel={fallbackLabel}
      />
    )
  }

  return (
    <SiftErrorBoundary onFallback={onFallback} fallbackLabel={fallbackLabel}>
      <div
        data-slot="sift-explorer"
        data-active-filters={summary?.activeFilterCount ?? 0}
        style={{
          height: typeof height === 'number' ? `${height}px` : height,
        }}
        className={cn(
          'flex min-h-0 flex-col overflow-hidden rounded-md border border-separator bg-raised',
          className,
        )}
      >
        {(summary?.filterSummary || summary?.sortSummary) && (
          <div
            data-slot="sift-explorer-status"
            className="flex shrink-0 flex-wrap items-center gap-2 border-b border-separator bg-neutral px-3 py-1.5 text-xs text-ink-muted"
          >
            <span className="tabular-nums text-ink">
              {summary.filteredCount.toLocaleString()} of{' '}
              {summary.totalCount.toLocaleString()} rows
            </span>
            {summary.filterSummary && (
              <span
                data-slot="sift-filter-summary"
                className="min-w-0 truncate text-ink-muted"
                title={summary.filterSummary}
              >
                {summary.filterSummary}
              </span>
            )}
            {summary.sortSummary && (
              <span
                data-slot="sift-sort-summary"
                className="ml-auto shrink-0 font-mono text-[11px] text-ink-faint"
              >
                {summary.sortSummary}
              </span>
            )}
          </div>
        )}
        {loadError ? (
          <SiftErrorNotice
            message={loadError}
            onFallback={onFallback}
            fallbackLabel={fallbackLabel}
          />
        ) : (
          <div className="min-h-0 flex-1">
            <SiftTable
              source={source}
              onChange={handleChange}
              onLoadError={handleLoadError}
              style={{ height: '100%', width: '100%' }}
            />
          </div>
        )}
      </div>
    </SiftErrorBoundary>
  )
}
