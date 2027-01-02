// SOURCING: native form controls styled with the app's tokens (as the shared canvas
// host's own controls are), the coss Switch for booleans, and lib/patch/schema for the
// mapping from JSON Schema to control. Text commits when it settles (blur, Enter), so
// typing makes one edit, not one per key. A short setting is one dense row, name on the
// left and value on the right, as a parameter is in TouchDesigner and in a ComfyUI node.
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Switch } from '@/components/coss/switch'
import { itemsOf } from '@/lib/patch/kinds'
import type { ParamField } from '@/lib/patch/schema'
import type { Item, JsonObject, JsonValue, OperatorSpec } from '@/lib/patch/types'
import type { MediaModelCapability } from '@/lib/theorem/media-models'
import { cn } from '@/lib/utils'
import { ItemPreview } from './item-preview'
import { MediaModelPicker } from './media-model-picker'
import { useItemIntake } from './use-item-intake'

const FIELD =
  'nodrag nowheel w-full min-w-0 rounded-md border border-separator bg-sheet px-1.5 py-0.5 text-xs text-ink outline-none placeholder:text-ink-faint focus-visible:border-focus'

function useDraft<T>(value: T) {
  const [draft, setDraft] = useState(value)
  const last = useRef(value)
  useEffect(() => {
    if (last.current !== value) {
      last.current = value
      setDraft(value)
    }
  }, [value])
  return [draft, setDraft] as const
}

function TextControl({
  id,
  value,
  multiline,
  placeholder,
  label,
  choices,
  onCommit,
}: {
  id: string
  value: string
  multiline: boolean
  placeholder?: string
  /** The accessible name when no visible label is drawn. */
  label?: string
  /** Values the operator suggests. Anything else can still be typed. */
  choices?: Array<string>
  onCommit: (next: string) => void
}) {
  const [draft, setDraft] = useDraft(value)
  const commit = () => {
    if (draft !== value) onCommit(draft)
  }
  const listId = `${id}-choices`
  return multiline ? (
    <textarea
      id={id}
      rows={3}
      value={draft}
      placeholder={placeholder}
      aria-label={label}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      className={cn(FIELD, 'resize-y leading-snug')}
    />
  ) : (
    <>
      <input
        id={id}
        type="text"
        value={draft}
        placeholder={placeholder}
        aria-label={label}
        list={choices?.length ? listId : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey)
            commit()
        }}
        className={FIELD}
      />
      {choices?.length ? (
        <datalist id={listId}>
          {choices.map((choice) => (
            <option key={choice} value={choice} />
          ))}
        </datalist>
      ) : null}
    </>
  )
}

function NumberControl({
  id,
  value,
  integer,
  min,
  max,
  step,
  slider,
  onCommit,
}: {
  id: string
  value: number | undefined
  integer: boolean
  min?: number
  max?: number
  step?: number
  slider: boolean
  onCommit: (next: number | null) => void
}) {
  const [draft, setDraft] = useDraft(value === undefined ? '' : String(value))
  const commit = () => {
    if (draft.trim() === '')
      return value === undefined ? undefined : onCommit(null)
    const parsed = Number(draft)
    if (!Number.isFinite(parsed))
      return setDraft(value === undefined ? '' : String(value))
    const next = integer ? Math.round(parsed) : parsed
    if (next !== value) onCommit(next)
  }
  if (slider)
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={integer ? 1 : (step ?? 'any')}
          value={draft === '' ? (min ?? 0) : draft}
          onChange={(event) => setDraft(event.target.value)}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
          className="nodrag nowheel min-w-0 flex-1 accent-[var(--color-primary,currentColor)]"
        />
        <span className="td-value w-8 shrink-0 text-end tabular-nums">
          {draft}
        </span>
      </span>
    )
  return (
    <input
      id={id}
      type="number"
      inputMode={integer ? 'numeric' : 'decimal'}
      min={min}
      max={max}
      step={integer ? 1 : (step ?? 'any')}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) commit()
      }}
      className={cn(FIELD, 'td-value text-end tabular-nums')}
    />
  )
}

