// SOURCING: loro-crdt (LoroDoc, LoroTree, LoroText.update), the canonical state Theorem Documents v2 stores
//
// A new note's canonical body is a full Loro snapshot in the layout Theorem's
// own promote path writes (one_paragraph_session in theorem-doc-store): a
// "blocks" tree with a root and one child whose attrs say kind=paragraph and
// whose "text:<id>" holds the whole Markdown. Theorem reconciles it into
// blocks on the note's first Files save; the UI never writes a note's blocks
// itself. A saved artifact (theorem/apps.ts) keeps this one-paragraph layout
// and revises it here. `mergeText` is the three-way text merge a note's save
// uses (theorem-files `merge_text`).
import { LoroDoc } from 'loro-crdt/base64'
import type { TreeID } from 'loro-crdt/base64'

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

/** Whether a canonical snapshot is the one-paragraph layout an artifact is revised in. */
export function isEditableNote(canonical: Uint8Array): boolean {
  return noteBlock(LoroDoc.fromSnapshot(canonical)) !== undefined
}

/** The next canonical snapshot: the previous one with its Markdown replaced by a minimal diff. */
export function reviseNote(
  canonical: Uint8Array,
  markdown: string,
): Uint8Array {
  const doc = LoroDoc.fromSnapshot(canonical)
  const block = noteBlock(doc)
  if (!block) throw new Error('This document is not a one-paragraph note')
  doc.getText(textKey(block)).update(markdown)
  doc.commit()
  return doc.export({ mode: 'snapshot' })
}

/**
 * Three-way text merge, as the server does it: `ours` and `theirs` are both
 * edits of `base`, each made by a different peer, and Loro merges them
 * instead of one overwriting the other. Undefined when Loro refuses.
 */
export function mergeText(
  base: string,
  ours: string,
  theirs: string,
): string | undefined {
  const origin = new LoroDoc()
  origin.setPeerId(1)
  origin.getText('text').insert(0, base)
  origin.commit()
  const snapshot = origin.export({ mode: 'snapshot' })
  const fork = (peer: number, text: string) => {
    const doc = new LoroDoc()
    doc.import(snapshot)
    doc.setPeerId(peer)
    const target = doc.getText('text')
    try {
      target.update(text, { timeoutMs: 2000, useRefinedDiff: true })
    } catch {
      target.updateByLine(text)
    }
    doc.commit()
    return doc
  }
  try {
    const head = fork(2, ours)
    head.import(fork(3, theirs).export({ mode: 'snapshot' }))
    return head.getText('text').toString()
  } catch {
    return undefined
  }
}

/** The Markdown a note snapshot holds. */
export function noteMarkdown(canonical: Uint8Array): string | undefined {
  const doc = LoroDoc.fromSnapshot(canonical)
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
