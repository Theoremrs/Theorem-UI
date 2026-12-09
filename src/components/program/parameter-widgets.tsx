// SOURCING: coss ui Select, NumberField, Switch and Input, the project's vendored Base UI
// kit. Rows generate from the parameters the node's contract declares; one component
// covers every block, per the spec's one-renderer law.
import { useId, useMemo, useState } from 'react'
import { Input } from '@/components/coss/input'
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from '@/components/coss/number-field'
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from '@/components/coss/select'
import { Switch } from '@/components/coss/switch'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import type { ProgramNode } from '@/lib/program/contracts'
import { declaredParameters, isLongParameter } from '@/lib/program/parameters'
import type { Parameter } from '@/lib/program/parameters'
import { useProgramDoc } from '@/lib/program/store'
import { createTrackerClient } from '@/lib/tracker/api'
import { describeError } from '@/lib/theorem/client'

function TextControl({
  label,
  value,
  onCommit,
}: {
  label: string
  value: string
  onCommit: (next: string) => void
}) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    setText(value)
  }
  return (
    <Input
      aria-label={label}
      size="sm"
      className="font-sans text-xs sm:text-xs"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        if (text !== value) onCommit(text)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export function ComboControl({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string | undefined
  options: Array<string>
  onChange: (next: string) => void
}) {
  return (
    <Select
      value={value ?? null}
      onValueChange={(next) => {
        if (typeof next === 'string') onChange(next)
      }}
    >
      <SelectTrigger
        aria-label={label}
        size="sm"
        className="min-w-0 font-sans text-xs sm:text-xs"
      >
        <SelectValue placeholder="Choose" />
      </SelectTrigger>
      <SelectPopup>
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  )
}

function NumberControl({
  label,
  value,
  min,
  max,
  step,
  onCommit,
}: {
  label: string
  value: number | null
  min?: number
  max?: number
  step?: number
  onCommit: (next: number | null) => void
}) {
  return (
    <NumberField
      size="sm"
      value={value}
      min={min}
      max={max}
      step={step}
      onValueCommitted={onCommit}
    >
      <NumberFieldGroup className="font-sans text-xs sm:text-xs">
        <NumberFieldDecrement aria-label={`Lower ${label}`} />
        <NumberFieldInput aria-label={label} className="font-sans text-xs tabular-nums sm:text-xs" />
        <NumberFieldIncrement aria-label={`Raise ${label}`} />
      </NumberFieldGroup>
    </NumberField>
  )
}

/**
 * Multi-photo durable upload & reference strip for spatial conditioning nodes.
 * Uploads files directly to Theorem's native `POST /api/media/v1/assets/upload`
 * route and stores only lightweight content-addressed `assetId`s on the node.
 */
export function MediaAssetsControl({
  label,
  assetIds,
  onChange,
  compact = true,
}: {
  label: string
  assetIds: Array<string>
  onChange: (next: Array<string>) => void
  compact?: boolean
}) {
  const inputId = useId()
  const client = useMemo(() => createTrackerClient(), [])
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [errorText, setErrorText] = useState<string | null>(null)
  const [manualAssetId, setManualAssetId] = useState('')

  async function uploadFiles(files: FileList | File[]) {
    const list = Array.from(files).filter(
      (file) => file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name),
    )
    if (list.length === 0) {
      setErrorText('Choose one or more image files (PNG, JPEG, or WebP).')
      return
    }
    setUploading(true)
    setErrorText(null)
    try {
      const next = [...assetIds]
      let added = 0
      for (const file of list) {
        const uploaded = await client.uploadMediaAsset(file, {
          filename: file.name,
        })
        if (!next.includes(uploaded.asset.assetId)) {
          next.push(uploaded.asset.assetId)
          added += 1
        }
      }
      onChange(next)
      setStatusText(`Added ${added} photo${added === 1 ? '' : 's'} (${next.length} total).`)
    } catch (err) {
      setErrorText(describeError(err))
    } finally {
      setUploading(false)
    }
  }

  function addManualId() {
    const trimmed = manualAssetId.trim()
    if (!trimmed) return
    if (!assetIds.includes(trimmed)) {
      onChange([...assetIds, trimmed])
      setStatusText(`Attached ${trimmed}.`)
    }
    setManualAssetId('')
    setErrorText(null)
  }

  return (
    <div
      data-slot="media-assets-control"
      className="nodrag nowheel flex flex-col gap-1.5"
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        if (event.dataTransfer.files.length > 0) {
          void uploadFiles(event.dataTransfer.files)
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-sans text-xs font-medium text-ink-muted" title={label}>
          {label}
        </span>
        <span className="shrink-0 font-sans text-[11px] text-ink-faint tabular-nums">
          {assetIds.length} photo{assetIds.length === 1 ? '' : 's'}
        </span>
      </div>

      <label
        htmlFor={inputId}
        className={
          dragging
            ? 'flex cursor-pointer items-center justify-center rounded border border-dashed border-focus bg-hover/60 px-2 py-2 text-center text-[11px] text-ink'
            : 'flex cursor-pointer items-center justify-center rounded border border-dashed border-separator bg-sheet/50 px-2 py-1.5 text-center text-[11px] text-ink-muted hover:border-ink-faint hover:text-ink'
        }
      >
        <input
          id={inputId}
          type="file"
          accept="image/*"
          multiple
          disabled={uploading}
          className="sr-only"
          aria-label={`Upload ${label}`}
          onChange={(event) => {
            if (event.target.files && event.target.files.length > 0) {
              void uploadFiles(event.target.files)
              event.target.value = ''
            }
          }}
        />
        <span>{uploading ? 'Uploading photos…' : 'Drop photos or browse…'}</span>
      </label>

      {assetIds.length > 0 ? (
        <ul
          className={
            compact ? 'grid grid-cols-3 gap-1' : 'grid grid-cols-4 gap-1.5'
          }
          aria-label={`${label} thumbnails`}
        >
          {assetIds.map((assetId, idx) => (
            <li
              key={assetId}
              className="group relative overflow-hidden rounded border border-separator bg-sheet"
            >
              <img
                src={`/api/media/v1/assets/${encodeURIComponent(assetId)}`}
                alt={`${label} #${idx}`}
                loading="lazy"
                className="aspect-square w-full object-cover"
              />
              <span className="pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-raised/90 px-1 font-sans text-[10px] font-medium text-ink tabular-nums">
                #{idx}
              </span>
              <button
                type="button"
                aria-label={`Remove photo #${idx}`}
                title={`Remove ${assetId}`}
                onClick={() => onChange(assetIds.filter((id) => id !== assetId))}
                className="absolute top-0.5 right-0.5 inline-flex size-4 items-center justify-center rounded bg-raised/90 text-[10px] text-ink hover:bg-destructive hover:text-white"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {!compact ? (
        <div className="flex items-center gap-1">
          <Input
            size="sm"
            aria-label={`Attach existing asset ID for ${label}`}
            placeholder="asset:sha256:…"
            value={manualAssetId}
            onChange={(event) => setManualAssetId(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                addManualId()
              }
            }}
          />
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={addManualId}
          >
            Attach
          </Button>
        </div>
      ) : null}

      <div role="status" aria-live="polite" className="sr-only">
        {statusText}
      </div>
      {errorText ? (
        <p role="alert" className="text-[10px] text-destructive">
          {errorText}
        </p>
      ) : null}
    </div>
  )
}

export function WidgetRow({
  nodeId,
  parameter,
  value,
  compact = true,
}: {
  nodeId: string
  parameter: Parameter
  value: unknown
  compact?: boolean
}) {
  const setParameter = useProgramDoc((doc) => doc.setParameter)
  const promote = useProgramDoc((doc) => doc.promoteParameter)
  const shown = value ?? parameter.defaultValue
  const commit = (next: unknown) => setParameter(nodeId, parameter.name, next)
  const { title } = parameter

  if (parameter.control === 'media_assets') {
    const assetIds = Array.isArray(shown)
      ? shown.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : []
    return (
      <li className={compact ? 'px-3 py-1.5 text-xs' : 'py-1 text-xs'}>
        <MediaAssetsControl
          label={title}
          assetIds={assetIds}
          compact={compact}
          onChange={(next) => commit(next)}
        />
      </li>
    )
  }

  const control = (
    <span className="flex min-w-0 flex-1 items-center gap-1">
      <span className="flex min-w-0 flex-1 items-center">
        {parameter.control === 'combo' && (
          <ComboControl
            label={title}
            value={typeof shown === 'string' ? shown : undefined}
            options={parameter.options}
            onChange={commit}
          />
        )}
        {parameter.control === 'number' && (
          <NumberControl
            label={title}
            value={typeof shown === 'number' ? shown : null}
            min={parameter.minimum}
            max={parameter.maximum}
            step={parameter.step}
            onCommit={(next) => commit(next ?? undefined)}
          />
        )}
        {parameter.control === 'text' && (
          <TextControl
            label={title}
            value={typeof shown === 'string' ? shown : ''}
            onCommit={(next) => commit(next || undefined)}
          />
        )}
        {parameter.control === 'toggle' && (
          <Switch
            aria-label={title}
            checked={shown === true}
            onCheckedChange={commit}
          />
        )}
      </span>
      {parameter.portShape && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={`Feed ${title} from a port`}
          title={`Feed ${title} from a port`}
          onClick={() => promote(nodeId, parameter.name, parameter.portShape!)}
        >
          <Icon.Link className="size-3" />
        </Button>
      )}
    </span>
  )

  if (!compact) {
    return (
      <li className="flex flex-col gap-1 font-sans text-xs">
        <span className="font-sans text-xs font-medium text-ink-muted" title={title}>
          {title}
        </span>
        {control}
      </li>
    )
  }

  return (
    <li className="flex min-h-8 items-center gap-2 px-3 py-0.5 font-sans text-xs">
      <span
        className="w-24 shrink-0 truncate font-sans text-xs text-ink-muted"
        title={title}
      >
        {title}
      </span>
      {control}
    </li>
  )
}

/** A parameter fed by a port shows as that port, so its widget steps aside. */
export function ParameterWidgets({
  node,
  compact = true,
}: {
  node: ProgramNode
  compact?: boolean
}) {
  const rows = declaredParameters(node).filter(
    (parameter) =>
      !isLongParameter(parameter) &&
      !node.inputs.some((port) => port.id === parameter.name),
  )
  if (rows.length === 0) return null
  return (
    <ul
      className={
        compact
          ? 'nodrag nowheel nopan border-t border-separator py-1'
          : 'flex flex-col gap-2'
      }
    >
      {rows.map((parameter) => (
        <WidgetRow
          key={parameter.name}
          nodeId={node.id}
          parameter={parameter}
          value={node.parameters?.[parameter.name]}
          compact={compact}
        />
      ))}
    </ul>
  )
}
