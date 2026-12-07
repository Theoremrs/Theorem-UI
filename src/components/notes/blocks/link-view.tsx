// SOURCING: lucide-react (the four views' marks), the theorem-embed block's own `settings` (lib/theorem/embeds: how a typed block shows its target, written through the block's setAttrs), lib/objects/classes' `theorem.notes` extension for a class's default, handlers/markdown/frontmatter (the class a note names), note-excerpt's EmbedCard for the card and the transclusion for the embed.
//
// How a link to a note shows: a line of text (inline), a card, a wide card,
// or the note itself (embed). The view belongs to the link, in the block's
// `settings.view`, so it survives a reload; a class names the view a new link
// to its objects starts in.
import type { EditorView } from '@milkdown/kit/prose/view'
import { FileText, Link, RectangleHorizontal, Square } from 'lucide-react'
import { wikiLinkNode } from '@/components/handlers/markdown/syntax'
import {
  readProperties,
  splitFrontmatter,
} from '@/components/handlers/markdown/frontmatter'
import type { Query } from '@/components/handlers/markdown/wiki-suggest'
import { insertLink } from '@/components/handlers/markdown/wiki-suggest'
import { notesExtension } from '@/lib/objects/classes'
import type { ObjectClass } from '@/lib/objects/classes'
import { useClassRegistry } from '@/lib/objects/register'
import type { EmbedRef } from '@/lib/theorem/embeds'
import { useNote } from '@/lib/theorem/notes'
import { theoremBlockNode } from '../kinds/block-syntax'
import { EmbedCard } from '../note-excerpt'
import { Transclusion, sliceOf } from './transclusion'

export type LinkView = 'inline' | 'card' | 'wide' | 'embed'

export const LINK_VIEWS: ReadonlyArray<{
  view: LinkView
  label: string
  icon: typeof Link
}> = [
  { view: 'inline', label: 'Show as a link', icon: Link },
  { view: 'card', label: 'Show as a card', icon: Square },
  { view: 'wide', label: 'Show as a wide card', icon: RectangleHorizontal },
  { view: 'embed', label: 'Show as the note', icon: FileText },
]

const isView = (value: unknown): value is LinkView =>
  LINK_VIEWS.some((entry) => entry.view === value)

/** The view a block shows its note in: its own setting, else its class's default, else a card. */
export function linkViewOf(
  settings: EmbedRef['settings'],
  classDefault?: LinkView,
): LinkView {
  const own = settings?.view
  return isView(own) ? own : (classDefault ?? 'card')
}

/**
 * The view a new link to a note starts in: the default of its class, the one
 * its frontmatter names, else the one the Page class carries.
 */
export function classLinkView(
  classes: readonly ObjectClass[],
  markdown: string | undefined,
): LinkView | undefined {
  const properties = markdown
    ? (readProperties(splitFrontmatter(markdown).yaml) ?? {})
    : {}
  const named = [properties.class, properties.type].find(
    (value): value is string => typeof value === 'string',
  )
  const key = named?.trim().toLowerCase()
  const cls =
    (key &&
      classes.find((c) =>
        [c.label, c.plural, c.type.name_singular].some(
          (name) => name.toLowerCase() === key,
        ),
      )) ||
    classes.find((c) => c.native === 'documents')
  const view = cls && notesExtension(cls.type).linkView
  return isView(view) ? view : undefined
}

/** A note's class default for its links, once its text and the register are read. */
export function useClassLinkView(documentId: string) {
  const { registry } = useClassRegistry()
  const note = useNote(documentId)
  return classLinkView(registry.workspace, note.data?.markdown)
}

/** The note a link points at, and the heading or block of it that it names. */
export type LinkTarget = {
  documentId: string
  title: string
  heading?: string
  block?: string
}

/** The block a card, wide card or embed is stored as. */
export const linkBlockRef = (target: LinkTarget, view: LinkView): EmbedRef => ({
  kind: 'document',
  id: target.documentId,
  title: target.title,
  settings: {
    view,
    ...(target.heading && { heading: target.heading }),
    ...(target.block && { block: target.block }),
  },
})

/**
 * Writes the link a person chose in the list in the view its class starts
 * links in: a line stays `[[...]]`, any other view is a block.
 */
