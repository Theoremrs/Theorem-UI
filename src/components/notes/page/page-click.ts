// SOURCING: ./page-link-api (`followLink`, `noteHrefForDocument`), ./page-suggestions (`openNativeReferenceMark`,
// `openSpecialNoteHref`), ../commands/anchors.
//
// What a click on a link or a reference mark in a note's page does: opens the note or the web address it
// names, follows a `[[Note]]` (asking which when two notes answer to it), or makes the note it names.
import type { MouseEvent } from 'react'
import { safeHref } from '@theorem/automerge-editorjs'
import type { PageBinding } from '@theorem/automerge-editorjs'
import { useAnchors } from '../commands/anchors'
import { followLink, noteHrefForDocument } from './page-link-api'
import type { LinkApi } from './page-link-api'
import type { LinkCandidate } from '@/lib/theorem/notes-index/resolve'
import { openNativeReferenceMark, openSpecialNoteHref } from './page-suggestions'

export interface ClickContext {
  readonly linkApi: LinkApi
  readonly documentId: string
  readonly readOnly: boolean
  readonly binding: () => PageBinding | null
  readonly pick: (choice: { candidates: LinkCandidate[]; anchor: DOMRect }) => void
}

const WEB = /^https?:|^mailto:/i

/** Open a note a click names, going to the block or heading it points at. */
function openDocument(linkApi: LinkApi, documentId: string, fragment: string | undefined): void {
  if (fragment) useAnchors.getState().request(documentId, fragment)
  linkApi.open(documentId)
}

function clickReference(event: MouseEvent, mark: HTMLElement | null | undefined, context: ClickContext): void {
  const value = mark?.getAttribute('data-value')
  if (!value) return
  const opened = openNativeReferenceMark(value, event.metaKey || event.ctrlKey)
  if (opened?.kind === 'handled') event.preventDefault()
  if (opened?.kind === 'document') {
    event.preventDefault()
    openDocument(context.linkApi, opened.documentId, opened.fragment)
  }
}

function followTarget(
  event: MouseEvent,
  anchor: HTMLAnchorElement,
  target: Parameters<typeof followLink>[2],
  context: ClickContext,
): void {
  event.preventDefault()
  const rect = anchor.getBoundingClientRect()
  void followLink(context.linkApi, context.documentId, target).then((followed) => {
    if (followed.kind === 'ambiguous') {
      context.pick({ candidates: followed.candidates, anchor: rect })
    } else if (followed.kind === 'created' && !context.readOnly && anchor.isConnected) {
      anchor.setAttribute('href', noteHrefForDocument(followed.documentId))
      context.binding()?.flush()
    }
  })
}

/** A click on a link: the note or block it names, the note it would make, or the web address. */
function clickLink(event: MouseEvent, anchor: HTMLAnchorElement, context: ClickContext): void {
  const href = anchor.getAttribute('href') ?? ''
  // Pages come from other people and agents: an address the page does not draw as a link is not followed.
  if (safeHref(href) === null) {
    event.preventDefault()
    return
  }
  const special = openSpecialNoteHref(href, event.metaKey || event.ctrlKey)
  if (special?.kind === 'handled') event.preventDefault()
  else if (special?.kind === 'document') {
    event.preventDefault()
    openDocument(context.linkApi, special.documentId, special.fragment)
  } else if (special?.kind === 'target') followTarget(event, anchor, special.target, context)
  else if ((context.readOnly || event.metaKey || event.ctrlKey) && WEB.test(href)) {
    event.preventDefault()
    window.open(href, '_blank', 'noopener,noreferrer')
  }
}

/** A middle click would open the address in a new tab without a click event: an unsafe one does nothing. */
export function handleNoteAuxClick(event: MouseEvent): void {
  const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('.note-page-holder a[href]')
  if (anchor !== null && anchor !== undefined && safeHref(anchor.getAttribute('href')) === null) event.preventDefault()
}

export function handleNoteClick(event: MouseEvent, context: ClickContext): void {
  if (event.defaultPrevented || event.button !== 0) return
  const target = event.target as Element | null
  const anchor = target?.closest<HTMLAnchorElement>('.note-page-holder a[href]')
  if (anchor) clickLink(event, anchor, context)
  else {
    const mark = target?.closest<HTMLElement>('.note-page-holder [data-mark="reference"][data-value]')
    clickReference(event, mark, context)
  }
}
