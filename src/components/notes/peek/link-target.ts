// SOURCING: none: reads the note link the editor lane renders (contract DOM: `a.note-link[data-note-link][data-entry-id][data-resolved]`, or any `a[href^="/notes/"]`) into the document and fragment it points at, and takes a note's first blocks for the peek card

export const NOTE_LINK = 'a.note-link, a[href^="/notes/"]'

export type LinkTarget = {
  anchor: HTMLAnchorElement
  documentId: string
  /** The `#heading` or `#^block` part, without the `#`, decoded. */
  fragment?: string
  /** `data-resolved`: a link to nothing yet, or to several things, is the editor's to handle. */
  resolved: 'true' | 'false' | 'ambiguous'
}

/** The note link `element` is in or is, with what it points at; undefined for any other element. */
export function linkTargetOf(element: Element | null): LinkTarget | undefined {
  const anchor = element?.closest<HTMLAnchorElement>(NOTE_LINK)
  if (!anchor) return undefined
  const href = anchor.getAttribute('href') ?? ''
  const url = href.startsWith('/notes/')
    ? new URL(href, 'http://notes.invalid')
    : undefined
  const fromHref = url?.pathname.slice('/notes/'.length)
  const fromEntry = anchor.dataset.entryId?.replace(/^doc:/, '')
  const documentId = decodeURIComponent(fromHref || fromEntry || '')
  if (!documentId || documentId.includes('/')) return undefined
  const fragment = url?.hash ? decodeURIComponent(url.hash.slice(1)) : undefined
  const resolved = anchor.dataset.resolved
  return {
    anchor,
    documentId,
    fragment: fragment || undefined,
    resolved:
      resolved === 'false' || resolved === 'ambiguous' ? resolved : 'true',
  }
}

/**
 * The first blocks of a note, as Markdown: its front matter dropped, then the
 * first `count` blocks, from the heading `fragment` names when there is one.
 */
export function firstBlocks(markdown: string, fragment?: string, count = 4) {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n?/, '')
  const blocks = body.split(/\n{2,}/).filter((block) => block.trim())
  const wanted = fragment?.replace(/^\^/, '').toLowerCase()
  const at = wanted
    ? blocks.findIndex((block) => {
        const heading = /^#{1,6}\s+(.*)$/.exec(block.trim())
        return fragment?.startsWith('^')
          ? block.trimEnd().endsWith(`^${wanted}`)
          : heading?.[1]?.trim().toLowerCase() === wanted
      })
    : 0
  return blocks.slice(Math.max(at, 0), Math.max(at, 0) + count).join('\n\n')
}