export function insertLinkAs(
  query: Query,
  value: string,
  target: LinkTarget,
  view: LinkView,
) {
  const type = query.view.state.schema.nodes[theoremBlockNode.id]
  if (view === 'inline' || !type) return insertLink(query, value, null)
  query.view.dispatch(
    query.view.state.tr
      .replaceRangeWith(
        query.range.from,
        query.range.to,
        type.create({
          ref: JSON.stringify(linkBlockRef(target, view)),
        }),
      )
      .scrollIntoView(),
  )
  query.view.focus()
}

/** Turns a block back into a line: a paragraph with the link to its note. */
export function blockToInline(view: EditorView, pos: number, title: string) {
  const { schema, doc, tr } = view.state
  const node = doc.nodeAt(pos)
  const link = schema.nodes[wikiLinkNode.id]
  if (!node || !link) return
  view.dispatch(
    tr.replaceWith(
      pos,
      pos + node.nodeSize,
      schema.nodes.paragraph!.create(
        null,
        link.create({ value: title, alias: null }),
      ),
    ),
  )
}

/** Turns a link in a line into a block of `view`, after the paragraph it is in. */
export function inlineToBlock(
  view: EditorView,
  pos: number,
  target: LinkTarget,
  next: LinkView,
) {
  const { schema, doc } = view.state
  const type = schema.nodes[theoremBlockNode.id]
  const node = doc.nodeAt(pos)
  if (!type || !node || next === 'inline') return
  const block = type.create({
    ref: JSON.stringify(linkBlockRef(target, next)),
  })
  const $pos = doc.resolve(pos)
  const paragraph = $pos.parent
  const after = $pos.after()
  const alone = paragraph.childCount === 1
  const tr = view.state.tr
  if (alone) tr.replaceWith($pos.before(), after, block)
  else {
    tr.insert(after, block)
    tr.delete(pos, pos + node.nodeSize)
  }
  view.dispatch(tr.scrollIntoView())
}

/** The four views, as buttons; the pressed one is the one showing. */
export function ViewSwitch({
  value,
  onChange,
  only,
}: {
  value: LinkView
  onChange: (view: LinkView) => void
  /** Views that are not offered. */
  only?: ReadonlyArray<LinkView>
}) {
  return (
    <span
      role="group"
      aria-label="How this link shows"
      className="note-link-views"
    >
      {LINK_VIEWS.filter((entry) => !only || only.includes(entry.view)).map(
        ({ view, label, icon: Mark }) => (
          <button
            key={view}
            type="button"
            aria-label={label}
            aria-pressed={view === value}
            data-view={view}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange(view)}
          >
            <Mark className="size-3.5" aria-hidden />
          </button>
        ),
      )}
    </span>
  )
}

/** A link to a note drawn as a card, a wide card or the note itself. */
export function LinkBlock({
  embed,
  update,
  toInline,
}: {
  embed: EmbedRef
  /** Writes the block's settings; absent while the note is locked. */
  update?: (next: EmbedRef) => void
  /** Makes the block a line again. */
  toInline?: () => void
}) {
  const note = useNote(embed.id)
  const classDefault = useClassLinkView(embed.id)
  // A block is never a line; a class whose links are lines still draws its blocks as cards.
  const picked = linkViewOf(embed.settings, classDefault)
  const view = picked === 'inline' ? 'card' : picked
  const title = note.data?.title ?? embed.title ?? 'Note'
  const card = (
    <EmbedCard
      documentId={embed.id}
      title={title}
      markdown={note.data?.markdown}
    />
  )
  const heading =
    typeof embed.settings?.heading === 'string'
      ? embed.settings.heading
      : undefined
  const block =
    typeof embed.settings?.block === 'string' ? embed.settings.block : undefined
  return (
    <div className="theorem-embed note-link-block" data-view={view}>
      {update && (
        <ViewSwitch
          value={picked}
          onChange={(next) =>
            next === 'inline'
              ? toInline?.()
              : update({
                  ...embed,
                  settings: { ...embed.settings, view: next },
                })
          }
        />
      )}
      {view === 'embed' ? (
        <Transclusion
          documentId={embed.id}
          slice={sliceOf({ heading, block })}
          fallback={card}
        />
      ) : (
        card
      )}
    </div>
  )
}
