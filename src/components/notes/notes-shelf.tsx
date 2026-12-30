// SOURCING: the owner's Paper reference (artboard 04, Insert: the hint, filled rows), after Craft web's right-hand document panel (Mobbin fe902442-73f0-4633-bbd6-84b521fe9b9d). Each tab is a tool pane of the workspace's tools group (notes-tool-defaults.tsx); the actions are the Editorcn controller's own (page/page-editors), drawn with its icons; records' Segmented control; the page-style store.
import { useState } from 'react'
import type { ActionDescriptor } from 'editorjs-cn/controller'
import { Segmented } from '@/components/records/field-form'
import { parseRecordItemId } from '@/components/records/model'
import { PAGE_LAYOUT_OPTIONS } from '@/components/objects/layouts/page-layouts'
import { NOTE_ICONS } from './page/block-icons'
import { usePageActions } from './page/page-editors'
import { usePageStyle, usePageStyles } from './page-style'
import type { PageWidth, TextSize } from './page-style'

/** The marks the Format tab shows; the rest are in the selection bubble. */
const FORMAT_MARKS = ['bold', 'italic', 'underline', 'strike', 'code']

/** The pane's editor actions, and why the last one asked for was not done. */
function useShelf(paneId: string) {
  const { actions, run } = usePageActions(paneId)
  const [refusal, setRefusal] = useState<string>()
  return {
    group: (name: string) => actions.filter((a) => a.group === name),
    press: (action: ActionDescriptor) => {
      if (action.enabled) void run(action.id).then(setRefusal)
    },
    refusal: refusal && (
      <p role="alert" className="text-[13px] leading-5 text-error-ink">
        {refusal}
      </p>
    ),
  }
}

/** What keeps a press of `action` on the editor's selection, and says why it can't be pressed. */
const control = (action: ActionDescriptor) => ({
  type: 'button' as const,
  'aria-disabled': !action.enabled || undefined,
  title: action.disabledReason,
  onMouseDown: (event: { preventDefault: () => void }) =>
    event.preventDefault(),
})

/** The blocks this page takes; each goes in after the block the cursor is in, or takes an empty line's place. */
export function InsertTab({ paneId }: { paneId: string }) {
  const { group, press, refusal } = useShelf(paneId)
  const blocks = group('insert')
  return (
    <div
      data-editorcn-chrome=""
      className="flex flex-col gap-[9px] px-6 py-5 font-(family-name:--font-notes-body)"
    >
      <p className="text-[13px] leading-5 text-(--notes-muted)">
        {blocks.length
          ? 'Select a block to insert it at the cursor.'
          : 'There is no page to insert into here.'}
      </p>
      {refusal}
      <ul aria-label="Blocks" className="flex flex-col gap-[9px]">
        {blocks.map((block) => (
          <li key={block.id}>
            <button
              {...control(block)}
              onClick={() => press(block)}
              className="flex h-[34px] w-full items-center gap-2.5 rounded-md bg-(--notes-row) px-2.5 text-start outline-hidden hover:bg-(--notes-tile) focus-visible:outline-2 focus-visible:outline-focus aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-(--notes-muted)"
            >
              {block.icon && NOTE_ICONS[block.icon]}
              <span className="min-w-0 flex-1 truncate font-(family-name:--font-notes-display) text-[13px] leading-4 text-(--notes-body)">
                {block.label}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

const pressed = (action: ActionDescriptor) =>
  action.pressed === 'mixed' ? 'mixed' : action.pressed === 'on'

/** The selection's marks and its block's type, each one press to change. */
export function FormatTab({ paneId }: { paneId: string }) {
  const { group, press, refusal } = useShelf(paneId)
  const marks = group('mark').filter((a) =>
    FORMAT_MARKS.includes(a.id.slice('mark:'.length)),
  )
  const blocks = group('block')
  if (!blocks.length)
    return (
      <p className="px-6 py-5 text-[13px] leading-5 text-(--notes-muted)">
        There is no page to format here.
      </p>
    )
  return (
    <div data-editorcn-chrome="" className="flex flex-col gap-3 px-2 pt-1 pb-4">
      <div
        role="toolbar"
        aria-label="Marks"
        className="flex items-center gap-1 px-1"
      >
        {marks.map((mark) => (
          <button
            key={mark.id}
            {...control(mark)}
            title={mark.disabledReason ?? mark.label}
            aria-label={mark.label}
            aria-pressed={pressed(mark)}
            onClick={() => press(mark)}
            className="flex size-8 items-center justify-center rounded-md text-(--notes-muted) outline-hidden hover:bg-(--notes-row) hover:text-(--notes-ink) focus-visible:outline-2 focus-visible:outline-focus aria-disabled:text-ink-faint aria-pressed:bg-(--notes-tile) aria-pressed:text-(--notes-ink) [&_svg]:size-4"
          >
            {mark.icon ? NOTE_ICONS[mark.icon] : mark.label}
          </button>
        ))}
      </div>
      {refusal && <div className="px-2">{refusal}</div>}
      <section aria-label="Block">
        <h3 className="flex h-7 items-center px-2 text-xs font-medium text-(--notes-muted)">
          Block
        </h3>
        <ul className="flex flex-col gap-0.5">
          {blocks.map((block) => (
            <li key={block.id}>
              <button
                {...control(block)}
                aria-pressed={pressed(block)}
                onClick={() => press(block)}
                className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-start text-[13px] text-(--notes-ink) outline-hidden hover:bg-(--notes-row) focus-visible:outline-2 focus-visible:outline-focus aria-disabled:text-ink-faint aria-pressed:bg-(--notes-tile) [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-(--notes-muted)"
              >
                {block.icon && NOTE_ICONS[block.icon]}
                <span className="min-w-0 flex-1 truncate">{block.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

const WIDTHS: { value: PageWidth; label: string }[] = [
  { value: 'prose', label: 'Prose' },
  { value: 'wide', label: 'Wide' },
  { value: 'full', label: 'Full' },
]
const SIZES: { value: TextSize; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'default', label: 'Default' },
  { value: 'large', label: 'Large' },
]

/** How this page is set on this device; the document itself is not changed. */
export function StyleTab({ documentId }: { documentId: string }) {
  const style = usePageStyle(documentId)
  const set = usePageStyles((state) => state.set)
  return (
    <div className="flex flex-col gap-4 px-3 pt-2 pb-4">
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-(--notes-muted)">Page width</h3>
        <Segmented
          label="Page width"
          value={style.width}
          options={WIDTHS}
          onChange={(width) => set(documentId, { width })}
        />
      </section>
      {parseRecordItemId(documentId) && (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-(--notes-muted)">
            Page layout
          </h3>
          <Segmented
            label="Page layout"
            value={style.pageLayout ?? 'class'}
            options={[
              { value: 'class', label: 'Class' },
              ...PAGE_LAYOUT_OPTIONS,
            ]}
            onChange={(next) =>
              set(documentId, {
                pageLayout: next === 'class' ? undefined : next,
              })
            }
          />
        </section>
      )}
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-(--notes-muted)">Text size</h3>
        <Segmented
          label="Text size"
          value={style.size}
          options={SIZES}
          onChange={(size) => set(documentId, { size })}
        />
      </section>
    </div>
  )
}
