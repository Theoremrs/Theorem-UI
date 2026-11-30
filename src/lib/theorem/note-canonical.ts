// SOURCING: loro-crdt (LoroDoc, LoroTree, LoroText.update), the canonical state Theorem Documents v2 stores
//
// A note's canonical body is a full Loro snapshot in the layout Theorem's own
// promote path writes (one_paragraph_session in theorem-doc-store): a "blocks"
// tree with a root and one child whose attrs say kind=paragraph and whose
// "text:<id>" holds the whole Markdown. Revisions import the previous snapshot
// and update that text, so the document keeps its Loro history.
import { LoroDoc } from 'loro-crdt/base64'
import type { TreeID } from 'loro-crdt/base64'
import {
  isBlockDoc,
  projectBlocks,
  reviseBlocks,
  writeBlocks,
} from './note-blocks'

const BLOCKS = 'blocks'
const textKey = (block: TreeID) => `text:${block}`
const attrsKey = (block: TreeID) => `attrs:${block}`

/** The one block that holds a note's Markdown, or undefined for any other layout. */
function noteBlock(doc: LoroDoc): TreeID | undefined {
  // A block is content when it has text or attributes, as theorem-doc-session counts it.
  const content = doc
    .getTree(BLOCKS)
    .getNodes()
    .map((node) => node.id)
    .filter(
      (id) =>
        doc.getText(textKey(id)).length > 0 ||
        doc.getMap(attrsKey(id)).size > 0,
    )
  const [block] = content
  return content.length === 1 &&
    block !== undefined &&
    doc.getMap(attrsKey(block)).get('kind') === 'paragraph'
    ? block
    : undefined
}

/** A new note's canonical snapshot. */
export function encodeNote(markdown: string): Uint8Array {
  const doc = new LoroDoc()
  const tree = doc.getTree(BLOCKS)
  const block = tree.createNode().createNode()
  doc.getMap(attrsKey(block.id)).set('kind', 'paragraph')
  doc.getText(textKey(block.id)).insert(0, markdown)
  doc.commit()
  return doc.export({ mode: 'snapshot' })
}

/** Whether a canonical snapshot is a note this editor can revise without losing structure. */
export function isEditableNote(canonical: Uint8Array): boolean {
  const doc = LoroDoc.fromSnapshot(canonical)
  return isBlockDoc(doc) || noteBlock(doc) !== undefined
}

/**
 * The same note as blocks (NP-MODEL-01): one tree node per top-level block,
 * each with an id. Undefined when the note already is, or is not a note.
 * Committing it is an ordinary revise, so a second tab that converts at the
 * same time is refused by If-Match and reads the first one's blocks.
 */
export function convertNote(canonical: Uint8Array): Uint8Array | undefined {
  const doc = LoroDoc.fromSnapshot(canonical)
  const block = noteBlock(doc)
  const root = doc.getTree(BLOCKS).roots()[0]
  if (!block || !root || isBlockDoc(doc)) return undefined
  const markdown = doc.getText(textKey(block)).toString()
  doc.getTree(BLOCKS).delete(block)
  writeBlocks(doc, root, markdown)
  doc.commit()
  return doc.export({ mode: 'snapshot' })
}

/** Whether a note is held as blocks. */
export function isBlockNote(canonical: Uint8Array): boolean {
  return isBlockDoc(LoroDoc.fromSnapshot(canonical))
}

/** The next canonical snapshot: the previous one with its Markdown replaced by a minimal diff. */
export function reviseNote(
  canonical: Uint8Array,
  markdown: string,
): Uint8Array {
  const doc = LoroDoc.fromSnapshot(canonical)
  if (isBlockDoc(doc)) {
    reviseBlocks(doc, markdown)
    doc.commit()
    return doc.export({ mode: 'snapshot' })
  }
  const block = noteBlock(doc)
  if (!block) throw new Error('This document is not a one-paragraph note')
  doc.getText(textKey(block)).update(markdown)
  doc.commit()
  return doc.export({ mode: 'snapshot' })
}

/**
 * Three-way merge after a stale save: local edits made on `base` and the
 * newer `remote` revision both descend from `base`, so Loro merges them
 * instead of one overwriting the other. Undefined when remote is not a note.
 */
export function mergeNote(
  base: Uint8Array,
  markdown: string,
  remote: Uint8Array,
): { canonical: Uint8Array; markdown: string } | undefined {
  const doc = LoroDoc.fromSnapshot(base)
  if (isBlockDoc(doc)) {
    reviseBlocks(doc, markdown)
    doc.commit()
    doc.import(remote)
    return {
      canonical: doc.export({ mode: 'snapshot' }),
      markdown: projectBlocks(doc),
    }
  }
  const block = noteBlock(doc)
  if (!block) return undefined
  doc.getText(textKey(block)).update(markdown)
  doc.commit()
  // Another tab converted the note first: the text typed here goes onto its blocks.
  const converted = LoroDoc.fromSnapshot(remote)
  if (isBlockDoc(converted)) {
    reviseBlocks(converted, markdown)
    converted.commit()
    return {
      canonical: converted.export({ mode: 'snapshot' }),
      markdown: projectBlocks(converted),
    }
  }
  doc.import(remote)
  const merged = noteBlock(doc)
  if (!merged) return undefined
  return {
    canonical: doc.export({ mode: 'snapshot' }),
    markdown: doc.getText(textKey(merged)).toString(),
  }
}

/** The Markdown a note snapshot holds. */
export function noteMarkdown(canonical: Uint8Array): string | undefined {
  const doc = LoroDoc.fromSnapshot(canonical)
  if (isBlockDoc(doc)) return projectBlocks(doc)
  const block = noteBlock(doc)
  return block && doc.getText(textKey(block)).toString()
}

/**
 * A string attribute of the block that holds a note's text, as
 * theorem-doc-session's `attr_str` reads one: the form an App's source is in.
 */
export function noteAttribute(
  canonical: Uint8Array,
  key: string,
): string | undefined {
  const doc = LoroDoc.fromSnapshot(canonical)
  const block = noteBlock(doc)
  const value = block && doc.getMap(attrsKey(block)).get(key)
  return typeof value === 'string' ? value : undefined
}

/** Theorem's content digest: sha256 over the exact bytes. */
export async function contentDigest(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha256:${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`
}
