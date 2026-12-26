// SOURCING: native controls, lucide-react icons, the shared item intake hook. The face
// of an input: one plain container that takes anything. Drop or paste files, type text
// before or after them, edit text where it stands. Items keep the order they were
// added in, because that is the order a transformer receives them in.
import { Paperclip, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { assetUrl } from '@/lib/patch/assets'
import { itemName, previewKind } from '@/lib/patch/kinds'
import type { Item } from '@/lib/patch/types'
import type { ZoomTier } from '@/lib/patch/zoom'
import { cn } from '@/lib/utils'
import { focusTaken, isAskedToFocus } from './canvas-actions'
import { ItemPreview } from './item-preview'
import { SaveToLibrary } from './save-to-library'
import { useItemIntake } from './use-item-intake'

const TEXT =
  'nodrag nowheel block w-full resize-none overflow-hidden bg-transparent text-[13px] leading-snug text-ink outline-none placeholder:text-ink-faint [field-sizing:content]'

/** Grow a text area to fit what is in it. */
function fit(element: HTMLTextAreaElement | null) {
  if (!element || element.scrollHeight === 0) return
  element.style.height = 'auto'
  element.style.height = `${element.scrollHeight}px`
}

const isEditableText = (item: Item) =>
  item.body.at === 'inline' &&
  typeof item.body.value === 'string' &&
  (previewKind(item) === 'text' || previewKind(item) === 'markdown')

const isPicture = (item: Item) =>
  (previewKind(item) === 'image' || previewKind(item) === 'video') &&
  item.body.at === 'ref' &&
  assetUrl(item.body.uri) !== undefined

/** Step out of a text field to the node holding it, so the next key is the canvas's. */
function stepOut(field: HTMLTextAreaElement) {
  field.blur()
  field.closest<HTMLElement>('.react-flow__node')?.focus()
}

function TextBlock({
  value,
  onCommit,
  onLeave,
}: {
  value: string
  onCommit: (next: string) => void
  onLeave?: () => void
}) {
  // Mounted fresh for each stored value (see the `key` where it is used), so the draft
  // only ever starts from what is stored.
  const [draft, setDraft] = useState(value)
  const element = useRef<HTMLTextAreaElement>(null)
  useEffect(() => fit(element.current), [draft])
  return (
    <textarea
      ref={element}
      rows={1}
      value={draft}
      aria-label="Text"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        stepOut(event.currentTarget)
        onLeave?.()
      }}
      className={TEXT}
    />
  )
}

function Remove({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Remove"
      title="Remove"
      onClick={onClick}
      className="nodrag absolute -end-1.5 -top-1.5 z-10 hidden size-4 items-center justify-center rounded-full border border-separator bg-raised text-ink-muted group-hover/item:flex hover:text-ink focus-visible:flex"
    >
      <X aria-hidden="true" className="size-2.5" />
    </button>
  )
}

