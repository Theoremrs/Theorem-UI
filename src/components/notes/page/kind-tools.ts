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

/** Kinds a person authors here: drawn and edited through their attributes. */
export const NOTE_AUTHORED_KINDS = [
  'image',
  'embed',
  'table',
  'attachment',
  'bookmark',
] as const

/**
 * Kinds whose content is read from elsewhere (the registry's projection class): drawn here, never edited.
 * A surface places them; the registry keeps them out of the toolbox.
 */
export const NOTE_PROJECTION_KINDS = [
  'record_table',
  'encode_view',
  'canvas',
  'thread',
  'transclusion',
  'collection_view',
  'artifact',
] as const

/**
 * Every kind Notes draws with its own tool. The page owner's capabilities are built with this same set
 * (`pageCapabilities(registration, NOTE_KINDS)`), so the owner and the binding name each block's tool alike.
 */
export const NOTE_KINDS: ReadonlySet<string> = new Set<string>([
  ...NOTE_AUTHORED_KINDS,
  ...NOTE_PROJECTION_KINDS,
])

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

/** `mountPage`'s `kindTools` for every Notes kind, drawing into `slots`. */
export function noteKindTools(slots: KindSlots): Record<string, ToolSettings> {
  return Object.fromEntries(
    [...NOTE_KINDS].map((kind): [string, ToolSettings] => {
      const config: KindToolConfig = {
        kind,
        mount: (slot) => slots.mount(slot),
        unmount: (key) => slots.unmount(key),
      }
      return [kind, { class: PageKindTool, config }]
    }),
  )
}
