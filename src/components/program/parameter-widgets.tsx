// SOURCING: coss ui Select, NumberField, Switch and Input, the project's vendored Base UI
// kit. Rows generate from the parameters the node's contract declares; one component
// covers every block, per the spec's one-renderer law.
import { useQuery } from '@tanstack/react-query'
import { useId, useMemo, useRef, useState } from 'react'
import { FolderOpen, ImagePlus, Replace, X } from 'lucide-react'
import { Input } from '@/components/coss/input'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Textarea } from '@/components/coss/textarea'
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
import { MediaModelPicker } from '@/components/patch/media-model-picker'
import { Button } from '@/components/ui/button'
import type { ProgramNode } from '@/lib/program/contracts'
import {
  declaredParameters,
  isLongParameter,
  wiredParameters,
} from '@/lib/program/parameters'
import type { Parameter } from '@/lib/program/parameters'
import { useProgramDoc } from '@/lib/program/store'
import { prepareImageForUpload } from '@/lib/media/prepare-image-upload'
import { uploadImage } from '@/lib/program/media-api'
import { createTrackerClient } from '@/lib/tracker/api'
import { describeError } from '@/lib/theorem/client'

function TextareaControl({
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
    <Textarea
      aria-label={label}
      placeholder={`Describe ${label.toLowerCase()}…`}
      rows={3}
      size="sm"
      className="nodrag nowheel nopan w-full font-sans text-xs sm:text-xs [&_textarea]:min-h-16 [&_textarea]:resize-y [&_textarea]:text-xs [&_textarea]:leading-relaxed"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        if (text !== value) onCommit(text)
      }}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.currentTarget.blur()
        }
      }}
    />
  )
}

/**
 * Viewer-first single image upload & live preview control for `theorem.media.image_input`.
 * Lets users drop or browse an image directly on the node card, persists durable bytes
 * via `POST /api/media/v1/assets/upload`, and displays the image prominently with Replace/Clear.
 */