export function InputSurface({
  nodeId,
  items,
  zoomTier = 'working',
  onChange,
  onAddAfter,
  onLeave,
  onDiscard,
}: {
  nodeId: string
  items: Array<Item>
  zoomTier?: ZoomTier
  onChange: (next: Array<Item>) => void
  /** Open the node list to do something with what is here. */
  onAddAfter?: () => void
  /** Escape was pressed in a text field: the person is done typing here. */
  onLeave?: () => void
  /** Backspace was pressed with nothing here at all: the input is not wanted. */
  onDiscard?: () => void
}) {
  const pickId = useId()
  const draftElement = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [menu, setMenu] = useState(false)
  const {
    addText,
    addFiles,
    replace,
    busy,
    problem,
    over,
    dropHandlers,
    onPaste,
  } = useItemIntake(items, onChange)

  useEffect(() => {
    if (!isAskedToFocus(nodeId)) return
    // A node cannot take the cursor until the canvas has measured and shown it, so
    // keep asking for a few frames.
    let frame = 0
    let tries = 0
    const attempt = () => {
      const field = draftElement.current
      field?.focus()
      if (field && document.activeElement === field) return focusTaken(nodeId)
      if (tries++ < 30) frame = requestAnimationFrame(attempt)
    }
    attempt()
    return () => cancelAnimationFrame(frame)
  }, [nodeId])
  useEffect(() => fit(draftElement.current), [draft])

  const commitDraft = () => {
    if (!draft.trim()) return
    addText(draft)
    setDraft('')
  }
  const alone = items.length === 1

  return (
    <div
      data-slot="input-surface"
      className={cn(
        'relative flex flex-col gap-1.5 rounded-lg p-2.5',
        over && 'bg-selected/40 outline-2 outline-focus',
      )}
      {...dropHandlers}
    >
      {items.length > 0 && (
        <ul className="flex flex-wrap items-start gap-1.5">
          {items.map((item, index) => (
            <li
              key={index}
              className={cn(
                'group/item relative',
                isEditableText(item) || (alone && isPicture(item))
                  ? 'w-full'
                  : 'max-w-full',
              )}
            >
              {isEditableText(item) ? (
                <TextBlock
                  onLeave={onLeave}
                  key={item.body.at === 'inline' ? String(item.body.value) : ''}
                  value={
                    item.body.at === 'inline' ? String(item.body.value) : ''
                  }
                  onCommit={(next) =>
                    replace(
                      index,
                      next.trim()
                        ? { ...item, body: { at: 'inline', value: next } }
                        : undefined,
                    )
                  }
                />
              ) : (
                <div title={itemName(item)}>
                  <ItemPreview item={item} compact={!alone} />
                </div>
              )}
              {isPicture(item) && <SaveToLibrary item={item} />}
              <Remove onClick={() => replace(index, undefined)} />
            </li>
          ))}
        </ul>
      )}

      {/* A canvas opens fitted to the screen, often in the overview tier: the field must
          be there then. Only the farthest view, where nothing is readable, leaves it out. */}
      {(zoomTier !== 'distant' || items.length === 0 || draft !== '') && (
        <textarea
          ref={draftElement}
          rows={1}
          value={draft}
          aria-label="Add to this input"
          placeholder={
            items.length ? 'Add more' : 'Type, paste or drop anything'
          }
          onChange={(event) => setDraft(event.target.value)}
          onPaste={onPaste}
          onBlur={commitDraft}
          onKeyDown={(event) => {
            if (event.key === '/' && draft === '') {
              event.preventDefault()
              setMenu(true)
            } else if (event.key === 'Escape') {
              stepOut(event.currentTarget)
              onLeave?.()
            } else if (
              event.key === 'Backspace' &&
              draft === '' &&
              items.length === 0 &&
              onDiscard
            ) {
              // As in any block editor: backspace in an empty block removes the block.
              event.preventDefault()
              onDiscard()
            }
          }}
          className={cn(TEXT, items.length > 0 && 'text-ink-muted')}
        />
      )}

      {menu && (
        <div
          role="menu"
          aria-label="Add"
          className="nodrag absolute start-2 top-full z-40 mt-1 flex w-52 flex-col rounded-lg border border-separator bg-raised p-1 text-[13px] text-ink shadow-lg"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setMenu(false)
              draftElement.current?.focus()
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setMenu(false)
          }}
        >
          <button
            type="button"
            role="menuitem"
            autoFocus
            onClick={() => {
              setMenu(false)
              picker.current?.click()
            }}
            className="rounded-md px-2 py-1.5 text-left hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"
          >
            Add files
          </button>
          {onAddAfter && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(false)
                onAddAfter()
              }}
              className="rounded-md px-2 py-1.5 text-left hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"
            >
              Do something with this
            </button>
          )}
        </div>
      )}

      <input
        ref={picker}
        id={pickId}
        type="file"
        multiple
        tabIndex={-1}
        aria-label="Add files"
        className="sr-only"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          event.target.value = ''
          void addFiles(files)
        }}
      />
      <label
        htmlFor={pickId}
        title="Add files"
        className="nodrag absolute end-3.5 bottom-1.5 hidden size-5 cursor-pointer items-center justify-center rounded text-ink-faint group-hover/node:flex hover:bg-hover hover:text-ink"
      >
        <Paperclip aria-hidden="true" className="size-3.5" />
      </label>

      {busy > 0 && (
        <span role="status" className="text-[11px] text-ink-muted">
          Adding…
        </span>
      )}
      {problem && (
        <span role="alert" className="text-[11px] text-destructive">
          {problem}
        </span>
      )}
    </div>
  )
}