function JsonControl({
  id,
  value,
  onCommit,
}: {
  id: string
  value: JsonValue | undefined
  onCommit: (next: JsonValue) => void
}) {
  const text = value === undefined ? '' : JSON.stringify(value, null, 1)
  const [draft, setDraft] = useDraft(text)
  const [bad, setBad] = useState(false)
  return (
    <span className="flex flex-col gap-0.5">
      <textarea
        id={id}
        rows={2}
        spellCheck={false}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          setBad(false)
        }}
        onBlur={() => {
          if (draft === text) return
          if (draft.trim() === '') return onCommit(null)
          try {
            onCommit(JSON.parse(draft) as JsonValue)
          } catch {
            setBad(true)
          }
        }}
        className={cn(
          FIELD,
          'resize-y font-mono text-[11px]',
          bad && 'border-destructive',
        )}
      />
      {bad && (
        <span className="text-[11px] text-destructive">Not valid data yet</span>
      )}
    </span>
  )
}

function modelCapabilityForField(
  spec: OperatorSpec | undefined,
  fieldName: string,
): MediaModelCapability | undefined {
  if (
    fieldName !== 'model' &&
    fieldName !== 'modelId' &&
    fieldName !== 'model_id'
  ) {
    return undefined
  }
  const hint = spec?.hints?.model_capability
  if (
    hint === 'image_edit' ||
    hint === 'image_generate' ||
    hint === 'text'
  ) {
    return hint
  }
  if (spec?.id === 'edit.image') return 'image_edit'
  if (spec?.id === 'generate.image') return 'image_generate'
  if (spec?.id === 'generate.text') return 'text'
  return undefined
}

const OPTION_WORDS: Record<string, string> = {
  match_original: 'Match original',
  // The two ways several pictures are edited, in the words the picture editor uses.
  combined: 'Combine together',
  batch: 'Edit independently',
}

/** A stored option value in words. The value itself is what is kept; this is only what is shown. */
export function optionLabel(option: JsonValue): string {
  if (typeof option !== 'string') return JSON.stringify(option)
  const known = OPTION_WORDS[option]
  if (known) return known
  if (/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(option)) {
    const spaced = option.replaceAll('_', ' ')
    return spaced.charAt(0).toUpperCase() + spaced.slice(1)
  }
  return option
}

/** The control for one parameter. */
export function ParamControl({
  field,
  value,
  bare = false,
  spec,
  params,
  connectedImageCount = 0,
  onChange,
  onSetParam,
}: {
  field: ParamField
  value: JsonValue | undefined
  /** A text field drawn without its label row: the label is its placeholder. */
  bare?: boolean
  spec?: OperatorSpec
  params?: JsonObject
  connectedImageCount?: number
  onChange: (next: JsonValue) => void
  onSetParam?: (name: string, value: JsonValue) => void
}) {
  const id = useId()
  const modelCapability = modelCapabilityForField(spec, field.name)
  if (modelCapability) {
    const currentAspectRatio =
      typeof params?.aspect_ratio === 'string'
        ? params.aspect_ratio
        : typeof params?.aspectRatio === 'string'
          ? params.aspectRatio
          : undefined
    const suggestedIds = (field.schema.examples ?? []).filter(
      (example): example is string => typeof example === 'string',
    )
    return (
      <span data-widget="media-model" className="flex min-w-0 flex-col gap-1">
        <label
          htmlFor={id}
          className="truncate text-[11px] text-ink-muted"
          title={field.description}
        >
          {field.label}
        </label>
        <MediaModelPicker
          id={id}
          label={field.label}
          capability={modelCapability}
          value={typeof value === 'string' ? value : undefined}
          connectedImageCount={connectedImageCount}
          currentAspectRatio={currentAspectRatio}
          suggestedIds={suggestedIds}
          onChange={(nextModelId, adjustment) => {
            onChange(nextModelId)
            if (adjustment?.aspectRatio && onSetParam) {
              const ratioField =
                spec?.params.properties && 'aspect_ratio' in spec.params.properties
                  ? 'aspect_ratio'
                  : 'aspectRatio'
              onSetParam(ratioField, adjustment.aspectRatio)
            }
          }}
        />
      </span>
    )
  }
  const unlabelled = bare && field.widget.widget === 'text'
  const label = unlabelled ? null : (
    <label
      htmlFor={id}
      className="truncate text-[11px] text-ink-muted"
      title={field.description}
    >
      {field.label}
    </label>
  )
  let control: ReactNode
  const widget = field.widget
  switch (widget.widget) {
    case 'text':
      control = (
        <TextControl
          id={id}
          value={
            typeof value === 'string'
              ? value
              : value === undefined
                ? ''
                : JSON.stringify(value)
          }
          multiline={widget.multiline}
          placeholder={unlabelled ? field.label : undefined}
          label={unlabelled ? field.label : undefined}
          choices={(field.schema.examples ?? []).filter(
            (example): example is string => typeof example === 'string',
          )}
          onCommit={onChange}
        />
      )
      break
    case 'select':
      control = (
        <select
          id={id}
          value={JSON.stringify(value ?? null)}
          onChange={(event) =>
            onChange(JSON.parse(event.target.value) as JsonValue)
          }
          className={FIELD}
        >
          {value === undefined && <option value="null">Choose…</option>}
          {widget.options.map((option) => (
            <option key={JSON.stringify(option)} value={JSON.stringify(option)}>
              {optionLabel(option)}
            </option>
          ))}
        </select>
      )
      break
    case 'number':
    case 'slider':
      control = (
        <NumberControl
          id={id}
          value={typeof value === 'number' ? value : undefined}
          integer={widget.integer}
          min={widget.min}
          max={widget.max}
          step={widget.step}
          slider={widget.widget === 'slider'}
          onCommit={onChange}
        />
      )
      break
    case 'switch':
      return (
        <span className="flex items-center justify-between gap-2">
          {label}
          <Switch
            id={id}
            className="nodrag"
            checked={value === true}
            onCheckedChange={(checked) => onChange(checked)}
          />
        </span>
      )
    case 'items':
      return (
        <ItemTray
          label={field.label}
          items={itemsOf(value)}
          onChange={(items) => onChange(items)}
        />
      )
    case 'json':
      control = <JsonControl id={id} value={value} onCommit={onChange} />
      break
  }
  // A value that fits on a line sits beside its name; anything longer goes under it.
  const short =
    label !== null &&
    (widget.widget === 'select' ||
      widget.widget === 'number' ||
      widget.widget === 'slider' ||
      (widget.widget === 'text' && !widget.multiline))
  return (
    <span
      data-widget={widget.widget}
      className={
        short
          ? 'grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-x-2'
          : 'flex min-w-0 flex-col gap-0.5'
      }
    >
      {label}
      {control}
    </span>
  )
}