export function ImageUploadControl({
  label,
  assetId,
  onChange,
}: {
  label: string
  assetId: string
  onChange: (next: string) => void
}) {
  const inputId = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const client = useMemo(() => createTrackerClient(), [])
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)
  const savedAssets = useQuery({
    queryKey: ['media-assets', 'list'],
    queryFn: () => client.listMediaAssets(36),
    // The library also keeps 3D models; this picks a picture.
    select: (found) => ({
      ...found,
      assets: found.assets.filter((asset) =>
        asset.mediaType.startsWith('image/'),
      ),
    }),
    enabled: pickerOpen,
    staleTime: 10_000,
  })

  async function uploadFile(file: File | undefined) {
    if (!file) return
    if (
      !file.type.startsWith('image/') &&
      !/\.(png|jpe?g|webp|gif|avif|bmp|svg|ico|tiff?|heic|heif)$/i.test(file.name)
    ) {
      setErrorText('Choose an image file (PNG, JPEG, WebP, GIF, or AVIF).')
      return
    }
    // Immediate local object-URL preview while the lossless original transfers.
    const nextLocalUrl =
      typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null
    if (localPreviewUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(localPreviewUrl)
    }
    setLocalPreviewUrl(nextLocalUrl)
    setUploading(true)
    setErrorText(null)
    try {
      // Valid images go untouched and the rest become PNG; the route is Theorem's own,
      // with this session's CSRF and idempotency, as every media write is.
      const prepared = await prepareImageForUpload(file, file.name)
      const uploaded = await uploadImage(
        new File([prepared.blob], prepared.filename ?? file.name, {
          type: prepared.contentType,
        }),
      )
      onChange(uploaded.assetId)
      if (nextLocalUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(nextLocalUrl)
      }
      setLocalPreviewUrl(null)
    } catch (err) {
      if (nextLocalUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(nextLocalUrl)
      }
      setLocalPreviewUrl(null)
      setErrorText(describeError(err))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div
      data-slot="image-upload-control"
      className="nodrag nowheel flex flex-col gap-1.5"
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(false)
        void uploadFile(event.dataTransfer.files[0])
      }}
    >
      <input
        id={inputId}
        ref={fileInput}
        type="file"
        accept="image/*,.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.svg,.heic,.heif"
        disabled={uploading}
        className="sr-only"
        aria-label={`Upload ${label}`}
        onChange={(event) => {
          void uploadFile(event.target.files?.[0])
          event.target.value = ''
        }}
      />

      {assetId || localPreviewUrl ? (
        <div className="group/img relative overflow-hidden rounded-lg border border-separator/80 bg-sheet">
          <img
            src={
              localPreviewUrl ??
              `/api/media/v1/assets/${encodeURIComponent(assetId)}?variant=preview&maxEdge=1024`
            }
            alt={label}
            loading="lazy"
            className="max-h-52 w-full object-contain"
          />
          {uploading ? (
            <div className="absolute inset-x-0 bottom-0 bg-raised/85 px-2 py-1 text-center text-[11px] font-medium text-ink backdrop-blur-xs">
              Uploading original…
            </div>
          ) : null}
          <div className="invisible absolute top-1.5 right-1.5 flex items-center gap-1 group-focus-within/img:visible group-hover/img:visible">
            <label
              htmlFor={inputId}
              title="Replace image"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-separator bg-raised/92 px-2 py-1 font-sans text-[11px] font-medium text-ink shadow-sm backdrop-blur-xs hover:bg-hover"
            >
              <Replace aria-hidden="true" className="size-3" />
              {uploading ? 'Uploading…' : 'Replace'}
            </label>
            <button
              type="button"
              aria-label="Clear image"
              title="Clear from this node (keeps saved image)"
              onClick={() => onChange('')}
              className="inline-flex size-6 items-center justify-center rounded-md border border-separator bg-raised/92 text-ink shadow-sm backdrop-blur-xs hover:bg-destructive hover:text-white"
            >
              <X className="size-3" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <div
            className={
              dragging
                ? 'flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-focus bg-hover/70 px-3 py-3 text-center text-xs text-ink'
                : 'flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-separator bg-sheet/60 px-3 py-3 text-center text-xs text-ink-muted'
            }
          >
            <ImagePlus aria-hidden="true" className="size-5 opacity-75" />
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={uploading}
              onClick={() => fileInput.current?.click()}
            >
              {uploading ? 'Uploading image…' : 'Upload image'}
            </Button>
            <span className="text-[11px] text-ink-faint">
              Click or drop an image
            </span>
          </div>
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  data-slot="choose-saved-image"
                  className="nodrag w-full justify-center gap-1.5 text-[11px]"
                />
              }
            >
              <FolderOpen aria-hidden="true" className="size-3" />
              Choose saved image
            </PopoverTrigger>
            <PopoverPopup align="start" className="nodrag nowheel w-72 p-2">
              <div className="mb-1.5 text-[11px] font-medium text-ink">
                Saved images
              </div>
              {savedAssets.isLoading ? (
                <p className="py-4 text-center text-xs text-ink-muted">
                  Loading saved images…
                </p>
              ) : (savedAssets.data?.assets.length ?? 0) === 0 ? (
                <p className="py-4 text-center text-xs text-ink-muted">
                  No saved images yet. Upload or produce one first.
                </p>
              ) : (
                <div className="grid max-h-56 grid-cols-3 gap-1.5 overflow-y-auto">
                  {savedAssets.data!.assets.map((asset) => (
                    <button
                      key={asset.assetId}
                      type="button"
                      title={asset.prompt || asset.assetId}
                      onClick={() => {
                        onChange(asset.assetId)
                        setPickerOpen(false)
                      }}
                      className="group relative aspect-square overflow-hidden rounded-md border border-separator bg-sheet hover:border-focus focus-visible:outline-2 focus-visible:outline-focus"
                    >
                      <img
                        src={asset.previewUrl}
                        alt={asset.prompt || asset.assetId}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}
            </PopoverPopup>
          </Popover>
        </div>
      )}

      {errorText ? (
        <p role="alert" className="text-[11px] text-destructive">
          {errorText}
        </p>
      ) : null}
    </div>
  )
}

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
      (file) =>
        file.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico|tiff?|heic|heif)$/i.test(file.name),
    )
    if (list.length === 0) {
      setErrorText('Choose one or more image files (PNG, JPEG, WebP, GIF, or AVIF).')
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
          accept="image/*,.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.svg,.heic,.heif"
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
  blockId,
  connectedImageCount = 0,
  currentAspectRatio,
  parameter,
  value,
  compact = true,
  onPort = false,
}: {
  nodeId: string
  blockId?: string
  connectedImageCount?: number
  currentAspectRatio?: string
  parameter: Parameter
  value: unknown
  compact?: boolean
  /** The node has an input port of this name, wired or not. */
  onPort?: boolean
}) {
  const setParameter = useProgramDoc((doc) => doc.setParameter)
  const promote = useProgramDoc((doc) => doc.promoteParameter)
  const demote = useProgramDoc((doc) => doc.demoteParameter)
  const shown = value ?? parameter.defaultValue
  // A cleared control goes back to its default, which is what it then shows. An empty
  // default is left unset: Theorem would read an empty value ahead of a wired one.
  const commit = (next: unknown) =>
    setParameter(
      nodeId,
      parameter.name,
      next ??
        (parameter.defaultValue === '' ? undefined : parameter.defaultValue),
    )
  const { title } = parameter
  const portLabel = onPort
    ? `Stop feeding ${title} from a port`
    : `Feed ${title} from a port`
  const portToggle = parameter.portShape ? (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      aria-label={portLabel}
      aria-pressed={onPort}
      title={portLabel}
      onClick={() =>
        onPort
          ? demote(nodeId, parameter.name)
          : promote(nodeId, parameter.name, parameter.portShape!)
      }
    >
      <Icon.Link className="size-3" />
    </Button>
  ) : null

  const isMediaModelParam =
    (parameter.name === 'model' ||
      parameter.name === 'model_id' ||
      parameter.name === 'modelId') &&
    (blockId === 'theorem.media.image_generate' ||
      blockId === 'theorem.media.image_edit')

  if (isMediaModelParam) {
    const capability =
      blockId === 'theorem.media.image_edit' ? 'image_edit' : 'image_generate'
    return (
      <li
        className={
          compact
            ? 'flex flex-col gap-1 px-3 py-1.5 font-sans text-xs'
            : 'flex flex-col gap-1 font-sans text-xs'
        }
      >
        <span className="flex items-center justify-between gap-1">
          <span
            className="font-sans text-xs font-medium text-ink-muted"
            title={title}
          >
            {title}
          </span>
          {portToggle}
        </span>
        <MediaModelPicker
          label={title}
          capability={capability}
          value={typeof shown === 'string' ? shown : undefined}
          connectedImageCount={connectedImageCount}
          currentAspectRatio={currentAspectRatio}
          suggestedIds={parameter.control === 'combo' ? parameter.options : undefined}
          onChange={(nextModelId, adjustment) => {
            commit(nextModelId)
            if (adjustment?.aspectRatio) {
              setParameter(nodeId, 'aspect_ratio', adjustment.aspectRatio)
            }
          }}
        />
      </li>
    )
  }

  if (parameter.control === 'image_upload') {
    const assetId = typeof shown === 'string' ? shown.trim() : ''
    return (
      <li className={compact ? 'px-2.5 py-2 text-xs' : 'py-1 text-xs'}>
        <ImageUploadControl
          label={title}
          assetId={assetId}
          onChange={(next) => commit(next)}
        />
      </li>
    )
  }

  if (parameter.control === 'textarea') {
    return (
      <li
        className={
          compact
            ? 'flex flex-col gap-1 px-3 py-1.5 font-sans text-xs'
            : 'flex flex-col gap-1 font-sans text-xs'
        }
      >
        <span className="flex items-center justify-between gap-1">
          <span
            className="font-sans text-xs font-medium text-ink-muted"
            title={title}
          >
            {title}
          </span>
          {portToggle}
        </span>
        <TextareaControl
          label={title}
          value={typeof shown === 'string' ? shown : ''}
          onCommit={(next) => commit(next || undefined)}
        />
      </li>
    )
  }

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
      {portToggle}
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

/**
 * Renders contract parameters right on the node (or in the Inspector).
 * A parameter is only hidden when an incoming wire is ACTUALLY connected to its
 * input port and the node holds no value of its own — unconnected ports still show
 * their editable widget (e.g. Prompt).
 */
export function ParameterWidgets({
  node,
  compact = true,
  connected,
  exclude,
}: {
  node: ProgramNode
  compact?: boolean
  connected?: Array<string>
  exclude?: Array<string>
}) {
  const edges = useProgramDoc((doc) => doc.program?.edges)
  // A parameter a wire feeds shows as that port, so its widget steps aside; a port with
  // nothing on it feeds nothing, and a value the node holds still runs ahead of a wire's.
  const wired = useMemo(
    () =>
      wiredParameters(
        node,
        (name) =>
          Boolean(connected?.includes(`in:${name}`)) ||
          Boolean(
            edges?.some((edge) => edge.to_node === node.id && edge.to_port === name),
          ),
      ),
    [connected, edges, node],
  )

  const connectedImageCount = useMemo(() => {
    const incomingImageEdges = (edges ?? []).filter(
      (edge) =>
        edge.to_node === node.id &&
        (edge.to_port === 'image' ||
          edge.to_port === 'source_image' ||
          edge.to_port === 'references' ||
          edge.to_port === 'reference_images'),
    ).length
    const refParam = node.parameters?.reference_asset_ids
    const refParamCount = Array.isArray(refParam) ? refParam.length : 0
    return incomingImageEdges + refParamCount
  }, [edges, node.id, node.parameters])

  const currentAspectRatio =
    typeof node.parameters?.aspect_ratio === 'string'
      ? node.parameters.aspect_ratio
      : typeof node.parameters?.aspectRatio === 'string'
        ? node.parameters.aspectRatio
        : undefined

  const excludeSet = useMemo(() => new Set(exclude ?? []), [exclude])
  const rows = declaredParameters(node).filter(
    (parameter) =>
      !isLongParameter(parameter) &&
      !wired.has(parameter.name) &&
      !excludeSet.has(parameter.name),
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
          blockId={node.block_id}
          connectedImageCount={connectedImageCount}
          currentAspectRatio={currentAspectRatio}
          parameter={parameter}
          value={node.parameters?.[parameter.name]}
          compact={compact}
          onPort={node.inputs.some((port) => port.id === parameter.name)}
        />
      ))}
    </ul>
  )
}
