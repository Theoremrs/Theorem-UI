// SOURCING: SPEC §1 & §3.1 source preview panel with counts, date coverage, overlaps, mixed-content exclusions, sensitive warnings, and keep-up-to-date switch (off initially)
import { AlertTriangle, Calendar, FileWarning, Layers } from 'lucide-react'
import { Checkbox } from '@/components/coss/checkbox'
import { Switch } from '@/components/coss/switch'
import { formatDay } from '@/components/crm/belief-model'
import { Tag } from '@/components/crm/twenty/tag'
import { Button } from '@/components/ui/button'
import type {
  SourcePreviewResponse,
} from '@/lib/theorem/memory'
import { describeLocation } from './model'

/** How far the look for work that is not coding got; it claims no more. */
function CheckedLine({ preview }: { preview: SourcePreviewResponse }) {
  const checked = preview.mixedContentCheck
  if (!checked) return null
  const words = !checked.looked
    ? 'Not checked for work that is not coding.'
    : checked.notJudged > 0
      ? `${checked.notJudged} ${checked.notJudged === 1 ? 'item was' : 'items were'} not checked for work that is not coding.`
      : preview.mixedContentWarnings.length === 0 &&
          preview.reading?.done !== false
        ? 'Nothing outside coding work was found.'
        : undefined
  return (
    <>
      {checked.couldNotCheck && <p className="text-ink-muted">{checked.couldNotCheck}</p>}
      {words && <p className="text-ink-muted">{words}</p>}
    </>
  )
}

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
        {tone === 'warning' && (
          <AlertTriangle aria-hidden className="size-3.5" />
        )}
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

/** One session or item that can be left out of what is read. */
function LeaveOutRow({
  itemRef,
  name,
  detail,
  redacted,
  excluded,
  onToggle,
}: {
  itemRef: string
  name: string
  detail?: string
  redacted?: boolean
  excluded: boolean
  onToggle: (itemRef: string) => void
}) {
  return (
    <li className="flex items-start gap-2">
      <Checkbox
        aria-label={`Leave out ${name}`}
        checked={excluded}
        onCheckedChange={() => onToggle(itemRef)}
      />
      <span className="min-w-0 wrap-anywhere">
        <span className="text-ink">{name}</span>{' '}
        {redacted && <Tag tone="neutral">Redacted</Tag>}
        {detail && <span className="block text-ink-muted">{detail}</span>}
      </span>
    </li>
  )
}

/**
 * What was found, each with a way to leave it out: those marked as not coding
 * work first, then the rest that the server listed.
 */
function ItemsCard({
  preview,
  excludedItems,
  onToggleExclude,
}: {
  preview: SourcePreviewResponse
  excludedItems: ReadonlySet<string>
  onToggleExclude: (itemRef: string) => void
}) {
  const { mixedContentWarnings: warnings, samples } = preview
  const marked = new Set(warnings.map((item) => item.itemRef))
  const others = samples.filter((sample) => sample.nativeId && !marked.has(sample.nativeId))
  if (!warnings.length && !others.length) return null
  const names = new Map(samples.map((sample) => [sample.nativeId, sample.summary]))
  const listed = others.length + warnings.length
  const total = preview.approxCounts.sessions ?? preview.approxCounts.conversations ?? listed
  const unlisted = total - listed
  const noun = preview.approxCounts.sessions === undefined ? 'conversation' : 'session'
  const row = (itemRef: string) => ({
    itemRef,
    name: names.get(itemRef) || itemRef,
    redacted: samples.some((sample) => sample.nativeId === itemRef && sample.redacted),
    excluded: excludedItems.has(itemRef),
    onToggle: onToggleExclude,
  })
  return (
    <div className="border-t border-separator pt-2">
      {warnings.length > 0 && (
        <p className="flex items-center gap-1.5 font-medium text-ink">
          <FileWarning aria-hidden className="size-3.5 text-ink-muted" />
          Personal material mixed in
        </p>
      )}
      {warnings.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {warnings.map((item) => (
            <LeaveOutRow key={item.itemRef} {...row(item.itemRef)} detail={item.reason} />
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <>
          <p className="mt-2 font-medium text-ink">
            Leave out any of these (excerpts are not indexed)
          </p>
          <ul className="mt-1.5 flex max-h-56 flex-col gap-1.5 overflow-y-auto">
            {others.map((sample) => (
              <LeaveOutRow key={sample.nativeId} {...row(sample.nativeId)} />
            ))}
          </ul>
        </>
      )}
      {unlisted > 0 && (
        <p className="mt-1.5 text-ink-muted">
          {unlisted === 1 ? `1 ${noun} is` : `${unlisted} ${noun}s are`} not listed
          here. To keep one out, narrow what is read, or cancel.
        </p>
      )}
    </div>
  )
}

/** How much there is of each kind, and the days it spans. */
function PreviewFigures({ preview }: { preview: SourcePreviewResponse }) {
  const { earliest, latest } = preview.dateCoverage
  return (
    <div className="flex flex-wrap gap-3 text-ink-muted tabular-nums">
      {Object.entries(preview.approxCounts).map(([kind, value]) => (
        <span key={kind}>
          <strong className="font-medium text-ink">{value}</strong>{' '}
          {value === 1 ? kind.replace(/s$/, '') : kind}
        </span>
      ))}
      {Boolean(earliest || latest) && (
        <span className="flex items-center gap-1">
          <Calendar aria-hidden className="size-3.5" />
          {earliest ? formatDay(earliest) : '?'} to{' '}
          {latest ? formatDay(latest) : 'present'}
        </span>
      )}
    </div>
  )
}

function Skipped({ count }: { count: number }) {
  if (!count) return null
  return (
    <span role="status" className="text-ink-muted">
      {count === 1
        ? '1 item will be skipped'
        : `${count} items will be skipped`}
    </span>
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
  unchecked = false,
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
  /** Part of it was never read; connecting accepts that. */
  unchecked?: boolean
  connectBlockedReason?: string
  onCancel: () => void
}) {
  return (
    <section
      aria-label="Source preview"
      className="flex flex-col gap-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers aria-hidden className="size-4 text-ink-muted" />
          <h3 className="text-sm font-medium text-ink">Preview: {label}</h3>
          <Tag variant="outline">
            {describeLocation(preview.processingLocation)}
          </Tag>
        </div>
        <span className="text-ink-muted">Kept: {describeLocation(preview.storageLocation)}</span>
      </div>

      <PreviewFigures preview={preview} />
      {preview.reading?.done === false && (
        <p role="status" className="text-ink-muted">
          {preview.reading.stopped
            ? `Reading stopped after ${preview.reading.filesRead} of ${preview.reading.filesTotal} files. What is shown is only part of it.`
            : `Still reading: ${preview.reading.filesRead} of ${preview.reading.filesTotal} files. What is shown is only part of it, and connecting waits until it is done.`}
        </p>
      )}

      <PreviewListCard
        title="Overlaps with existing sources"
        items={preview.overlaps}
      />
      <CheckedLine preview={preview} />

      <PreviewListCard
        title="Sensitive material warnings"
        items={preview.sensitiveWarnings}
        tone="warning"
      />
      <ItemsCard
        preview={preview}
        excludedItems={excludedItems}
        onToggleExclude={onToggleExclude}
      />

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
          <Skipped count={excludedItems.size} />
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={connecting || connectDisabled}
            onClick={onConnect}
          >
            {connecting
              ? 'Connecting…'
              : unchecked
                ? 'Connect without checking the rest'
                : 'Connect source'}
          </Button>
        </div>
      </div>
    </section>
  )
}
