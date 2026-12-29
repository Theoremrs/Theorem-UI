// SOURCING: @theorem/automerge-editorjs (`createPage`,
// `createBlock`, `setMark`) and ./write-specs (the writing of blocks into a page),
// with packages/document-engine's `DEFAULT_KIND`.
//
// A page made from blocks. The blocks a person's Markdown describes are read by ./markdown-import (a
// composer draft), and a note's Markdown, which holds more kinds, by ./note-markdown.
import * as A from '@automerge/automerge'
import { createBlock, createPage, setMark } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageDocument,
} from '@theorem/automerge-editorjs'
import { writeSpecs, writerOver } from './write-specs'

const DEFAULT_KIND = 'paragraph'

/** A mark over a block's text: `[start, end)` in UTF-16 units, with its value. */
export interface MarkSpan {
  readonly start: number
  readonly end: number
  readonly mark: string
  readonly value: unknown
}

/** A block to create, in the canonical schema's own terms (its marks in its text's units). */
export interface BlockSpec {
  /** The id the block had where it came from; writing keeps it when no block of the page has it. */
  readonly id?: string
  readonly kind: string
  readonly text: string
  readonly attrs?: Readonly<Record<string, unknown>>
  readonly marks?: readonly MarkSpan[]
  /** The blocks under it: what folds under a toggle, what a callout holds after its text. */
  readonly children?: readonly BlockSpec[]
}

export { linkHref, markExpand, newBlockId } from './write-specs'

/**
 * A fresh page holding `specs` in order, one empty paragraph for none, as one change by `actor`.
 * A link without an address and an empty mark are not written.
 */
export function buildPage(
  actor: string,
  specs: readonly BlockSpec[],
  capabilities: PageCapabilities,
  message = 'import',
): PageDocument {
  const blocks: readonly BlockSpec[] =
    specs.length === 0 ? [{ kind: DEFAULT_KIND, text: '' }] : specs
  return A.change(createPage(actor), { message }, (doc) => {
    writeSpecs(
      writerOver(() => doc, {
        createBlock: (id, block, parent, placement) =>
          createBlock(doc, id, block, parent, placement),
        setMark: (id, start, end, name, value, expand) =>
          setMark(doc, id, start, end, name, value, expand),
      }),
      blocks,
      capabilities,
      { parent: null, after: null },
    )
  })
}
