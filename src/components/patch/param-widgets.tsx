// SOURCING: native form controls styled with the app's tokens (as the shared canvas
// host's own controls are), the coss Switch for booleans, and lib/patch/schema for the
// mapping from JSON Schema to control. Text commits when it settles (blur, Enter), so
// typing makes one edit, not one per key.
import { useEffect, useId, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent, ReactNode } from 'react'
import { Switch } from '@/components/coss/switch'
import { upload } from '@/lib/patch/assets'
import { itemsOf, kindForUrl, looksLikeUrl } from '@/lib/patch/kinds'
import type { ParamField } from '@/lib/patch/schema'
import type { Item, JsonValue } from '@/lib/patch/types'
import { cn } from '@/lib/utils'
import { ItemPreview } from './item-preview'

const FIELD =
  'nodrag nowheel w-full min-w-0 rounded border border-separator bg-sheet px-1.5 py-0.5 text-xs text-ink outline-none placeholder:text-ink-faint focus-visible:border-focus'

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
  onCommit,
}: {
  id: string
  value: string
  multiline: boolean
  onCommit: (next: string) => void
}) {
  const [draft, setDraft] = useDraft(value)
  const commit = () => {
    if (draft !== value) onCommit(draft)
  }
  return multiline ? (
    <textarea
      id={id}
      rows={3}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      className={cn(FIELD, 'resize-y leading-snug')}
    />
  ) : (
    <input
      id={id}
      type="text"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) commit()
      }}
      className={FIELD}
    />
  )
}

function NumberControl({
  id,
  value,
  integer,
  min,
  max,
  slider,
  onCommit,
}: {
  id: string
  value: number | undefined
  integer: boolean
  min?: number
  max?: number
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
          step={integer ? 1 : 'any'}
          value={draft === '' ? (min ?? 0) : draft}
          onChange={(event) => setDraft(event.target.value)}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
          className="nodrag nowheel min-w-0 flex-1 accent-[var(--color-primary,currentColor)]"
        />
        <span className="w-8 shrink-0 text-end text-[11px] text-ink-muted tabular-nums">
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
      step={integer ? 1 : 'any'}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) commit()
      }}
      className={cn(FIELD, 'tabular-nums')}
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

/** The control for one parameter. */
export function ParamControl({
  field,
  value,
  onChange,
}: {
  field: ParamField
  value: JsonValue | undefined
  onChange: (next: JsonValue) => void
}) {
  const id = useId()
  const label = (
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
              {typeof option === 'string' ? option : JSON.stringify(option)}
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
  return (
    <span data-widget={widget.widget} className="flex min-w-0 flex-col gap-0.5">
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
  const [busy, setBusy] = useState(0)
  const [problem, setProblem] = useState<string>()
  const [over, setOver] = useState(false)
  // Uploads finish later than the edit that started them: always add to the latest list.
  const latest = useRef(items)
  useEffect(() => {
    latest.current = items
  }, [items])

  const add = (more: Array<Item>) => {
    if (more.length) onChange([...latest.current, ...more])
  }

  const addText = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    if (looksLikeUrl(trimmed))
      add([{ kind: kindForUrl(trimmed), body: { at: 'ref', uri: trimmed } }])
    else add([{ kind: 'text/plain', body: { at: 'inline', value: text } }])
  }

  const addFiles = async (files: ReadonlyArray<File>) => {
    if (files.length === 0) return
    setProblem(undefined)
    setBusy((count) => count + files.length)
    for (const file of files) {
      try {
        add([await upload(file)])
      } catch (error) {
        setProblem(
          error instanceof Error ? error.message : `Could not add ${file.name}`,
        )
      } finally {
        setBusy((count) => count - 1)
      }
    }
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setOver(false)
    const files = [...event.dataTransfer.files]
    if (files.length) return void addFiles(files)
    const dropped =
      event.dataTransfer.getData('text/uri-list') ||
      event.dataTransfer.getData('text/plain')
    addText(dropped)
  }

  const onPaste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files]
    if (files.length) {
      event.preventDefault()
      return void addFiles(files)
    }
    const text = event.clipboardData.getData('text/plain')
    if (looksLikeUrl(text)) {
      event.preventDefault()
      addText(text)
    }
  }

  return (
    <div
      data-slot="item-tray"
      aria-label={label}
      className={cn(
        'nodrag flex flex-col gap-1.5 rounded border border-dashed border-separator p-1.5',
        over && 'border-focus bg-selected/40',
      )}
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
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
                onClick={() =>
                  onChange(latest.current.filter((_, at) => at !== index))
                }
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
