// SOURCING: @automerge/automerge 3.5.0-nteract.1 (load, save, change,
// updateText), @theorem/automerge-editorjs's page codec (`createPage`,
// `loadPage`, `createBlock`, `blockView`, `outline`: the `theorem.page` format
// the Rust document owner admits), and ../documents/merge-text (the shared
// three-way text merge).
//
// A note's canonical body is an Automerge page (`automerge/1`), the only
// document format Theorem writes (Loro was retired 2026-12-16). A new note is
// a page with one empty paragraph block, so the block editor has something to
// mount and type into immediately. A page created from Markdown is built by the
// server's own Files transaction (see notes.ts `createNote`), so the UI never
// invents a second Markdown parser.
//
// An App is also a page: one depth-0 `code` block whose `language` names its
// form and whose text is the source, beside the page-root `appState` map. The
// helpers here read and revise that layout without touching the state.
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  loadPage,
  outline,
} from '@theorem/automerge-editorjs'
import type { PageDocument, PageRoot } from '@theorem/automerge-editorjs'
import { mergeText as mergeTextShared } from '../documents/merge-text'

/** Actors name a writer inside one page's history; a fresh one per page. */
const actor = (kind: string) => `${kind}:${crypto.randomUUID()}`
const blockId = () => crypto.randomUUID().replace(/-/g, '')

/** A page with one block, written after the empty founding change. */
function pageWithBlock(
  kind: string,
  text: string,
  attrs: Record<string, unknown>,
): Uint8Array {
  const id = blockId()
  const page = A.change(createPage(actor('theorem-ui:note')), (draft) => {
    createBlock(draft, id, { kind, text, attrs }, null, { at: 'last' })
  })
  return A.save(page)
}

/** A new note's canonical snapshot: one paragraph holding `markdown`. */
export function encodeNote(markdown: string): Uint8Array {
  return pageWithBlock('paragraph', markdown, {})
}

/** The page's only block, when it has exactly one and no unreachable blocks. */
function onlyBlock(
  page: PageDocument,
):
  | { id: string; kind: string; text: string; attrs: Record<string, unknown> }
  | undefined {
  if (Object.keys(page.blocks).length !== 1) return undefined
  const shape = outline(page)
  if (shape.unreachable.length > 0 || shape.ordered.length !== 1)
    return undefined
  const [id, depth] = shape.ordered[0]!
  if (depth !== 0) return undefined
  const view = blockView(page, id)
  return { id, kind: view.kind, text: view.text, attrs: view.attrs }
}

/**
 * Whether a canonical snapshot is the one-paragraph Markdown layout. The block
 * engine no longer chooses by this (every writable note is a page), but the
 * predicate stays for callers that need to recognize the legacy shape.
 */
export function isEditableNote(canonical: Uint8Array): boolean {
  try {
    return (
      onlyBlock(loadPage(canonical, actor('theorem-ui:read')))?.kind ===
      'paragraph'
    )
  } catch {
    return false
  }
}

/** Replace a page's one paragraph (or App code block) text, keeping its history. */
function reviseText(canonical: Uint8Array, markdown: string): Uint8Array {
  const page = loadPage(canonical, actor('theorem-ui:revise'))
  const block = onlyBlock(page)
  if (!block || (block.kind !== 'paragraph' && block.kind !== 'code')) {
    throw new Error('This document is not a one-block note')
  }
  const next = A.change(page, (draft) => {
    A.updateText(draft, ['blocks', block.id, 'richText'], markdown)
  })
  return A.save(next)
}

/** The next canonical snapshot: the previous one with its Markdown replaced. */
export function reviseNote(
  canonical: Uint8Array,
  markdown: string,
): Uint8Array {
  return reviseText(canonical, markdown)
}

/**
 * Three-way text merge, as the server does it: `ours` and `theirs` are both
 * edits of `base`, each made by a different peer. Undefined when the shared
 * Automerge merge cannot produce a result.
 */
export function mergeText(
  base: string,
  ours: string,
  theirs: string,
): string | undefined {
  try {
    return mergeTextShared(base, ours, theirs)
  } catch {
    return undefined
  }
}

/** The text of a one-paragraph note, or of an App's one code block. */
export function noteMarkdown(canonical: Uint8Array): string | undefined {
  try {
    const block = onlyBlock(loadPage(canonical, actor('theorem-ui:read')))
    return block && (block.kind === 'paragraph' || block.kind === 'code')
      ? block.text
      : undefined
  } catch {
    return undefined
  }
}

/**
 * A string attribute of the block that holds a note's text. An App's form is
 * its code block's `language` (the server's `FORM_FIELD`), which the old
 * one-paragraph App layout called `artifactForm`; both spellings answer here.
 */
export function noteAttribute(
  canonical: Uint8Array,
  key: string,
): string | undefined {
  try {
    const block = onlyBlock(loadPage(canonical, actor('theorem-ui:read')))
    if (!block) return undefined
    if (key === 'artifactForm') {
      const language = block.attrs.language
      if (typeof language === 'string') return language
    }
    const value = block.attrs[key]
    return typeof value === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

/** An App page's source and form, as the server reads them. */
export type AppPage = {
  blockId: string
  /** The canonical source: an HTML App's page, another form's publication JSON. */
  source: string
  /** The form tag (`html-app`, `observable`, ...). */
  form: string
}

function appBlock(page: PageDocument): AppPage | undefined {
  // The server's `app_block` reads `outline().ordered` only: one depth-0 block.
  const shape = outline(page)
  if (shape.ordered.length !== 1) return undefined
  const [id, depth] = shape.ordered[0]!
  if (depth !== 0) return undefined
  const view = blockView(page, id)
  if (view.kind !== 'code') return undefined
  const language = view.attrs.language
  return {
    blockId: id,
    source: view.text,
    form: typeof language === 'string' && language ? language : 'html-app',
  }
}

/** An App page's source and form, or undefined for any other layout. */
export function readAppPage(canonical: Uint8Array): AppPage | undefined {
  try {
    return appBlock(loadPage(canonical, actor('theorem-ui:app-read')))
  } catch {
    return undefined
  }
}

/**
 * A new App page: one depth-0 code block holding `source`, its `language` the
 * form tag, and the root `appState` map founded beside it. The map is written
 * after the page's founding change, as admission requires.
 */
export function encodeAppPage(source: string, form: string): Uint8Array {
  const id = blockId()
  const page = A.change(createPage(actor('theorem-ui:app')), (draft) => {
    createBlock(
      draft,
      id,
      { kind: 'code', text: source, attrs: { language: form } },
      null,
      { at: 'last' },
    )
    ;(draft as PageRoot & { appState?: Record<string, unknown> }).appState = {}
  })
  return A.save(page)
}

/** The next App page: the source block's text replaced, its state untouched. */
export function reviseAppSource(
  canonical: Uint8Array,
  source: string,
): Uint8Array {
  const page = loadPage(canonical, actor('theorem-ui:app-revise'))
  const app = appBlock(page)
  if (!app) throw new Error('This document is not an App page')
  const next = A.change(page, (draft) => {
    A.updateText(draft, ['blocks', app.blockId, 'richText'], source)
  })
  return A.save(next)
}

/** The Markdown a page's code block projects to (the registry's Code rule). */
export function appMarkdown(form: string, source: string): string {
  return `\`\`\`${form}\n${source}\n\`\`\`\n`
}

/** Theorem's content digest: sha256 over the exact bytes. */
export async function contentDigest(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha256:${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`
}