/**
 * Anything goes here: drop, paste or pick files, type or paste text, paste an address.
 * Files are uploaded and become items on the node; they are not saved anywhere else.
 */
export function ItemTray({
  label,
  items,
  onChange,
}: {
  label: string
  items: Array<Item>
  onChange: (next: Array<Item>) => void
}) {
  const pickId = useId()
  const [draft, setDraft] = useState('')
  const { addText, addFiles, replace, busy, problem, over, dropHandlers, onPaste } =
    useItemIntake(items, onChange)

  return (
    <div
      data-slot="item-tray"
      aria-label={label}
      className={cn(
        'nodrag flex flex-col gap-1.5 rounded border border-dashed border-separator p-1.5',
        over && 'border-focus bg-selected/40',
      )}
      {...dropHandlers}
    >
      {items.length > 0 && (
        <ul className="nowheel flex max-h-48 flex-wrap gap-1.5 overflow-auto">
          {items.map((item, index) => (
            <li key={index} className="group/item relative max-w-full">
              <ItemPreview item={item} compact />
              <button
                type="button"
                aria-label="Remove"
                title="Remove"
                onClick={() => replace(index, undefined)}
                className="absolute -end-1 -top-1 hidden size-4 items-center justify-center rounded-full border border-separator bg-raised text-[10px] leading-none text-ink-muted group-hover/item:flex hover:text-ink focus-visible:flex"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        rows={items.length ? 1 : 2}
        value={draft}
        placeholder="Type, paste or drop anything"
        onChange={(event) => setDraft(event.target.value)}
        onPaste={onPaste}
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey
          ) {
            event.preventDefault()
            addText(draft)
            setDraft('')
          }
        }}
        onBlur={() => {
          if (draft.trim()) {
            addText(draft)
            setDraft('')
          }
        }}
        className={cn(FIELD, 'resize-none leading-snug')}
      />
      <span className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
        <label
          htmlFor={pickId}
          className="cursor-pointer rounded px-1 hover:bg-hover hover:text-ink"
        >
          Add files
        </label>
        <input
          id={pickId}
          type="file"
          multiple
          className="sr-only"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ''
            void addFiles(files)
          }}
        />
        {busy > 0 && <span role="status">Adding…</span>}
      </span>
      {problem && (
        <span className="text-[11px] text-destructive">{problem}</span>
      )}
    </div>
  )
}
