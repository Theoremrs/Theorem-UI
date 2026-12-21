// SOURCING: @theorem/automerge-editorjs (`outline`, `blockView`). github-slugger is only a transitive
// dependency, so the slug (GitHub's heading slug: lower case, punctuation dropped, spaces to hyphens) is
// the small function below.
//
// What a page's headings say about it: its outline, the section each opens, and where a link's `#heading`
// or `#^block` points.
import { blockView, headingLevel, outline } from '@theorem/automerge-editorjs'
import type {
  PageDocument,
  PageSession,
  PageSliceSpec,
} from '@theorem/automerge-editorjs'

export interface Heading {
  /** The heading's block. */
  id: string
  level: number
  text: string
}

/** GitHub's heading slug. */
export const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-')

/** The page's blocks that sit in no other block, in order. */
const topBlocks = (page: PageDocument): string[] =>
  outline(page)
    .ordered.filter(([, depth]) => depth === 0)
    .map(([id]) => id)

const headingOf = (page: PageDocument, id: string): Heading[] => {
  const { kind, text, attrs } = blockView(page, id)
  return kind === 'heading' ? [{ id, level: headingLevel(attrs), text }] : []
}

/** A page's top-level headings, in order: the ones its sections, folds and outline are made of. */
export function headingsOf(page: PageDocument): Heading[] {
  return topBlocks(page).flatMap((id) => headingOf(page, id))
}

/** Every heading of a page at any depth (one in a toggle or an indent too), in order: what a link can name. */
export function allHeadings(page: PageDocument): Heading[] {
  return outline(page).ordered.flatMap(([id]) => headingOf(page, id))
}

/** The last heading at or above the block `blockId`: the one the cursor is under. */
export function headingAbove(
  page: PageDocument,
  blockId: string | null,
): Heading | undefined {
  if (blockId === null) return undefined
  const order = outline(page).ordered.map(([id]) => id)
  const at = order.indexOf(blockId)
  return headingsOf(page)
    .filter((heading) => order.indexOf(heading.id) <= at)
    .at(-1)
}

/** The fragment a link names a heading by. */
export const headingFragment = (heading: Heading) =>
  encodeURIComponent(heading.text)

