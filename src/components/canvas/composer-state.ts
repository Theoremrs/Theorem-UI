// SOURCING: zustand (the open composer request; the conversation it starts lives in Theorem chat)
import { create } from 'zustand'
import type { ComposerReference } from '@/components/chat/composer-references'
import type { CanvasSource, RecordSource } from '@/lib/theorem/canvas-agent'
import { isUnsaved } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'

export type ComposerRequest = {
  /** Viewport point the composer opens at. */
  anchor: { x: number; y: number }
  sources: CanvasSource[]
  /** Saved records the request is about, by class and id. */
  records?: RecordSource[]
  /** Typed context references (e.g. highlighted code diff lines) for side chat. */
  references?: ComposerReference[]
  /** Canvas point for the result when no source is placed. */
  at?: { x: number; y: number }
  /** A CANVAS_ACTIONS id to run at once, as a context menu item asks. */
  start?: string
  /**
   * Whether the answer becomes a note on the canvas. A request from the
   * canvas, or about a note placed on it, defaults to yes; one from a page
   * or a collection keeps the answer in its conversation.
   */
  place?: boolean
}

type ComposerState = {
  request: ComposerRequest | undefined
  /** Counts requests, so each one opens a fresh body even at the same point. */
  seq: number
  /** A run is streaming; only Stop ends it, so dismissal waits. */
  busy: boolean
  /** Unsent prompt draft preserved across 2D/3D view switches, profile changes, and GPU recovery. */
  draft: string
  /** Pending attachment identifiers held alongside the unsent draft. */
  attachments: string[]
  setBusy: (busy: boolean) => void
  setDraft: (draft: string) => void
  setAttachments: (attachments: string[]) => void
  open: (request: ComposerRequest) => void
  close: () => void
  removeSource: (index: number) => void
  removeRecord: (index: number) => void
  removeReference: (index: number) => void
}

export const useComposer = create<ComposerState>()((set) => ({
  request: undefined,
  seq: 0,
  busy: false,
  draft: '',
  attachments: [],
  setBusy: (busy) => set({ busy }),
  setDraft: (draft) => set({ draft }),
  setAttachments: (attachments) => set({ attachments: [...attachments] }),
  open: (request) => set((s) => (s.busy ? s : { request, seq: s.seq + 1 })),
  close: () => set({ request: undefined, busy: false }),
  removeSource: (index) =>
    set((s) =>
      s.request
        ? {
            request: {
              ...s.request,
              sources: s.request.sources.filter((_, i) => i !== index),
            },
          }
        : s,
    ),
  removeRecord: (index) =>
    set((s) =>
      s.request
        ? {
            request: {
              ...s.request,
              records: s.request.records?.filter((_, i) => i !== index),
            },
          }
        : s,
    ),
  removeReference: (index) =>
    set((s) =>
      s.request
        ? {
            request: {
              ...s.request,
              references: s.request.references?.filter((_, i) => i !== index),
            },
          }
        : s,
    ),
}))

/** Code-point offsets of a quote in Markdown, as Theorem counts characters. */
export function quoteRange(markdown: string, quote: string) {
  const index = markdown.indexOf(quote)
  if (index < 0 || !quote) return undefined
  const start = [...markdown.slice(0, index)].length
  return { start, end: start + [...quote].length }
}

/** A note source for the composer, narrowed to the selected text when there is one. */
export function noteSource(
  note: Note,
  placementId: string | undefined,
  quote: string | undefined,
): CanvasSource {
  const range = quote ? quoteRange(note.markdown, quote) : undefined
  return {
    documentId: note.documentId,
    title: note.title,
    markdown: note.markdown,
    unsaved: isUnsaved(note.documentId),
    revision: { ...note.revision },
    placementId,
    selection: quote ? { quote, range } : undefined,
  }
}
