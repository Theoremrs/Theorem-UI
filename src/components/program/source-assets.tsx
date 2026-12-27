// SOURCING: installed Button (ui/button), VideoPlayer ratio helper, and native <progress>
// semantics per Modern Web Guidance and DESIGN.md §10. Shared by run outputs, mixed
// artifacts, chat run cards, and program canvas nodes.
import { Button } from '@/components/ui/button'
import { assetUrl } from '@/lib/program/media-api'
import { downloadFilename } from '@/lib/program/media-contracts'
import type { RunProgress, SourceAsset } from '@/lib/program/media-contracts'
import { cn } from '@/lib/utils'

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kib = bytes / 1024
  if (kib < 1024) return `${kib < 10 ? kib.toFixed(1) : Math.round(kib)} KB`
  const mib = kib / 1024
  if (mib < 1024) return `${mib < 10 ? mib.toFixed(1) : Math.round(mib)} MB`
  const gib = mib / 1024
  return `${gib.toFixed(1)} GB`
}

export function videoRatio(
  width?: number,
  height?: number,
): '16:9' | '4:3' | '1:1' | '9:16' | 'auto' {
  if (!width || !height || width <= 0 || height <= 0) return '16:9'
  const ratio = width / height
  if (Math.abs(ratio - 16 / 9) < 0.08) return '16:9'
  if (Math.abs(ratio - 4 / 3) < 0.08) return '4:3'
  if (Math.abs(ratio - 1) < 0.08) return '1:1'
  if (Math.abs(ratio - 9 / 16) < 0.08) return '9:16'
  return 'auto'
}

export function SourcesList({
  sources,
  className,
}: {
  sources: ReadonlyArray<SourceAsset>
  className?: string
}) {
  if (sources.length === 0) return null
  return (
    <section
      aria-label="Sources"
      data-slot="source-assets"
      className={cn('flex flex-col gap-1 text-xs', className)}
    >
      <p className="font-medium text-ink-muted">Sources</p>
      <ul className="flex flex-col gap-1">
        {sources.map((source, index) => {
          const filename = downloadFilename(source.label, source.mediaType)
          return (
            <li
              key={`${source.assetId}:${index}`}
              className="flex items-center justify-between gap-2 rounded border border-separator/70 bg-raised/40 px-2 py-1"
            >
              <span
                className="min-w-0 flex-1 truncate text-ink"
                title={source.label}
              >
                {source.label}
              </span>
              {source.byteLength !== undefined && (
                <span className="shrink-0 text-ink-faint tabular-nums">
                  {formatBytes(source.byteLength)}
                </span>
              )}
              <Button
                size="xs"
                variant="ghost"
                nativeButton={false}
                render={
                  <a href={assetUrl(source.assetId)} download={filename} />
                }
              >
                Download
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function RunProgressBar({
  progress,
  label,
  className,
}: {
  progress: RunProgress
  label?: string
  className?: string
}) {
  const determinate =
    Number.isFinite(progress.total) && progress.total > 0
  const done = determinate
    ? Math.max(0, Math.min(progress.done, progress.total))
    : undefined
  const percent =
    determinate && done !== undefined
      ? Math.round((done / progress.total) * 100)
      : undefined
  const accessibleName = label ?? `${progress.nodeId} progress`
  const valueText =
    progress.note ??
    (determinate && done !== undefined
      ? `${done} of ${progress.total}`
      : 'Working')

  return (
    <div
      data-slot="run-progress"
      className={cn('flex flex-col gap-1 text-xs', className)}
    >
      <div className="flex items-center justify-between gap-2 text-ink-muted">
        <span className="min-w-0 flex-1 truncate text-ink">
          {progress.note ?? `${progress.nodeId}: ${valueText}`}
        </span>
        {percent !== undefined && (
          <span className="shrink-0 tabular-nums">{percent}%</span>
        )}
      </div>
      <progress
        aria-label={accessibleName}
        aria-valuetext={valueText}
        value={done}
        max={determinate ? progress.total : undefined}
        className="block h-1.5 w-full overflow-hidden rounded-full accent-primary motion-reduce:animate-none"
      />
    </div>
  )
}