/** Every top-level heading matching `wantedHeading` by trimmed text or GitHub slug. */
export function matchingHeadings(
  page: PageDocument,
  wantedHeading: string,
): Heading[] {
  const wanted = wantedHeading.replace(/^#/, '').trim()
  if (wanted === '') return []
  const named = wanted.toLowerCase()
  const slug = slugify(wanted)
  return allHeadings(page).filter(
    ({ text }) =>
      text.trim().toLowerCase() === named ||
      (slug !== '' && slugify(text) === slug),
  )
}

/** The block a link's `#heading` or `#^block` points at. */
export function findAnchor(
  page: PageDocument,
  fragment: string,
): string | undefined {
  const wanted = fragment.replace(/^#/, '')
  if (wanted === '') return undefined
  if (wanted.startsWith('^')) {
    const id = wanted.slice(1)
    return outline(page).ordered.find(([block]) => block === id)?.[0]
  }
  return matchingHeadings(page, wanted)[0]?.id
}

/** The blocks of the section a heading opens: it, and what follows until a heading of its level or higher. */
export function sectionOf(page: PageDocument, heading: Heading): string[] {
  const blocks = topBlocks(page)
  const start = blocks.indexOf(heading.id)
  if (start < 0) return []
  const headings = headingsOf(page)
  const next = headings
    .slice(headings.findIndex(({ id }) => id === heading.id) + 1)
    .find(({ level }) => level <= heading.level)
  return blocks.slice(
    start,
    next === undefined ? undefined : blocks.indexOf(next.id),
  )
}

/** A narrower view of a page: a heading's section, one block (and its children), or one presentation slide. */
export interface PageSlice {
  readonly heading?: string
  /** Durable block ID of the heading block for section slices, surviving heading renames and duplicate headings. */
  readonly headingBlockId?: string
  readonly block?: string
  /** A slide by position. It moves when slides are added or removed before it: prefer `slideBlock`. */
  readonly slide?: number
  /** A slide by any block of it (its first, when opened): it stays that slide as the slides around it change. */
  readonly slideBlock?: string
  /**
   * Set on immutable text-anchored section transclusions (`transclusion.attrs.source`), where the
   * section's root heading cannot be rebound to a new name inside the reference.
   */
  readonly lockSectionRootHeading?: boolean
}

export type PageSliceResolution =
  | {
      readonly status: 'resolved'
      readonly spec: PageSliceSpec
      readonly boundHeading?: Heading
    }
  | {
      readonly status: 'ambiguous'
      readonly heading: string
      readonly matches: readonly Heading[]
    }
  | {
      readonly status: 'missing'
      readonly reason: string
      /** The headings the person may point the reference at instead. */
      readonly choices?: readonly Heading[]
    }

/** What a slice that is not showing says: the whole of it, for the notice that stands in its place. */
export type SliceIssue = Exclude<PageSliceResolution, { status: 'resolved' }>

/**
 * Whether the slice that opened as `mounted` still holds in `page`. The root is held by its block id, so a
 * rename of an unlocked heading is not a loss; a locked section is held by its name as well.
 */
export function recheckSlice(
  page: PageDocument,
  mounted: PageSliceSpec,
  slice: PageSlice,
): PageSliceResolution {
  if (mounted.kind === 'block') return resolvePageSlice(page, { block: mounted.blockId })
  if (mounted.kind !== 'section') return { status: 'resolved', spec: mounted }
  const root = mounted.headingBlockId
  const resolved = resolvePageSlice(page, { ...slice, headingBlockId: root })
  const wanted = slice.heading
  if (
    resolved.status !== 'resolved' ||
    slice.lockSectionRootHeading !== true ||
    wanted === undefined ||
    matchingHeadings(page, wanted).some((h) => h.id === root)
  ) {
    return resolved
  }
  // The root heading was renamed away from the name this reference holds: it names nothing now.
  return {
    status: 'missing',
    reason: `Heading "${wanted}" was renamed to "${blockView(page, root).text}" in the source note.`,
    choices: allHeadings(page),
  }
}

/** Splits a page's top-level blocks into presentation slides (before every H2 and at every divider). */
export function pageSlides(
  page: PageDocument,
): Array<{ heading?: string; blockIds: string[] }> {
  const slides: Array<{ heading?: string; blockIds: string[] }> = []
  let current: string[] = []
  let currentHeading: string | undefined

  const flush = () => {
    const hasContent = current.some((id) => {
      const view = blockView(page, id)
      return view.kind !== 'paragraph' || view.text.trim() !== ''
    })
    if (hasContent) {
      slides.push({ heading: currentHeading, blockIds: current })
    }
    current = []
    currentHeading = undefined
  }

  for (const id of topBlocks(page)) {
    const view = blockView(page, id)
    if (view.kind === 'divider') {
      flush()
      continue
    }
    const isH2 = view.kind === 'heading' && headingLevel(view.attrs) === 2
    if (isH2 && current.length > 0) {
      flush()
    }
    if (current.length === 0 && view.kind === 'heading') {
      currentHeading = view.text.trim() || undefined
    }
    current.push(id)
  }
  flush()
  if (slides.length === 0) {
    const first = topBlocks(page)[0]
    if (first !== undefined) slides.push({ blockIds: [first] })
  }
  return slides
}

/**
 * Resolves a `PageSlice` against `page` into a CRDT-derived `PageSliceSpec` for `mountPage({ slice })`,
 * without mount-local sets and without silently retargeting duplicate headings.
 */
export function resolvePageSlice(
  page: PageDocument,
  slice: PageSlice,
): PageSliceResolution {
  if (slice.block !== undefined) {
    const blockId = slice.block.replace(/^\^/, '')
    const found = findAnchor(page, `^${blockId}`)
    if (found === undefined) {
      return {
        status: 'missing',
        reason: `Block ^${blockId} is no longer in this note.`,
      }
    }
    return {
      status: 'resolved',
      spec: { kind: 'block', blockId: found },
    }
  }

  if (slice.headingBlockId !== undefined) {
    const record = page.blocks[slice.headingBlockId]
    if (record === undefined || blockView(page, slice.headingBlockId).trashed) {
      return {
        status: 'missing',
        reason: `Section "${slice.heading ?? slice.headingBlockId}" is no longer in this note.`,
        choices: allHeadings(page),
      }
    }
    const boundHeading = allHeadings(page).find(
      (h) => h.id === slice.headingBlockId,
    )
    return {
      status: 'resolved',
      spec: { kind: 'section', headingBlockId: slice.headingBlockId },
      boundHeading,
    }
  }

  if (slice.heading !== undefined) {
    const matches = matchingHeadings(page, slice.heading)
    if (matches.length === 0) {
      return {
        status: 'missing',
        reason: `No heading "${slice.heading}" in this note.`,
        choices: allHeadings(page),
      }
    }
    if (matches.length > 1) {
      return {
        status: 'ambiguous',
        heading: slice.heading,
        matches,
      }
    }
    const match = matches[0]!
    return {
      status: 'resolved',
      spec: { kind: 'section', headingBlockId: match.id },
      boundHeading: match,
    }
  }

  if (slice.slideBlock !== undefined) {
    const anchor = slice.slideBlock
    const slideOf = (doc: PageDocument) => pageSlides(doc).find((slide) => slide.blockIds.includes(anchor))
    if (slideOf(page) === undefined) {
      return { status: 'missing', reason: 'This slide is no longer in this note.' }
    }
    return {
      status: 'resolved',
      spec: { kind: 'blocks', anchorBlockId: anchor, resolve: (doc) => slideOf(doc)?.blockIds ?? [] },
    }
  }

  if (slice.slide !== undefined) {
    const slideIndex = slice.slide
    return {
      status: 'resolved',
      spec: {
        kind: 'blocks',
        resolve: (doc) => pageSlides(doc)[slideIndex]?.blockIds ?? [],
      },
    }
  }

  return {
    status: 'resolved',
    spec: {
      kind: 'blocks',
      resolve: (doc) => topBlocks(doc),
    },
  }
}

/** The top-level block immediately before `firstInSlice`, so an insert at the start of a slice lands there. */
export function blockBeforeSlice(
  page: PageDocument,
  firstInSlice: string | undefined,
): string | null {
  if (firstInSlice === undefined) return null
  const top = topBlocks(page)
  const index = top.indexOf(firstInSlice)
  return index > 0 ? (top[index - 1] ?? null) : null
}

/**
 * Moves the section `from` opens onto the heading `over`: before it when that is above, after its whole
 * section when it is below. False when that is where it already is, or inside itself.
 */
export function moveSection(
  session: PageSession,
  from: string,
  over: string,
): boolean {
  const page = session.doc
  const headings = headingsOf(page)
  const source = headings.findIndex(({ id }) => id === from)
  const target = headings.findIndex(({ id }) => id === over)
  if (source < 0 || target < 0 || source === target) return false
  const moving = sectionOf(page, headings[source]!)
  if (moving.includes(over)) return false
  if (target < source)
    for (const id of moving)
      session.moveBlock(id, null, { at: 'before', block: over })
  else {
    let after = sectionOf(page, headings[target]!).at(-1)!
    for (const id of moving) {
      session.moveBlock(id, null, { at: 'after', block: after })
      after = id
    }
  }
  return true
}
