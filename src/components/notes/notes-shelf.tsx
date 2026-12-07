// SOURCING: the owner's Paper reference (artboard 04, Insert: the hint, group labels, filled rows with an always-shown grip), after Craft web's right-hand document panel (Mobbin fe902442-73f0-4633-bbd6-84b521fe9b9d). Each tab is a tool pane of the workspace's tools group (notes-tool-defaults.tsx); the block registry (blocks/registry: the same blocks the slash menu and drops insert); the toolbox's block and mark lists and the note's tools (note-tools: Milkdown commands, the selection's block and marks); records' Segmented control; the page-style store.
import { useSyncExternalStore } from 'react'
import { Segmented } from '@/components/records/field-form'
import { parseRecordItemId } from '@/components/records/model'
import { PAGE_LAYOUT_OPTIONS } from '@/components/objects/layouts/page-layouts'
import {
  BLOCK_DRAG_TYPE,
  BLOCK_GROUPS,
  blocksFor,
  insertBlock,
  useBlockRegistry,
} from './blocks/registry'
import type { BlockContribution } from './blocks/registry'
import { BLOCKS, MARKS } from './note-toolbox'
import { useNoteTools } from './note-tools'
import type { NoteFormat, NoteTools } from './note-tools'
import { usePageStyle, usePageStyles } from './page-style'
import type { PageWidth, TextSize } from './page-style'

const row =
  'flex h-8 w-full items-center gap-2 rounded-md px-2 text-start text-[13px] text-(--notes-ink) outline-hidden hover:bg-(--notes-row) focus-visible:outline-2 focus-visible:outline-focus disabled:pointer-events-none disabled:text-ink-faint aria-pressed:bg-(--notes-tile) [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-(--notes-muted)'

/**
 * The installed blocks a page takes, by group; each inserts at the cursor or
 * where it is dropped. Paper's Insert pane: the hint, then each group's rows.
 */
export function InsertTab({ paneId }: { paneId: string }) {
  const tools = useNoteTools((state) => state.tools[paneId])
  const blocks = useBlockRegistry((state) => state.blocks)
  const offered = blocksFor(blocks, 'page', tools)
  return (
    <div className="flex flex-col gap-[9px] px-6 py-5 font-(family-name:--font-notes-body)">
      <p className="text-[13px] leading-5 text-(--notes-muted)">
        Drag a component into the document, or select it to insert at the
        cursor.
      </p>
      {BLOCK_GROUPS.map((group) => {
        const inGroup = offered.filter((b) => b.group === group.id)
        if (!inGroup.length) return null
        return (
          <section
            key={group.id}
            aria-label={group.label}
            className="flex flex-col gap-[9px]"
          >
            <h3 className="mt-2 font-(family-name:--font-notes-display) text-xs leading-4 font-bold text-(--notes-muted)">
              {group.label}
            </h3>
            <ul className="flex flex-col gap-[9px]">
              {inGroup.map((block) => (
                <li key={block.id}>
                  <BlockRow block={block} tools={tools} paneId={paneId} />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function BlockRow({
  block,
  tools,
  paneId,
}: {
  block: BlockContribution
  tools?: NoteTools
  paneId: string
}) {
  const Mark = block.icon
  return (
    <button
      type="button"
      data-block={block.id}
      disabled={!tools}
      draggable={Boolean(tools)}
      onDragStart={(event) => {
        event.dataTransfer.setData(BLOCK_DRAG_TYPE, block.id)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      onClick={() => {
        if (tools) insertBlock(paneId, block.id, tools)
      }}
      className="flex h-[34px] w-full cursor-grab items-center gap-2.5 rounded-md bg-(--notes-row) px-2.5 text-start outline-hidden hover:bg-(--notes-tile) focus-visible:outline-2 focus-visible:outline-focus active:cursor-grabbing disabled:pointer-events-none disabled:opacity-50"
    >
      <Mark aria-hidden className="size-4 shrink-0 text-(--notes-muted)" />
      <span className="min-w-0 flex-1 truncate font-(family-name:--font-notes-display) text-[13px] leading-4 text-(--notes-body)">
        {block.label}
      </span>
      <span
        aria-hidden
        className="shrink-0 text-[15px] leading-none text-(--notes-quiet)"
      >
        ⠿
      </span>
    </button>
  )
}

const SELECTION_EVENTS = [
  'selectionchange',
  'keyup',
  'mouseup',
  'click',
] as const

/** What the selection in `tools`' editor is now: its block and its marks. */
function useFormat(tools?: NoteTools): NoteFormat | undefined {
  const key = useSyncExternalStore(
    (onChange) => {
      for (const name of SELECTION_EVENTS)
        document.addEventListener(name, onChange)
      return () => {
        for (const name of SELECTION_EVENTS)
          document.removeEventListener(name, onChange)
      }
    },
    () => (tools ? JSON.stringify(tools.active()) : ''),
  )
  return key ? (JSON.parse(key) as NoteFormat) : undefined
}

/** The selection's block and marks, each one press to change. */
export function FormatTab({ paneId }: { paneId: string }) {
  const tools = useNoteTools((state) => state.tools[paneId])
  const format = useFormat(tools)
  return (
    <div className="flex flex-col gap-3 px-2 pt-1 pb-4">
      <section aria-label="Marks">
        <div
          role="toolbar"
          aria-label="Marks"
          className="flex items-center gap-1 px-1"
        >
          {MARKS.map(({ mark, label, Mark }) => (
            <button
              key={mark}
              type="button"
              aria-label={label}
              aria-pressed={format?.marks.includes(mark) ?? false}
              disabled={!tools}
              // The editor keeps its selection; the mark goes on it.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => tools?.toggleMark(mark)}
              className="flex size-8 items-center justify-center rounded-md text-(--notes-muted) outline-hidden hover:bg-(--notes-row) hover:text-(--notes-ink) focus-visible:outline-2 focus-visible:outline-focus disabled:pointer-events-none disabled:text-ink-faint aria-pressed:bg-(--notes-tile) aria-pressed:text-(--notes-ink) [&_svg]:size-4"
            >
              <Mark aria-hidden />
            </button>
          ))}
        </div>
      </section>
      <section aria-label="Block">
        <h3 className="flex h-7 items-center px-2 text-xs font-medium text-(--notes-muted)">
          Block
        </h3>
        <ul className="flex flex-col gap-0.5">
          {BLOCKS.map(({ block, label, Mark }) => (
            <li key={block}>
              <button
                type="button"
                aria-pressed={format?.block === block}
                disabled={!tools}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => tools?.setBlock(block)}
                className={row}
              >
                <Mark aria-hidden />
                <span className="min-w-0 flex-1 truncate">{label}</span>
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
