// SOURCING: @nteract/sift@0.8.0 (BSD-3-Clause) over Theorem's workspace binary
// file reader (`useFileBytes`). The canvas card renders metadata only so canvas
// views never decode Parquet or load WASM.
import { useMemo } from 'react'
import { useFileBytes } from '@/lib/handlers/file-sync'
import type { FileCardProps, FileViewProps } from '@/lib/handlers/types'
import { SIFT_LIMITS } from '@/lib/sift/limits'
import { cn } from '@/lib/utils'
import { FileMessage } from '../file-status'
import { SiftExplorer } from './sift-explorer'

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`
}

export function ParquetPanel(file: FileViewProps) {
  const bytes = useFileBytes(file)
  const payload = bytes.data?.bytes
  const input = useMemo(
    () => (payload ? { kind: 'parquet' as const, bytes: payload } : null),
    [payload],
  )
  if (bytes.isPending) return <FileMessage>Loading…</FileMessage>
  if (bytes.isError) {
    return (
      <FileMessage>
        {bytes.error instanceof Error
          ? bytes.error.message
          : 'Could not read Parquet file.'}
      </FileMessage>
    )
  }
  if (!payload || !input || payload.byteLength === 0) {
    return <FileMessage>This Parquet file is empty.</FileMessage>
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center justify-between gap-3 border-b border-separator px-3 text-xs text-ink-faint">
        <span>Parquet · {formatBytes(payload.byteLength)}</span>
        <span>
          Limit: {SIFT_LIMITS.maxRows.toLocaleString()} rows ·{' '}
          {SIFT_LIMITS.maxColumns} columns
        </span>
      </div>
      <div className="min-h-0 flex-1">
        <SiftExplorer
          input={input}
          limits={SIFT_LIMITS}
          className="h-full rounded-none border-0"
        />
      </div>
    </div>
  )
}

/** Lightweight metadata preview on canvas cards (zero WASM load). */
export function ParquetCard({ entry, path, zoom }: FileCardProps) {
  const name = path.split('/').pop() ?? path
  return (
    <div
      className={cn(
        'flex h-full flex-col justify-between bg-raised p-3 text-xs text-ink',
        zoom < 0.4 && 'text-[10px]',
      )}
    >
      <span className="font-mono text-[10px] uppercase tracking-wide text-ink-faint">
        Parquet
      </span>
      <span className="truncate font-medium">{name}</span>
      <span className="tabular-nums text-ink-muted">
        {formatBytes(entry.size)}
      </span>
    </div>
  )
}
