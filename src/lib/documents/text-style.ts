// SOURCING: loro-crdt's configTextStyle (a document's one Peritext expand
// configuration) over the Rust block registry's inline tools
// (packaging/theorem-block-registry `InlineToolKind::mark_key`/`expand`, which
// theorem-doc-session applies through `marks::text_style_map`). Loro requires a
// mark key to keep one expand type for the document's life, so the map exists in
// one place and every writer takes it from here.
//
// The mark keys and their expansion are the registry's; this is the UI's copy
// of them. Stage 2's registry projection (DE2 X2) replaces the copy with the
// effective registration.

export type MarkExpand = 'before' | 'after' | 'both' | 'none'

/**
 * Every canonical mark, in the registry's declaration order, with what happens
 * when a person types at its edge. Typing at the end of bold text stays bold;
 * typing at the end of a link leaves the link.
 */
export const CANONICAL_MARKS: ReadonlyArray<{
  key: string
  expand: MarkExpand
}> = [
  { key: 'bold', expand: 'after' },
  { key: 'italic', expand: 'after' },
  { key: 'underline', expand: 'after' },
  { key: 'strike', expand: 'after' },
  { key: 'code', expand: 'none' },
  { key: 'link', expand: 'none' },
  { key: 'highlight', expand: 'after' },
  { key: 'mention', expand: 'none' },
  { key: 'citation', expand: 'none' },
]

/** The argument `LoroDoc.configTextStyle` takes, fresh on each call. */
export function canonicalTextStyle(): Record<string, { expand: MarkExpand }> {
  return Object.fromEntries(
    CANONICAL_MARKS.map((mark) => [mark.key, { expand: mark.expand }]),
  )
}
