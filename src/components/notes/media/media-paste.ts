// SOURCING: @milkdown/kit's $prose and prosemirror-state (paste and drop are ProseMirror props, as block-drop.ts takes them), the Markdown handler's wikiEmbed node (the embed a media object is written as), zustand (the pasted URL waiting for its choice and the failure of an upload, read by UrlChoice), lib/theorem/notes-index/media (the objects). Hand-rolled: no package turns a paste into a Theorem object.
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { create } from 'zustand'
import { createMediaObject, embedPath } from '@/lib/theorem/notes-index/media'
import type { MediaObject } from '@/lib/theorem/notes-index/media'

/** A URL just pasted: written as a link, and asking whether it should be a Weblink object. */
export type UrlChoiceState = {
  view: EditorView
  url: string
  /** Where the pasted text ends. */
  to: number
}

export const useMediaPaste = create<{
  choice?: UrlChoiceState
  failure?: string
}>()(() => ({}))

const URL_ONLY = /^https?:\/\/[^\s]+$/i

/** The embed node for an object, `![[path]]`, as the editor holds it. */
export function embedNode(view: EditorView, object: MediaObject): ProseNode {
  const type = view.state.schema.nodes.wikiEmbed
  if (!type) throw new Error('The editor has no embed node.')
  return type.create({
    value: embedPath(object.embed) ?? object.embed,
    alias: null,
  })
}

/** Puts each object's embed at `at`, one after another. */
function insertEmbeds(view: EditorView, objects: MediaObject[], at: number) {
  const nodes = objects.map((object) => embedNode(view, object))
  const paragraph = view.state.schema.nodes.paragraph
  const tr = view.state.tr
  // An embed is inline; several go in a paragraph each so they stand apart.
  tr.insert(
    Math.min(at, tr.doc.content.size),
    nodes.length === 1 || !paragraph
      ? nodes[0]!
      : nodes.map((node) => paragraph.create(null, node)),
  )
  view.dispatch(tr)
}

async function upload(
  view: EditorView,
  files: File[],
  at: number,
  make: typeof createMediaObject,
) {
  try {
    useMediaPaste.setState({ failure: undefined })
    const objects = await Promise.all(files.map((file) => make(file)))
    insertEmbeds(view, objects, at)
  } catch (failure) {
    useMediaPaste.setState({
      failure: failure instanceof Error ? failure.message : 'Upload failed.',
    })
  }
}

/**
 * A pasted or dropped file becomes a media object and its embed; a pasted URL
 * stays a link and offers to become a Weblink.
 */
export const mediaPaste = (
  make: typeof createMediaObject = createMediaObject,
) =>
  new Plugin({
    props: {
      handlePaste: (view, event) => {
        const files = Array.from(event.clipboardData?.files ?? [])
        if (files.length) {
          event.preventDefault()
          void upload(view, files, view.state.selection.from, make)
          return true
        }
        const text = event.clipboardData?.getData('text/plain').trim() ?? ''
        if (URL_ONLY.test(text))
          // The editor's own paste has made the link by the next turn.
          setTimeout(
            () =>
              useMediaPaste.setState({
                choice: { view, url: text, to: view.state.selection.to },
              }),
            0,
          )
        return false
      },
      handleDrop: (view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (!files.length) return false
        event.preventDefault()
        const at =
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ??
          view.state.selection.from
        void upload(view, files, at, make)
        return true
      },
    },
  })

/** The Milkdown plugin the editor loads for pasted and dropped media. */
export const mediaPastePlugin = $prose(() => mediaPaste())
