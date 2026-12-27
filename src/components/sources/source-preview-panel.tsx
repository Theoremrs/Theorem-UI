// SOURCING: SPEC §1 & §3.1 source preview panel with counts, date coverage, overlaps, mixed-content exclusions, sensitive warnings, and keep-up-to-date switch (off initially)
import { AlertTriangle, Calendar, FileWarning, Layers } from 'lucide-react'
import { Checkbox } from '@/components/coss/checkbox'
import { Switch } from '@/components/coss/switch'
import { formatDay } from '@/components/crm/belief-model'
import { Tag } from '@/components/crm/twenty/tag'
import { Button } from '@/components/ui/button'
import type {
  MixedContentWarning,
  SourcePreviewResponse,
  SourceSample,
} from '@/lib/theorem/memory'
import { describeLocation } from './model'

function PreviewListCard({
  title,
  items,
  tone = 'default',
}: {
  title: string
  items: readonly string[]
  tone?: 'default' | 'warning'
}) {
  if (!items.length) return null
  return (
    <div className="border-t border-separator pt-2">
      <p
        className={
          tone === 'warning'
            ? 'flex items-center gap-1.5 font-medium text-ochre-ink'
            : 'font-medium text-ink'
        }
      >
        {tone === 'warning' && <AlertTriangle aria-hidden className="size-3.5" />}
        {title}
      </p>
      <ul className="mt-1 list-disc ps-4 text-ink-muted">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  )
}

function MixedContentCard({
  warnings,
  excludedItems,
  onToggleExclude,
}: {
  warnings: readonly MixedContentWarning[]
  excludedItems: ReadonlySet<string>
  onToggleExclude: (itemRef: string) => void
}) {
  if (!warnings.length) return null
  return (
    <div className="border-t border-separator pt-2">
      <p className="flex items-center gap-1.5 font-medium text-ink">
        <FileWarning aria-hidden className="size-3.5 text-ink-muted" />
        Personal material mixed in
      </p>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {warnings.map((item) => (
          <li key={item.itemRef} className="flex items-start gap-2">
            <Checkbox
              aria-label={`Leave out ${item.itemRef}`}
              checked={excludedItems.has(item.itemRef)}
              onCheckedChange={() => onToggleExclude(item.itemRef)}
            />
            <span>
              <span className="font-medium text-ink">{item.itemRef}</span>
              {' — '}
              <span className="text-ink-muted">{item.reason}</span>
              <span className="block text-ink-muted">Leave out this item</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PreviewSamplesCard({ samples }: { samples: readonly SourceSample[] }) {
  if (!samples.length) return null
  return (
    <div className="border-t border-separator pt-2">
      <p className="font-medium text-ink">Sample excerpts (not indexed)</p>
      <ul className="mt-1 flex flex-col gap-1">
        {samples.map((sample) => (
          <li key={sample.nativeId} className="text-ink-muted">
            {sample.summary}{' '}
            {sample.redacted && (
              <Tag tone="neutral">Redacted</Tag>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function SourcePreviewPanel({
  preview,
  label,
  excludedItems,
  onToggleExclude,
  keepUpToDate,
  onKeepUpToDateChange,
  onConnect,
  connecting,
  connectDisabled = false,
  connectBlockedReason,
  onCancel,
}: {
  preview: SourcePreviewResponse
  /** The adapter's name as the server lists it. */
  label: string
  excludedItems: ReadonlySet<string>
  onToggleExclude: (itemRef: string) => void
  keepUpToDate: boolean
  onKeepUpToDateChange: (next: boolean) => void
  onConnect: () => void
  connecting: boolean
  connectDisabled?: boolean
  connectBlockedReason?: string
  onCancel: () => void
}) {
  const counts = Object.entries(preview.approxCounts)
  const hasCoverage = Boolean(
    preview.dateCoverage.earliest || preview.dateCoverage.latest,
  )
  return (
    <section
      aria-label="Source preview"
      className="flex flex-col gap-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers aria-hidden className="size-4 text-ink-muted" />
          <h3 className="text-sm font-medium text-ink">
            Preview: {label}
          </h3>
          <Tag variant="outline">
            {describeLocation(preview.processingLocation)}
          </Tag>
        </div>
        <span className="text-ink-muted">
          Kept: {preview.storageLocation}
        </span>
      </div>

      <div className="flex flex-wrap gap-3 text-ink-muted tabular-nums">
        {counts.map(([kind, value]) => (
          <span key={kind}>
            <strong className="font-medium text-ink">{value}</strong> {kind}
          </span>
        ))}
        {hasCoverage && (
          <span className="flex items-center gap-1">
            <Calendar aria-hidden className="size-3.5" />
            {preview.dateCoverage.earliest
              ? formatDay(preview.dateCoverage.earliest)
              : '?'}{' '}
            to{' '}
            {preview.dateCoverage.latest
              ? formatDay(preview.dateCoverage.latest)
              : 'present'}
          </span>
        )}
      </div>

      <PreviewListCard
        title="Overlaps with existing sources"
        items={preview.overlaps}
      />
      <PreviewListCard
        title="Sensitive material warnings"
        items={preview.sensitiveWarnings}
        tone="warning"
      />
      <MixedContentCard
        warnings={preview.mixedContentWarnings}
        excludedItems={excludedItems}
        onToggleExclude={onToggleExclude}
      />
      <PreviewSamplesCard samples={preview.samples} />

      {connectBlockedReason && (
        <p role="alert" className="text-error-ink">
          {connectBlockedReason}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-separator pt-3">
        <label className="flex items-center gap-2 text-xs text-ink">
          <Switch
            checked={keepUpToDate}
            disabled={!preview.capabilities.liveSync}
            onCheckedChange={onKeepUpToDateChange}
          />
          <span>
            Keep up to date
            {!preview.capabilities.liveSync && ' (file import only)'}
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {excludedItems.size > 0 && (
            <span role="status" className="text-ink-muted">
              {excludedItems.size === 1
                ? '1 item will be skipped'
                : `${excludedItems.size} items will be skipped`}
            </span>
          )}
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={connecting || connectDisabled}
            onClick={onConnect}
          >
            {connecting ? 'Connecting…' : 'Connect source'}
          </Button>
        </div>
      </div>
    </section>
  )
}
