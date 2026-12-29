// SOURCING: Editor.js 2.31.7's block tool contract (a constructor given `{ data, config, block, readOnly }`,
// `render`, `save`, `destroy`, `isReadOnlySupported`) and `@theorem/automerge-editorjs`'s `kindTools`
// (`mountPage`), which hands a host's tool `{ kind, attrs, text }` for a page kind the binding has no text
// tool for, never reads that tool's DOM, and redraws it (a new tool instance) when the block's attributes
// change from anywhere.
//
// The tool draws nothing itself: it gives Notes an element to draw into, by block, and the note's editor
// draws each one with React through a portal (`KindPortals`), so a block's view keeps the app's context
// (queries, routing, theme) and writes through the page owner like everything else in the note.

import type { ToolSettings } from '@theorem/automerge-editorjs'
import type { BlockVariantSpec } from 'editorjs-cn/controller'
import type { Prepared, useKindPrepare } from './kind-prepare'

type Prepare = ReturnType<typeof useKindPrepare>['prepare']

interface NoteKindPreparation {
  /** The creation fields that the preparation operation supplies. */
  readonly fields: readonly string[]
  readonly run: (prepare: Prepare) => Promise<Prepared>
}

export type NoteKindInsert = Pick<BlockVariantSpec, 'label' | 'icon' | 'keywords'> & (
  | { readonly attrs: Readonly<Record<string, unknown>>; readonly prepare?: never }
  | { readonly attrs?: never; readonly prepare: NoteKindPreparation }
)

/** A mounted Editor.js tool and, where available, the operation that prepares its creation attributes. */
export interface NoteKindTool {
  readonly settings: (kind: string, slots: KindSlots) => ToolSettings
  readonly insert?: NoteKindInsert
}

export type NoteKindToolRegistry = Readonly<Record<string, NoteKindTool>>

/** One drawn block of a Notes kind: where its view goes, and what the page holds for it. */
export interface KindSlot {
  readonly key: number
  readonly element: HTMLElement
  readonly blockId: string
  readonly kind: string
  readonly attrs: Readonly<Record<string, unknown>>
  readonly readOnly: boolean
}

/** The blocks of Notes kinds the editor shows now, for the views to draw (`useSyncExternalStore`). */
export class KindSlots {
  private readonly slots = new Map<number, KindSlot>()
  private readonly listeners = new Set<() => void>()
  private list: readonly KindSlot[] = []
  private next = 0

  mount(slot: Omit<KindSlot, 'key'>): number {
    this.next += 1
    this.slots.set(this.next, { ...slot, key: this.next })
    this.publish()
    return this.next
  }

  /** A block's view after its own write: drawn again by React in place, with what the page now holds. */
  update(key: number, attrs: Readonly<Record<string, unknown>>): void {
    const slot = this.slots.get(key)
    if (slot === undefined) return
    this.slots.set(key, { ...slot, attrs })
    this.publish()
  }

  unmount(key: number): void {
    if (this.slots.delete(key)) this.publish()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): readonly KindSlot[] => this.list

  private publish(): void {
    this.list = [...this.slots.values()]
    for (const listener of this.listeners) listener()
  }
}

interface KindData {
  kind?: string
  attrs?: Record<string, unknown>
  text?: string
}

/**
 * The tool's config. Functions, not the `KindSlots` object: Editor.js deep-merges a tool's config, which
 * keeps an object's own values but not its class's methods.
 */
interface KindToolConfig {
  kind: string
  mount: (slot: Omit<KindSlot, 'key'>) => number
  unmount: (key: number) => void
}

interface KindToolOptions {
  data: KindData
  config: KindToolConfig
  block: { id: string }
  readOnly: boolean
}

/** Keys and edits inside a view are the view's: Editor.js would read Enter or Backspace as block gestures. */
export const OWN_EVENTS = ['keydown', 'keyup', 'keypress', 'paste', 'cut', 'copy', 'beforeinput', 'input'] as const

export class PageKindTool {
  static get isReadOnlySupported() {
    return true
  }

  // No `toolbox`: a block of these kinds exists only with its attributes, so only the page owner inserts
  // one (the binding takes out one Editor.js made by itself).

  private readonly options: KindToolOptions
  private key: number | null = null

  constructor(options: KindToolOptions) {
    this.options = options
  }

  render(): HTMLElement {
    const { data, config, block, readOnly } = this.options
    const element = document.createElement('div')
    element.className = 'page-kind'
    element.dataset.kind = config.kind
    element.contentEditable = 'false'
    for (const type of OWN_EVENTS) element.addEventListener(type, (event) => event.stopPropagation())
    this.key = config.mount({
      element,
      blockId: block.id,
      kind: data.kind ?? config.kind,
      attrs: data.attrs ?? {},
      readOnly,
    })
    return element
  }

  save(): KindData {
    return this.options.data
  }

  destroy(): void {
    if (this.key !== null) this.options.config.unmount(this.key)
    this.key = null
  }
}

function portalTool(kind: string, slots: KindSlots): ToolSettings {
  const config: KindToolConfig = {
    kind,
    mount: (slot) => slots.mount(slot),
    unmount: (key) => slots.unmount(key),
  }
  return { class: PageKindTool, config }
}

const projection = { settings: portalTool }

function prepareKind(kind: string, fields: readonly string[]): NoteKindPreparation {
  return { fields, run: (prepare) => prepare(kind, undefined) }
}

export const NOTE_KIND_TOOLS: NoteKindToolRegistry = {
  image: {
    settings: portalTool,
    insert: { label: 'Image', keywords: ['picture', 'photo', 'img'], prepare: prepareKind('image', ['upload_id']) },
  },
  embed: {
    settings: portalTool,
    insert: { label: 'Embed', keywords: ['link', 'url', 'video', 'youtube'], prepare: prepareKind('embed', ['url']) },
  },
  table: {
    settings: portalTool,
    insert: { label: 'Table', keywords: ['grid', 'rows', 'columns'], prepare: prepareKind('table', ['rows', 'with_headings']) },
  },
  attachment: {
    settings: portalTool,
    insert: {
      label: 'File', keywords: ['attachment', 'upload', 'pdf', 'audio', 'video'],
      prepare: prepareKind('attachment', ['upload_id', 'name']),
    },
  },
  bookmark: {
    settings: portalTool,
    insert: { label: 'Bookmark', keywords: ['link', 'url', 'website', 'card'], prepare: prepareKind('bookmark', ['url']) },
  },
  record_table: projection,
  encode_view: projection,
  canvas: projection,
  thread: projection,
  transclusion: projection,
  collection_view: projection,
  artifact: projection,
}

export const NOTE_KINDS: ReadonlySet<string> = new Set(Object.keys(NOTE_KIND_TOOLS))

/** Register the same tools that provide the insert menu. All creation goes through the page owner. */
export function noteKindTools(slots: KindSlots, registry: NoteKindToolRegistry): Record<string, ToolSettings> {
  return Object.fromEntries(
    Object.entries(registry).map(([kind, tool]) => [kind, { ...tool.settings(kind, slots), toolbox: false }]),
  )
}
